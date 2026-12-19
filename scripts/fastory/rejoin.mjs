import assert from 'node:assert/strict'
import {taskFor,drawing} from './site.mjs'

export function checkCompletion(d,f,raw){
  const task=taskFor(d)
  const replies=raw.filter(e=>e.service===f.service&&e.token===f.token&&e.topic==='Event')
  const witness={feed:'ConveyorStopTransferring',load:'PaperLoaded',loop:'ConveyorStopTransferring',
    unload:'PaperUnloaded',output:'PalletUnloaded'}[task]||'RobotStopDrawing'
  const match=replies.filter(e=>(e.msg.MSG||e.msg.Msg)===witness&&e.msg.PalletID===f.pallet&&
    e.msg.ServiceID===f.service&&e.time===f.time)
  // The vendor emits PalletUnloaded twice. The service must finish exactly once.
  assert.ok(match.length&&(task==='output'||match.length===1))
  assert.equal(replies.filter(e=>e.msg.MSG==='OpreationFinished'&&e.msg.serviceId===f.service&&e.time===f.time).length,1)
  const colors=drawing(d.program).map(p=>p.Color)
  const n=['load','cover','screen','keys','loop'].indexOf(task)
  if(n>0&&n<4)assert.equal(match[0].msg.Recipe,drawing(d.program)[n-1].Recipe)
  const want=n<0?[0,0,0,0]:[1,...colors.map((c,i)=>i<n?c:0)]
  assert.deepEqual(f.features,want)
  assert.equal(f.value,task==='unload'?3:n>0&&n<4?colors[n-1]:1)
}

// A belt's destination sensor changes before its delayed stop callback.
// Follow the native services rather than assuming the pallet stayed put.
function checkTransport(old,slot,raw,previous){
  let where=[old.station,old.zone],moving=old.phase==='TransZone'?old.service:null
  let target=previous.to
  for(const {msg,topic,token,service} of raw){
    if(token!==old.token||topic!=='Event')continue
    const event=msg.Msg||msg.MSG
    if(!['ConveyorStartTransferring','ConveyorStopTransferring'].includes(event))continue
    const ws=Number(msg.WS)
    const next=msg.To==='5'?[ws%12+1,1]:[ws,Number(msg.To)]
    assert.deepEqual([msg.PalletID,msg.ServiceID],[old.pallet,service])
    if(event==='ConveyorStartTransferring'){
      assert.ok(!moving)
      assert.deepEqual(where,[ws,Number(msg.From)])
      moving=service
      target=next
    }else{
      assert.equal(moving,service)
      assert.deepEqual(target,next)
      where=next
      moving=null
    }
  }
  if(moving){
    assert.deepEqual([slot.phase,slot.service,slot.to],['TransZone',moving,target])
    if(slot.ws===target[0]&&slot.z===target[1])where=target
  }else assert.notEqual(slot.phase,'TransZone')
  assert.deepEqual([slot.ws,slot.z],where)
}

// A complete census is required before writing ANY takeover. Never infer
// completion from a vacant slot or trust a token without a matching carrier.
export function reconcile(prior,fresh,status,pending){
  assert.equal(fresh.seq,prior.seq+1)
  assert.deepEqual(fresh.session,prior.session)
  assert.ok(fresh.time>=prior.time)
  const before=prior.ticks.at(-1),after=fresh.ticks.at(-1)
  const active=status.runs.filter(r=>r.device_controlled&&r.awaiting_release)
  const sorted=xs=>xs.map(x=>x.token).sort((a,b)=>a-b)
  assert.deepEqual(sorted(active),sorted([...pending.values()]))
  assert.deepEqual(sorted(active),sorted(prior.retained))
  assert.deepEqual(sorted(active),sorted([...fresh.retained,...fresh.frames]))
  assert.deepEqual(sorted(fresh.retained),sorted(after.positions.filter(p=>p.token)))
  const unique=(xs,k)=>assert.equal(new Set(xs.map(x=>x[k])).size,xs.length)
  for(const t of [before,after]){
    unique(t.positions,'piece')
    unique(t.positions,'pallet')
  }
  for(const p of before.positions){
    const current=after.positions.find(x=>x.pallet===p.pallet)
    if(!p.token)assert.deepEqual(current,p,'Unassigned carrier changed')
    else if(!current)assert.ok(fresh.frames.some(f=>f.token===p.token&&taskFor(pending.get(f.token))==='output'))
    else assert.equal(current.piece,p.piece)
  }
  assert.equal(after.positions.length+after.stored,before.positions.length+before.stored)
  return [...fresh.frames,...fresh.retained].map(f=>{
    const {token,piece,pallet,station,zone,features}=f
    const old=prior.retained.find(x=>x.token===token)
    const r=active.find(x=>x.token===token)
    const d=pending.get(token)
    const c=status.device_cycles.find(x=>x.token===token)
    const identity=x=>[x.token,x.job,x.lot,x.machine,x.piece,x.pallet]
    assert.equal(d.reconnect,'verified')
    assert.ok(r.device_controlled&&['running','paused'].includes(r.previous))
    assert.deepEqual([r.state,r.cause,r.machine,r.members],['unknown','lost',d.machine,[d.lot]])
    assert.ok(['start','sample','ready'].includes(c.phase))
    assert.deepEqual([c.job,c.lot,c.machine,c.piece,c.origin,c.destination],[d.job,d.lot,d.machine,piece,d.from,d.to])
    assert.deepEqual(identity(f),identity(old))
    assert.deepEqual(identity(f),[d.token,d.job,d.lot,d.machine,piece,pallet])
    assert.ok(f.elapsed>=c.elapsed_ms&&f.elapsed>=old.elapsed)
    assert.equal(f.elapsed,old.elapsed+(fresh.time-prior.time))
    const p=after.positions.find(x=>x.pallet===pallet)
    if(p)assert.deepEqual([p.piece,p.ws,p.z,p.features],[piece,station,zone,features])
    if(p&&['TransZone','blocked','hold'].includes(old.phase))
      checkTransport(old,p,fresh.raw,before.positions.find(x=>x.token===token))
    const done=f.phase==='complete'
    if(done){
      assert.ok(f.time===fresh.time&&f.elapsed>c.elapsed_ms&&f.state==='Idle'&&!p?.token)
      if(old.phase==='Draw')assert.equal(old.service,f.service)
      checkCompletion(d,f,fresh.raw)
    }else{
      assert.ok(p&&['Draw','TransZone','LoadPaper','UnloadPaper','blocked','hold'].includes(p.phase))
      assert.deepEqual([p.token,p.phase,p.service,f.from,f.to],[token,f.phase,f.service,d.from,d.to])
      // Native LoadPaper and Draw update the carrier before the stop event.
      // The same busy service may have made progress, never infer its end.
      if(['LoadPaper','Draw','UnloadPaper'].includes(old.phase)){
        assert.deepEqual([p.service,p.phase,p.ws,p.z],[old.service,old.phase,old.station,old.zone])
        // At WS1 the robot releases before PaperLoaded/PaperUnloaded.
        // A separate hardware flag remains high until that service ends.
        const finishing=station===1&&((p.phase==='LoadPaper'&&after.loading)||
          (p.phase==='UnloadPaper'&&after.unloading))
        assert.ok(after.busy.includes('R'+station)||finishing)
        const expected=old.features.slice()
        if(p.phase==='LoadPaper')expected[0]=1
        if(p.phase==='UnloadPaper')expected.fill(0)
        if(p.phase==='Draw')expected[station-1]=drawing(d.program)[station-2].Color
        if(features.some((v,i)=>v!==old.features[i]))assert.deepEqual(features,expected)
      }else assert.deepEqual(old.features,features)
    }
    const frame=done?f:{...f,phase:'ready',state:'Executing',detail:'重连核实 · '+f.phase}
    return {d,frame,epoch:r.epoch,observed:f.phase}
  })
}
