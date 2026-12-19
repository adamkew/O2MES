import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openIndustrial} from './industrial.mjs'
import {checkCompletion,reconcile} from './rejoin.mjs'
import {taskFor,drawing} from './site.mjs'

// A released O2MES project owns routing, job identity, resource selection,
// inspection and recovery authorization. This port may only post device facts.
export async function connectFastory({origin,id,key,out,drill=false}){
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  assert.match(id,/^[a-f0-9-]{36}$/)
  assert.ok(key?.length>=32)
  let base=origin+'/api/projects/'+id+'/'
  async function query(path,body){
    const r=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(30000),
      ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
    const data=await r.json()
    if(!r.ok||!data.ok)throw Error(data.error||path)
    return data
  }
  const {revision,manifest,ir,model}=await query('active')
  const session={id,revision,digest:manifest.digest,run:randomUUID()}
  const device=(command,ref=randomUUID())=>query('live',{revision,id:ref,deviceKey:key,command})
  const status=()=>query('live',{revision,query:'status'})
  const initial=await status()
  assert.ok(!initial.seq&&!initial.wip.length&&!initial.runs.length&&!initial.operations.jobs.length,
    'Refusing to attach a fresh virtual cell to an existing event stream')
  const bindings=new Map(), ops=new Map()
  const programs=model.attributes.find(a=>a.id==='program'&&a.scope==='recipe').entries
  for(const o of ir.filter(o=>o.device)){
    const program=programs.find(p=>p.owner===o.recipe).value
    drawing(program)
    const {action,origin:from,destination:to,metric,unit}=o.device
    const op={action,from,to,metric,unit,program,recipe:o.recipe,step:o.op,product:o.part,reconnect:o.device.reconnect}
    const assets=model.assets.filter(a=>a.pool===o.requires[0])
    assert.ok(assets.length)
    for(const {id:machine} of assets){
      taskFor({...op,machine})
      const asset=model.operations[0].physicalAssets.find(a=>a.equipment===machine)
      assert.equal(asset.serial,'FT-'+machine)
      bindings.set(machine,asset.serial)
      ops.set(JSON.stringify([machine,o.recipe,o.op]),op)
    }
  }
  const wire=await openIndustrial(out,session,drill)
  const pending=new Map(), started=new Set(), held=new Set()
  const byLot=new Map(), byPallet=new Map()
  function publish(d,f,seq,epoch){
    const ref=session.run+'-'+seq+'-'+d.token+'-'+f.phase
    const done=f.phase==='complete'
    const detail=f.pallet?'P'+f.pallet+' · WS'+f.station+' Z'+f.zone+' · '+f.detail:f.detail
    const action=epoch===undefined?['device-frame-v2']:['device-takeover',epoch]
    return device([...action,d.token,d.machine,d.job,d.lot,f.phase,f.piece||'-',f.elapsed,
      f.state,detail,done?d.metric:'-',done?f.value:0,done?d.unit:'-',ref,d.from,d.to],ref)
  }
  let disconnected=false
  async function disconnect(){
    assert.ok(!disconnected&&!held.size)
    const s=await status()
    const active=s.runs.filter(r=>r.device_controlled&&r.awaiting_release)
    assert.ok(active.length&&active.length===started.size&&active.length===pending.size)
    assert.ok(active.every(r=>started.has(r.token)&&r.state==='running'&&
      s.device_cycles.some(c=>c.token===r.token&&['start','sample','ready'].includes(c.phase))))
    const outage=await wire.interrupt()
    disconnected=true
    for(const {token,epoch} of active){
      await query('live',{revision,id:session.run+'-lost-'+token+'-'+epoch,command:['lost',token]})
    }
    // No volatile work list may be used as evidence of a retained item.
    for(const table of [pending,started,byLot,byPallet])table.clear()
    return {outage,held:await status()}
  }
  function rebuild(s){
    const history=wire.history()
    for(const {request,frames} of history){
      for(const d of request.dispatch){
        const op=ops.get(JSON.stringify([d.machine,d.recipe,d.step]))
        assert.ok(op&&!pending.has(d.token))
        for(const k of Object.keys(op))assert.equal(op[k],d[k])
        pending.set(d.token,d)
      }
      for(const token of request.start){
        assert.ok(pending.has(token)&&!started.has(token))
        started.add(token)
      }
      for(const f of frames){
        const d=pending.get(f.token)
        const task=taskFor(d)
        if(f.phase==='start'&&task==='feed'){
          assert.ok(!byLot.has(d.lot)&&!byPallet.has(f.pallet))
          byPallet.set(f.pallet,d.lot)
          byLot.set(d.lot,{pallet:f.pallet,piece:f.piece})
        }
        if(f.phase==='complete'){
          if(task==='output')assert.ok(byPallet.delete(f.pallet))
          assert.ok(started.delete(d.token)&&pending.delete(d.token))
        }
      }
    }
    const prior=history.at(-1)
    const positions=prior.ticks.at(-1).positions
    assert.equal(positions.length,byPallet.size)
    for(const {piece,pallet} of positions){
      const lot=byPallet.get(pallet)
      assert.deepEqual(byLot.get(lot),{piece,pallet})
      assert.ok(s.wip.some(w=>w.id===lot)&&s.device_cycles.some(c=>c.lot===lot&&c.piece===piece))
    }
    return prior
  }
  async function reconnect(endpoint){
    assert.ok(disconnected)
    assert.match(endpoint,/^http:\/\/127\.0\.0\.1:\d+$/)
    base=endpoint+'/api/projects/'+id+'/'
    const active=await query('active')
    assert.deepEqual([active.revision,active.manifest.digest],[revision,session.digest])
    const s=await status(),prior=rebuild(s)
    const fresh=await wire.reconnect()
    const checked=reconcile(prior,fresh,s,pending)
    for(const {d,frame:f} of checked){
      assert.ok(started.has(d.token)&&byPallet.get(f.pallet)===d.lot)
      assert.deepEqual(byLot.get(d.lot),{piece:f.piece,pallet:f.pallet})
    }
    for(const {d,frame,epoch} of checked){
      await publish(d,frame,fresh.seq,epoch)
      if(frame.phase==='complete'){
        started.delete(d.token)
        pending.delete(d.token)
        if(taskFor(d)==='output')byPallet.delete(frame.pallet)
      }
    }
    disconnected=false
    return status()
  }
  async function pump(){
    const before=await status()
    if(disconnected)return before
    if(before.runs.some(r=>r.state==='unknown'&&
        !before.device_cycles.some(c=>c.token===r.token&&['fault','ready'].includes(c.phase))))return before
    const dispatch=[],start=[],resume=[]
    for(const r of before.runs.filter(r=>r.device_controlled&&r.awaiting_release)){
      const {token,machine,step}=r
      const w=before.wip.find(w=>w.id===r.members[0])
      const op=ops.get(JSON.stringify([machine,w.recipe,step]))
      if(!op)continue
      assert.equal(w.qty,1)
      assert.equal(w.sku,op.product)
      const c=before.device_cycles.find(c=>c.token===token)
      if(!c){
        const previous=before.device_cycles.findLast(x=>x.lot===w.id&&x.phase==='complete')
        const d={...op,token,machine,job:w.order,lot:w.id,qty:w.qty,piece:previous?.piece||'-'}
        if(byLot.has(d.lot))assert.equal(d.piece,byLot.get(d.lot).piece)
        await publish(d,{phase:'claim',state:'Waiting',detail:'认领派工',elapsed:0},'bind')
        pending.set(token,d)
        dispatch.push(d)
      }else if(r.state==='running'){
        assert.ok(pending.has(token),'Cannot restart an unresolved dispatch')
        if(c.phase==='queued'&&!started.has(token)){
          start.push(token)
          started.add(token)
        }
        if(c.phase==='ready'&&held.has(token)){
          resume.push(token)
          held.delete(token)
        }
      }
    }
    if(!dispatch.length&&!started.size)return before
    const packet=await wire.exchange(dispatch,start,resume)
    for(const f of packet.frames){
      const d=pending.get(f.token)
      assert.ok(d,'Unexpected token '+f.token)
      for(const k of ['machine','job','lot'])assert.equal(f[k],d[k])
      if(f.phase==='queued'){
        assert.ok(dispatch.includes(d))
        continue
      }
      assert.ok(started.has(f.token)&&f.pallet>0&&f.piece&&f.piece!=='-')
      const task=taskFor(d)
      if(task==='feed'&&f.phase==='start'){
        assert.ok(!byLot.has(d.lot)&&!byPallet.has(f.pallet))
        byLot.set(d.lot,{piece:f.piece,pallet:f.pallet})
        byPallet.set(f.pallet,d.lot)
      }
      assert.deepEqual(byLot.get(d.lot),{piece:f.piece,pallet:f.pallet})
      assert.equal(byPallet.get(f.pallet),d.lot)
      if(f.phase==='fault')held.add(f.token)
      if(f.phase==='complete'){
        assert.ok(!held.has(f.token))
        checkCompletion(d,f,packet.raw)
        if(task==='output')byPallet.delete(f.pallet)
      }
    }
    for(const f of packet.frames){
      await publish(pending.get(f.token),f,packet.seq)
      if(f.phase==='complete'){
        pending.delete(f.token)
        started.delete(f.token)
      }
    }
    return status()
  }
  try{
    await device(['bind-devices-v1',...Array.from(bindings).flat()])
    assert.equal((await status()).device_bindings.length,bindings.size)
    return {pump,status,info:wire.info,get time(){return wire.time},close:wire.close,seal:wire.seal,
      archive:wire.archive,disconnect,reconnect,get snapshot(){return wire.last.ticks.at(-1)}}
  }catch(e){await wire.close();throw e}
}
