// Site mapping for SimFactory foundry-housing. Field IO runs in Swish.
// No job, operator or inspection actions originate in this adapter.
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {openWire} from './wire.mjs'

const vehicles=['AGV1','AGV2','AGV3']
const states=['Idle','Moving','Loading','Unloading','Blocked','Charging']
const actions=['空闲','行驶','装载','卸载','阻塞','充电']
const expected=['machined','deburred','inspected','stored']
const number=(n)=>{assert.ok(Number.isFinite(n));return Math.round(n*1e6)}

export function decodeFrame(d,f,packet,events){
  const {registers:h,mqtt}=packet
  const {machine:m,phase,piece,tags:t}=f
  const done=phase==='complete'
  for(const k of ['token','job','lot','machine'])assert.equal(f[k],d[k],k)
  assert.ok(piece&&piece!=='-'&&(d.piece==='-'||piece===d.piece))
  const order=mqtt.orders.find(o=>o.code===d.job)
  assert.ok(order&&order.product===d.product&&order.qty===d.orderQty&&order.born>0&&
    order.done<=order.born&&order.born<=d.orderQty)
  if(phase==='fault'&&!f.recoverable)return ['设备或工件异常，暂停放行']
  const v=vehicles.indexOf(m)
  if(v>=0){
    const [code,load,battery]=h.slice(7+3*v,10+3*v)
    assert.equal(states[code],f.state)
    assert.equal(load,done?0:1)
    if(phase==='fault')assert.equal(f.state,'Blocked')
    if(phase==='ready')assert.equal(f.state,'Moving')
    if(!done)return [`${actions[code]} · ${d.from} → ${d.to} · 载件 ${load} · 电量 ${battery/10}%`]
    assert.equal(f.event,'at-destination')
    if(d.to==='cnc_in')assert.ok(mqtt.events.some(e=>e.event==='delivered'&&e.token===d.token&&e.lot===d.lot&&e.piece===piece&&e.job===d.job&&
      e.data.agv===m&&e.data.to===d.to))
    else assert.ok(d.to==='asrs'&&h[5]>0)
    return [`${d.to==='asrs'?'已到立库入口':'已到上料区'} · ${d.from} → ${d.to} · 电量 ${battery/10}%`,'送达',1,'件']
  }
  const i=/^CNC[1-6]$/.test(m)?0:m==='DEB1'?1:m==='INS1'?2:m==='ASRS1'?3:-1
  assert.ok(i>=0)
  if(phase==='fault'){
    assert.ok(i===0&&f.state==='Stopped')
    return ['设备停机 · 保留在制工件']
  }
  if(phase==='ready'){
    assert.equal(f.state,'Executing')
    return ['设备恢复 · 在制身份已复核，等待批准']
  }
  if(i===3){
    assert.equal(h[3],done?0:1)
    assert.equal(t['Stock/Count'],h[2])
  }
  if(!done){
    if(i===0)return [`${t['Production/ActiveProgram/Step']||'装夹'} · ${t['Tools/ActiveTool']||'测头'} · ${t['Monitoring/Spindle/ActualSpeed']} rpm · 负载 ${t['Monitoring/Spindle/Load']}% · 振动 ${t['Monitoring/Vibration/RMS']} mm/s`]
    if(i===1)return [`关节 J1 ${t['Robot/J1']}° · 刷头磨损 ${t['Brush/Wear']}%`]
    if(i===2)return [`内窥探头 · 孔位 ${t['Probe/HoleIndex']}`]
    return [`堆垛机 ${t['Crane/Position']} m · 待上架 ${h[5]} 件`]
  }
  assert.equal(f.event,expected[i])
  const e=events.find(x=>x.token===d.token&&x.lot===d.lot&&x.job===d.job&&x.machine===m&&x.piece===piece&&x.event===f.event)
  assert.deepEqual(e?.data,f.data)
  if(i===0){
    const mm=t['Quality/BoreDiameter']
    assert.ok(mm>0)
    assert.equal(t['Production/LastCycleTime'],e.data.cycle)
    return [`测头 ${mm.toFixed(4)} mm · 加工循环 ${e.data.cycle} s`,'缸孔直径',number(mm),'nm']
  }
  if(i===1)return [`最大残余毛刺 ${e.data.residual_max} mm`,'残余毛刺',number(e.data.residual_max),'nm']
  if(i===2){
    assert.deepEqual([t['Result/LastPart'],t['Result/Last'],e.data.result],[piece,'OK','OK'])
    return ['内窥检测合格','内窥合格',1,'bool']
  }
  assert.ok(order.done>0)
  return [`堆垛机已上架 · 立库库存 ${h[2]} 件`,'已上架',1,'件']
}

// Validate the entire partition before submitting the first takeover. The
// previous holder set must equal the disjoint union of live and finished work.
export function validateHandoff(before,packet,pending,started,s,events){
  const {mqtt,opcua:u,registers:h}=packet
  const previous=before.opcua.retained
  assert.equal(previous?.length,started.size)
  assert.equal(u.session,before.opcua.session)
  assert.equal(mqtt.session,before.mqtt.session)
  assert.equal(mqtt.stamp,before.mqtt.stamp)
  assert.equal(mqtt.seq,h[0])
  assert.equal(u.seq,h[0])
  assert.equal(mqtt.sim,u.sim)
  assert.equal(h[6],mqtt.sim%65536)
  assert.ok(mqtt.sim>=before.mqtt.sim)
  assert.equal(mqtt.starts,before.mqtt.starts)
  assert.equal(h[1],before.registers[1])
  assert.equal(h[0],before.registers[0]+1)
  assert.deepEqual(new Set(previous.map(x=>x.token)),started)
  assert.deepEqual(new Set(s.runs.filter(r=>r.device_controlled&&r.awaiting_release).map(r=>r.token)),new Set(pending.keys()))
  const all=[...u.retained,...u.frames]
  for(const k of ['piece','lot','machine'])assert.equal(new Set(all.map(f=>f[k])).size,started.size)
  assert.equal(all.length,started.size)
  assert.deepEqual(new Set(all.map(x=>x.token)),started)
  let last=before.mqtt.sim
  for(const tick of u.history){
    assert.ok(tick.sim>last&&tick.sim<=mqtt.sim)
    assert.deepEqual(tick.registers.slice(0,2),before.registers.slice(0,2))
    assert.equal(tick.registers[6],tick.sim%65536)
    last=tick.sim
    for(const f of tick.frames){
      const old=previous.find(x=>x.token===f.token)
      for(const k of ['machine','lot','job','piece'])assert.equal(f[k],old[k],k)
      assert.ok(['sample','complete'].includes(f.phase),'Offline anomaly requires review')
      assert.equal(f.elapsed,old.elapsed+1000*(tick.sim-before.mqtt.sim))
    }
  }
  assert.deepEqual(u.history.flatMap(x=>x.events),mqtt.events)
  assert.deepEqual(u.history.flatMap(x=>x.frames.filter(f=>f.phase==='complete')),u.frames)
  const transported=u.frames.filter(f=>vehicles.includes(f.machine))
  const stored=u.frames.filter(f=>f.machine==='ASRS1')
  assert.equal(h[2],before.registers[2]+stored.length)
  assert.equal(h[4],before.registers[4]+transported.length)
  assert.equal(h[5],before.registers[5]+transported.filter(f=>pending.get(f.token).to==='asrs').length-stored.length)
  return all.map(f=>{
    const d=pending.get(f.token)
    const c=s.device_cycles.find(x=>x.token===f.token)
    const r=s.runs.find(x=>x.token===f.token)
    const old=previous.find(x=>x.token===f.token)
    const done=f.phase==='complete'
    assert.ok(r.device_controlled&&r.state==='unknown'&&r.cause==='lost'&&['running','paused'].includes(r.previous))
    assert.deepEqual([r.machine,r.members],[d.machine,[d.lot]])
    assert.ok(c.elapsed_ms<=old.elapsed&&f.elapsed>=old.elapsed)
    for(const k of ['machine','lot','job','piece']){
      assert.equal(f[k],old[k],k)
      assert.equal(f[k],c[k],k)
    }
    assert.deepEqual([f.machine,f.lot,f.job],[d.machine,d.lot,d.job])
    if(d.piece!=='-')assert.equal(d.piece,f.piece)
    if(done){
      assert.ok(f.state==='Idle'&&f.elapsed>old.elapsed)
      return {d,f,epoch:r.epoch,phase:'complete',reading:decodeFrame(d,f,packet,events)}
    }
    assert.ok(!f.phase&&['Executing','Loading','Unloading','Moving'].includes(f.state))
    assert.equal(f.elapsed,old.elapsed+(mqtt.sim-before.mqtt.sim)*1000)
    const v=vehicles.indexOf(d.machine)
    if(v>=0){
      assert.equal(states[h[7+3*v]],f.state)
      assert.equal(h[8+3*v],1)
    }
    return {d,f,epoch:r.epoch,phase:'ready',reading:['自动接管 · 原令牌和工件一致']}
  })
}
export function matchesInventory(field,prior,fresh,boot){
  const before=prior.opcua.retained
  if(!field||!Array.isArray(field.slots)||!before.length||field.slots.length!==before.length||
     field.seq!==fresh.mqtt.seq||field.boot!==boot||field.sim!==prior.mqtt.sim||
     field.stamp!==prior.mqtt.stamp||field.starts!==prior.mqtt.starts)return false
  const slots=new Map(field.slots.map(x=>[x.machine,x]))
  return slots.size===before.length&&before.every(a=>
    ['piece','job','lot','state'].every(k=>slots.get(a.machine)?.[k]===a[k]))
}
export async function connectLine({origin,id,key,out,drill=false,rejoin=false,plc=false}){
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  assert.match(id,/^[0-9a-f-]{36}$/)
  assert.ok(key?.length>=32)
  const base=origin+'/api/projects/'+id+'/'
  const active=await (await fetch(base+'active')).json()
  const {ir,model,manifest,revision}=active
  const ops=ir.filter(o=>o.device)
  const devices=model.operations[0].physicalAssets.filter(a=>ops.some(o=>o.requires[0]===
    model.assets.find(x=>x.id===a.equipment)?.pool))
  assert.deepEqual(devices.map(a=>a.equipment).sort(),[...vehicles,'ASRS1','DEB1','INS1',
    'CNC1','CNC2','CNC3','CNC4','CNC5','CNC6'].sort())
  const live=async body=>{
    const r=await fetch(base+'live',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,...body})})
    const data=await r.json()
    if(!r.ok||!data.ok)throw Error(data.error||'Rejected device command')
    return data
  }
  const status=()=>live({query:'status'})
  const send=(command,id=randomUUID())=>live({id,deviceKey:key,command})
  const s=await status()
  if(!rejoin)assert.ok(!s.wip.length&&!s.runs.length&&!s.device_cycles.length&&!s.operations.jobs.length,
    'Use an empty release. Never restart a plant with unresolved commands.')
  let wire=await openWire(out,{drill,plc,rejoin})
  const pending=new Map(),started=new Set(),events=[]
  const frame=(d,phase,f,detail,metric='-',value=0,unit='-')=>{
    const ref=`${wire.info.session}-${d.token}-${phase}-${wire.records.length}`
    const state=phase==='ready'?'Executing':phase==='start'&&f.state==='Loading'?'Executing':f.state||'Waiting'
    return ['device-frame-v2',d.token,d.machine,d.job,d.lot,phase,f.piece||'-',f.elapsed||0,
      state,detail,metric,value,unit,ref,d.from,d.to]
  }
  const record=(...args)=>{
    const cmd=frame(...args)
    return send(cmd,cmd.at(-3))
  }
  let interruption
  async function pump(){
    if(wire.control?.fault)return reviewController()
    if(wire.disconnected){
      interruption=await markLost()
      wire=await openWire(out,{drill,plc,rejoin:true})
      pending.clear()
      started.clear()
      events.length=0
      await attach()
      return status()
    }
    const s=await status()
    // Keep uncertain identities on hold. An equipment fault may still
    // progress to a repair observation for the planner.
    if(s.runs.some(r=>r.state==='unknown'&&started.has(r.token)&&
       !s.device_cycles.some(x=>x.token===r.token&&x.phase==='fault')))return s
    const dispatch=[],start=[]
    for(const r of s.runs.filter(x=>x.device_controlled&&x.awaiting_release)){
      const w=s.wip.find(x=>x.id===r.members[0])
      const op=ops.find(o=>o.recipe===w.recipe&&o.op===r.step)
      if(!op)continue
      const token=r.token
      const c=s.device_cycles.find(x=>x.token===token)
      if(!c){
        assert.equal(w.qty,1)
        const orderQty=s.orders.find(x=>x.id===w.order).qty
        const previous=s.device_cycles.findLast(x=>x.lot===w.id&&x.phase==='complete')
        const d={token,lot:w.id,job:w.order,product:w.sku,qty:w.qty,orderQty,machine:r.machine,
          step:r.step,piece:previous?.piece||'-',revision,digest:manifest.digest,
          action:op.device.action,from:op.device.origin,to:op.device.destination}
        await record(d,'claim',{},'已认领，等待工厂确认')
        pending.set(token,d)
        dispatch.push(d)
      }else if(r.state==='running'&&c.phase==='queued'&&!started.has(token)){
        assert.ok(pending.has(token),'Unresolved start')
        started.add(token)
        start.push(pending.get(token))
      }
    }
    if(!dispatch.length&&!started.size)return s
    const old=wire.records.at(-1)?.registers||[0,0,0,0,0,0]
    const packet=await wire.exchange(dispatch,start)
    const {mqtt,opcua,registers:h}=packet
    events.push(...mqtt.events)
    const complete=opcua.frames.filter(f=>f.phase==='complete')
    const delivered=complete.filter(f=>vehicles.includes(f.machine))
    const stored=complete.filter(f=>f.machine==='ASRS1').length
    assert.equal(h[2],old[2]+stored)
    assert.equal(h[4],old[4]+delivered.length)
    assert.equal(h[5],old[5]+delivered.filter(f=>pending.get(f.token).to==='asrs').length-stored)
    // Validate the complete scan before applying any completion from it.
    const readings=opcua.frames.map(f=>{
      assert.ok(started.has(f.token))
      return decodeFrame(pending.get(f.token),f,packet,events)
    })
    for(const d of mqtt.queued)await record(d,'queued',{},'工厂已接收，等待现场开工')
    for(const [i,f] of opcua.frames.entries()){
      await record(pending.get(f.token),f.phase,f,...readings[i])
      if(f.phase==='fault'&&!f.recoverable)throw Error('Device fault '+f.piece)
      if(f.phase==='complete'){
        pending.delete(f.token)
        started.delete(f.token)
      }
    }
    return status()
  }
  // A failed controller may only inspect. Keep original dispatches and
  // capacity reservations. Require an independent, matching readback of
  // the whole stationary holder set before admitting a field check.
  let review
  async function reviewController(){
    const fault=wire.control.fault
    const readOnly=()=>wire.exchange([],[],true)
    if(!review){
      const prior=wire.records.at(-1)
      const before=prior.opcua.retained
      assert.ok(before?.length&&started.size===before.length)
      assert.deepEqual(new Set(before.map(x=>x.token)),started)
      const bad=await readOnly()
      assert.equal(bad.opcua.plc.action,'inspect')
      assert.equal(bad.mqtt.sim,prior.mqtt.sim)
      assert.deepEqual(bad.registers.slice(1),prior.registers.slice(1))
      const received=bad.opcua.retained
      const issues=[]
      for(const a of before){
        const d=pending.get(a.token)
        assert.deepEqual([a.job,a.machine,a.lot],[d.job,d.machine,d.lot])
        const found=received.filter(x=>x.token===a.token)
        if(!found.length)issues.push({a,reason:'missing',observed:'-'})
        else if(found[0].piece!==a.piece)issues.push({a,reason:'conflict',observed:found[0].piece})
      }
      // Ambiguous sets stay locked. Never use an automatic takeover or
      // a human-only assertion to reconstruct a missing result.
      assert.ok(issues.length,'No attributable exception. Controller remains locked')
      for(const issue of issues){
        const {a,reason,observed}=issue
        const held=await markLost(a.token)
        const run=held.runs.find(r=>r.token===a.token)
        const c=held.device_cycles.find(x=>x.token===a.token)
        assert.deepEqual([c.job,c.lot,c.machine,c.piece],[a.job,a.lot,a.machine,a.piece])
        issue.epoch=run.epoch
        issue.ref=fault.boot+'-exception-'+a.token
        await send(['device-discrepancy',a.token,issue.epoch,reason,observed,issue.ref],issue.ref)
      }
      review={before,issues,prior,bad,boot:fault.boot}
      return status()
    }
    assert.equal(review.boot,fault.boot)
    const {issues,before,prior}=review
    if(!review.fresh){
      const fresh=await readOnly()
      assert.equal(fresh.mqtt.sim,prior.mqtt.sim)
      assert.deepEqual(fresh.registers.slice(1),prior.registers.slice(1))
      assert.equal(fresh.opcua.plc.action,'inspect')
      const field=wire.inventory()
      if(!matchesInventory(field,prior,fresh,fault.boot))return status()
      assert.deepEqual(fresh.opcua.frames,[])
      assert.deepEqual(fresh.mqtt.events,[])
      for(const {a,epoch} of issues){
        const f={...a,...field.slots.find(x=>x.machine===a.machine)}
        const d=pending.get(a.token)
        assert.ok(['Executing','Loading','Unloading','Moving'].includes(f.state))
        const w=(await status()).wip.find(x=>x.id===a.lot)
        if(ops.find(o=>o.op===d.step&&o.recipe===w.recipe).device.discrepancy!=='onsite')continue
        const args=frame(d,'ready',f,'独立复读 · 原设备仍持有原件')
        args[13]=fault.boot+'-survey-'+a.token
        await send(['device-survey',epoch,...args.slice(1)],args[13])
      }
      review.fresh=fresh
      review.field=field
      return status()
    }
    const result=await live({query:'result'})
    for(const {a,epoch,ref} of issues){
      const run=result.runs.find(x=>x.token===a.token)
      const confirmed=result.events.some(({event:e})=>e[0]==='wip-confirmed'&&e[1]===a.token&&
        e[2]===epoch&&e[5]===a.piece&&e[6]===ref&&e[7]===fault.boot+'-survey-'+a.token)
      if(!confirmed||run?.state!=='running'||!run.awaiting_release)return result
    }
    const proof=wire.control.approve(review.fresh,before)
    const restored=await wire.exchange([],[],true,proof)
    assert.equal(restored.opcua.plc.action,'reset')
    assert.deepEqual(restored.opcua.retained,before)
    assert.deepEqual(restored.registers.slice(1),prior.registers.slice(1))
    review=null
    return status()
  }
  async function markLost(only){
    const current=await status()
    for(const r of current.runs){
      if((only===undefined||r.token===only)&&r.device_controlled&&r.state==='running'&&r.awaiting_release&&current.device_cycles.some(c=>
          c.token===r.token&&['start','sample','ready'].includes(c.phase))){
        await live({id:wire.info.session+'-lost-'+r.token+'-'+r.epoch,command:['lost',r.token]})
      }
    }
    return status()
  }
  // Rebuild the adapter exclusively from durable packets, the active
  // release and the MES journal. No cached JS objects survive this path.
  async function attach(){
    for(const row of wire.records){
      events.push(...row.mqtt.events)
      for(const d of row.request.dispatch){
        assert.equal(d.revision,revision)
        assert.equal(d.digest,manifest.digest)
        pending.set(d.token,d)
      }
      for(const d of row.request.start){
        assert.deepEqual(d,pending.get(d.token))
        started.add(d.token)
      }
      for(const f of row.opcua.frames)if(f.phase==='complete'){
        pending.delete(f.token)
        started.delete(f.token)
      }
    }
    const held=await markLost()
    const old=wire.records.at(-1)
    const packet=await wire.exchange([],[],true)
    events.push(...packet.mqtt.events)
    const checked=validateHandoff(old,packet,pending,started,held,events)
    const commands=checked.map(({d,f,epoch,phase,reading})=>{
      const contract=ops.find(o=>o.op===d.step&&o.recipe===held.wip.find(x=>x.id===d.lot).recipe).device
      assert.equal(contract.reconnect,'verified','Operator review required')
      return ['device-takeover',epoch,...frame(d,phase,f,...reading).slice(1)]
    })
    for(const cmd of commands)await send(cmd,cmd.at(-3))
    for(const f of packet.opcua.frames){
      pending.delete(f.token)
      started.delete(f.token)
    }
  }
  try{
    if(rejoin)await attach()
    else await send(['bind-devices-v1',...devices.flatMap(x=>[x.equipment,x.serial])])
    assert.equal((await status()).device_bindings.length,devices.length)
    return {pump,get wire(){return wire},get lastInterruption(){return interruption},status,markLost}
  }catch(e){await wire.close();throw e}
}
