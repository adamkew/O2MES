// Independent audit of the Docker RTU stream against the released IR and the
// O2MES journal. No imports from the controller or its station mapping.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {fieldProof,corruptField} from './fastory-field.mjs'

function one(xs,where){
  const found=xs.filter(where)
  assert.equal(found.length,1,'Expected exactly one matching record')
  return found[0]
}
const name=e=>e.msg?.MSG||e.msg?.Msg
const distinct=xs=>assert.equal(new Set(xs).size,xs.length,'Reused identity')
const duration=(a,b)=>b.time-a.time

export function readRun(dir){
  const read=file=>readFileSync(join(dir,file),'utf8')
  const data=JSON.parse(read('evidence.json'))
  const rows=read('rtu.jsonl').trim().split('\n').map(JSON.parse)
  assert.equal(rows.length%2,0)
  const packets=[]
  for(let i=0;i<rows.length;i+=2)packets.push({...rows[i+1],request:rows[i]})
  return {data,packets,dir}
}

export function verifyFastory({data,packets,dir}){
  const {info,result:r,manifest,fault}=data
  const jobs=r.operations.jobs
  const events=r.events.map(x=>x.event)
  const find=(verb,t)=>one(events,e=>e[0]===verb&&e[1]===t)
  const count=k=>events.filter(e=>e[0]===k).length
  assert.equal(r.manifest.digest,manifest.digest)
  assert.equal(info.session.digest,manifest.digest)
  assert.ok(data.replayed&&r.fulfilled&&r.verification.checked===81&&r.verification.quality===9)
  assert.deepEqual(jobs.map(j=>[j.qty,j.good,j.phase]),[2,3,4].map(n=>[n,n,'completed']))
  assert.equal(r.serial,9)
  assert.equal(r.trace.length,9)
  for(const ids of ['lot','device_piece'])distinct(r.trace.map(x=>x[ids]))
  distinct(r.trace.flatMap(x=>x.serials))
  assert.deepEqual([r.runs.length,r.wip.length,r.tasks.length,r.activity.in_transit,
    r.activity.occupied,r.activity.visiting,r.activity.moving,r.offline.length],Array(8).fill(0))
  assert.equal(r.activity.opened,r.activity.closed)
  assert.equal(r.activity.claims,r.activity.releases)
  assert.deepEqual(['split','consumed','serialized','putaway-confirmed','received',
    'quality-decision','reported','dispatched'].map(count),[9,9,9,9,9,9,81,81])
  const raw=[],ticks=[],frames=[],dispatch=[],start=[]
  const admitted=new Set(),running=new Set()
  for(const [i,q] of packets.entries()){
    assert.deepEqual(q.session,info.session)
    assert.deepEqual(q.request.session,q.session)
    assert.equal(q.seq,i+1)
    assert.equal(q.request.seq,q.seq)
    assert.ok(q.time>=(packets[i-1]?.time??0))
    for(const token of q.request.start){
      assert.ok(admitted.has(token)&&!running.has(token))
      running.add(token)
    }
    for(const e of q.raw)assert.ok(running.has(e.token),'Native action outside an authorized start')
    for(const d of q.request.dispatch){
      assert.ok(!admitted.has(d.token))
      one(q.frames,f=>f.token===d.token&&f.phase==='queued')
      admitted.add(d.token)
    }
    for(const f of q.frames)if(f.phase==='complete')assert.ok(running.delete(f.token))
    raw.push(...q.raw)
    ticks.push(...q.ticks)
    frames.push(...q.frames)
    dispatch.push(...q.request.dispatch)
    start.push(...q.request.start)
  }
  assert.equal(running.size,0)
  assert.equal(dispatch.length,72)
  distinct(dispatch.map(x=>x.token))
  assert.deepEqual(start.toSorted((a,b)=>a-b),dispatch.map(d=>d.token).sort((a,b)=>a-b))
  assert.equal(r.device_cycles.length,72)
  const issued=raw.filter(e=>e.topic==='Process')
  distinct(issued.map(e=>e.service))
  const calls=new Map()
  for(const e of raw){
    if(e.topic==='Process')calls.set(e.service,[])
    const service=calls.get(e.service)
    assert.ok(service)
    if(service.length){
      assert.equal(service[0].token,e.token)
      assert.ok(e.time>=service.at(-1).time)
    }
    service.push(e)
  }
  // Rebuild occupancy and in-flight reservations from native notifications.
  // A stop, a service completion, and a matched sensor owner are all required.
  const occupancy=new Map(),incoming=new Set(),motors=new Set(),pallets=new Map(),ink=new Map()
  const actions=[],draws=[],moves=[]
  const position=(ws,z)=>ws+'.'+z
  function occupy(where,id){
    assert.ok(!occupancy.has(where)&&!incoming.has(where),'Occupied destination '+where)
    occupancy.set(where,id)
  }
  const byService=new Map()
  for(const e of raw){
    const {service,token,time}=e
    const d=one(dispatch,x=>x.token===token)
    if(e.topic==='Process'){
      const {WS,Process,FromZone,ToZone,OP,Color,Recipe}=e.args
      const ws=Number(WS)
      const from=position(ws,FromZone||3)
      const belt=Process==='TransZone'
      const to=belt?(ToZone==='5'?position(ws%12+1,1):position(ws,ToZone)):from
      const motor=(belt?'C':'R')+ws
      assert.ok(!motors.has(motor),'Overlapping device commands')
      motors.add(motor)
      const rows=calls.get(service)
      const event=type=>one(rows,x=>name(x)===type)
      const done=event('OpreationFinished')
      assert.equal(done.msg.serviceId,service)
      const a={token,service,ws,from,to,motor,process:Process,time,end:done.time,job:d.job,lot:d.lot}
      const check=(type,id)=>{
        const row=event(type)
        assert.equal(row.msg.PalletID,id)
        assert.equal(row.msg.ServiceID,service)
        assert.equal(+row.msg.WS,ws)
        return row
      }
      if(Process==='LoadPallet'){
        assert.equal(ws,7)
        const id=event('PalletLoaded').msg.PalletID
        assert.ok(!pallets.has(d.lot)&&![...occupancy.values()].includes(id))
        check('PalletLoaded',id)
        pallets.set(d.lot,id)
        occupy(from,id)
      }
      const pallet=pallets.get(d.lot)
      assert.ok(pallet>0)
      assert.equal(occupancy.get(from),pallet,'Wrong pallet at '+from)
      a.pallet=pallet
      if(belt){
        assert.ok(['12','23','35','14','45'].includes(FromZone+ToZone))
        for(const type of ['ConveyorStartTransferring','ConveyorStopTransferring']){
          const row=check(type,pallet)
          assert.deepEqual([row.msg.From,row.msg.To],[FromZone,ToZone])
          assert.equal(row.time,type.startsWith('ConveyorStart')?time:done.time)
        }
        assert.ok(!occupancy.has(to)&&!incoming.has(to))
        incoming.add(to)
        moves.push(a)
      }else if(Process==='Draw'){
        const first=check('RobotStartDrawing',pallet)
        const last=check('RobotStopDrawing',pallet)
        assert.equal(+Recipe,+(d.program.split('-')[OP-1][0]))
        assert.equal(' RGB'[Color],d.program.split('-')[OP-1][1])
        assert.equal(ink.get(ws)||'RED',['','RED','GREEN','BLUE'][Color])
        assert.deepEqual([ws,first.msg.Recipe,last.msg.Recipe,first.time,last.time],[OP+1,Recipe,Recipe,time,done.time])
        assert.equal(duration(first,last),4000+(fault?.token===token?18000:0))
        Object.assign(a,{recipe:Recipe,color:Color})
        draws.push(a)
      }else if(Process.startsWith('ChangePen')){
        const pen=event('PenChanged').msg.Color
        assert.equal('ChangePen'+pen,Process)
        ink.set(ws,pen)
      }else if(Process==='UnloadPallet'){
        assert.equal(ws,7)
        const notices=rows.filter(x=>name(x)==='PalletUnloaded')
        assert.ok(notices.length&&notices.every(x=>x.msg.PalletID===pallet&&x.msg.ServiceID===service))
      }else if(Process!=='LoadPallet'){
        assert.equal(ws,1)
        const load=Process==='LoadPaper'
        assert.ok(load||Process==='UnloadPaper')
        check(load?'RobotStartLoading':'RobotStartUnloading',pallet)
        check(load?'PaperLoaded':'PaperUnloaded',pallet)
        assert.equal(a.end-time,6000)
      }
      byService.set(service,a)
      actions.push(a)
    }else if(name(e)==='OpreationFinished'){
      const a=byService.get(service)
      assert.ok(motors.delete(a.motor))
      if(a.process==='TransZone'||a.process==='UnloadPallet'){
        assert.equal(occupancy.get(a.from),a.pallet)
        occupancy.delete(a.from)
        if(a.process==='TransZone'){
          assert.ok(incoming.delete(a.to))
          occupy(a.to,a.pallet)
        }
      }
    }
  }
  assert.deepEqual([occupancy.size,incoming.size,motors.size],[0,0,0])
  assert.equal(draws.length,27)
  assert.equal(moves.length,486)
  const handoffs=moves.filter(a=>a.to.endsWith('.1'))
  assert.equal(handoffs.length,216)

  const items=r.trace.map(trace=>{
    const {lot,order:job,device_piece:piece}=trace
    const work=one(jobs,j=>j.id===job)
    const program=one(r.model.attributes.find(a=>a.id==='program').entries,p=>p.owner===work.recipe).value
    const pallet=pallets.get(lot)
    const colors=program.split('-').map(part=>' RGB'.indexOf(part[1]))
    const history=actions.filter(e=>e.lot===lot)
    assert.equal(history.filter(a=>a.process==='TransZone'&&a.to.endsWith('.1')).length,24)
    assert.deepEqual(history.filter(a=>!a.process.startsWith('ChangePen')&&a.process!=='TransZone').map(a=>a.process),
      ['LoadPallet','LoadPaper','Draw','Draw','Draw','UnloadPaper','UnloadPallet'])
    const cycle=trace.device_tokens.map(token=>one(dispatch,d=>d.token===token))
    assert.equal(cycle.length,8)
    const steps=cycle.map((d,i)=>{
      const {token:t,machine}=d
      const op=one(r.ir,x=>x.recipe===work.recipe&&x.op===d.step)
      assert.deepEqual([d.recipe,d.program,d.product,d.job,d.lot,d.piece],
        [work.recipe,program,work.part,job,lot,i?piece:'-'])
      const issued=one(events,e=>e[0]==='dispatched'&&e[2]===t)
      assert.deepEqual([issued[1],issued[3],issued[4],issued[10]],[lot,d.step,machine,work.recipe])
      assert.deepEqual(find('reported',t).slice(2),[1,0,0])
      const all=frames.filter(f=>f.token===t)
      const started=one(all,f=>f.phase==='start'),end=one(all,f=>f.phase==='complete')
      const calls=history.filter(e=>e.token===t)
      assert.ok(calls.length&&calls[0].time>=started.time&&calls.at(-1).end===end.time)
      assert.equal(calls.at(-1).service,end.service)
      for(const f of all){
        assert.deepEqual([f.machine,f.job,f.lot],[machine,job,lot])
        if(f.phase!=='queued')assert.deepEqual([f.pallet,f.piece],[pallet,piece])
      }
      const c=one(r.device_cycles,x=>x.token===t)
      assert.deepEqual([c.job,c.lot,c.machine,c.piece,c.phase,c.origin,c.destination,c.metric,c.value,c.unit],
        [job,lot,machine,piece,'complete',op.device.origin,op.device.destination,op.device.metric,end.value,op.device.unit])
      assert.equal(c.value,[1,1,...colors,1,3,1][i])
      assert.deepEqual(end.features,[Number(i>0&&i<6),...colors.map((x,j)=>i>=j+2&&i<6?x:0)])
      return {token:t,machine,step:d.step,time:started.time,end:end.time,value:c.value,unit:c.unit,ref:c.ref}
    })
    const check=one(work.measurements,x=>x.lot===lot)
    assert.ok(check.pass&&check.value===3&&check.failed===0)
    assert.equal(one(work.decisions,x=>x.lot===lot).action,'accept')
    const serial=trace.serials[0]
    assert.deepEqual(find('serialized',serial).slice(2),[lot,job])
    assert.deepEqual(find('received',lot).slice(2),[work.part,1,'成品库',job])
    assert.deepEqual(find('consumed',lot).slice(2),['PAPER-01','PAPER',1])
    assert.equal(trace.parent_lots.length,1)
    assert.equal(one(r.stock,x=>x.lot===lot&&x.owner===job&&x.sku===work.part).qty,1)
    return {job,program,lot,parent:trace.parent_lots[0],serial,piece,pallet,steps,qc:check.token,
      draws:history.filter(a=>a.process==='Draw')}
  })
  assert.equal(one(r.stock,x=>x.sku==='PAPER').qty,51)
  // Count simultaneous work only inside distinct start/stop intervals and
  // while all three robot busy bits are set. Exclude held service time.
  const parallel=ticks.find(t=>{
    const busy=draws.filter(a=>a.time<=t.time&&t.time<a.end&&t.busy.includes(a.motor)&&
      t.positions.some(p=>p.service===a.service&&p.phase==='Draw'&&p.pallet===a.pallet))
    return busy.length===3&&new Set(busy.map(a=>a.job)).size>=2
  })
  assert.ok(parallel,'No concurrent drawings across jobs')
  const alarm=raw.filter(e=>name(e)==='OutOfInk')
  const marks={peak:ticks.indexOf(parallel),last:ticks.length-1}
  const waits=new Map()
  for(const [index,t] of ticks.entries()){
    distinct(t.positions.map(p=>p.pallet))
    distinct(t.positions.map(p=>p.ws+'.'+p.z))
    assert.equal(t.free+t.positions.length,18)
    for(const p of t.positions.filter(p=>p.wait)){
      const k=p.token+'-'+p.wait.since
      if(!waits.has(k)){
        const owner=one(t.positions,x=>x.pallet===p.wait.owner)
        assert.equal(owner.ws+'.'+owner.z,p.wait.at)
        assert.notEqual(p.pallet,p.wait.owner)
        const leave=moves.find(a=>a.pallet===p.wait.owner&&a.from===p.wait.at&&a.time>=p.wait.since)
        const enter=moves.find(a=>a.token===p.token&&a.to===p.wait.at&&a.time>=p.wait.since)
        assert.ok(leave&&enter&&leave.end<=enter.time)
        waits.set(k,{index,token:p.token,piece:p.piece,owner:owner.piece,zone:p.wait.at,
          start:p.wait.since,freed:leave.end,end:enter.time})
      }
    }
  }
  const blocks=Array.from(waits.values()).filter(b=>b.end>b.start)
  assert.ok(blocks.length)
  const last=ticks.at(-1)
  assert.deepEqual([last.stored,last.free,last.busy,last.positions],[9,18,[],[]])
  let witness
  if(info.drill){
    assert.equal(alarm.length,1)
    const {token,at,until,piece}=fault
    assert.deepEqual([alarm[0].token,alarm[0].time,until-at],[token,at,18000])
    const interrupted=one(draws,a=>a.token===token)
    assert.equal(interrupted.service,alarm[0].service)
    assert.deepEqual([interrupted.ws,interrupted.time,interrupted.end],[3,at-2000,until+2000])
    const stalled=ticks.filter(t=>t.time>=at&&t.time<until)
    // Other callbacks at the alarm timestamp can precede the alarm scan.
    for(const t of stalled.filter(t=>t.time>at)){
      const p=one(t.positions,x=>x.piece===piece)
      assert.deepEqual([p.phase,p.ws,p.z,p.pallet,p.service],['fault',3,3,interrupted.pallet,interrupted.service])
    }
    assert.ok(draws.some(a=>a.token!==token&&a.end>at&&a.end<until))
    assert.deepEqual(packets.flatMap(q=>q.request.resume),[token])
    const phases=events.filter(e=>e[0]==='device-frame-v2'&&e[1]===token).map(e=>e[5])
    assert.deepEqual(phases,['claim','queued','start','sample','fault','ready','complete'])
    const verify=find('reconciled',token)
    const resumed=one(packets,q=>q.request.resume.includes(token))
    assert.ok(resumed.time>=until&&resumed.seq>one(packets,
      q=>q.frames.some(f=>f.token===token&&f.phase==='ready')).seq)
    assert.deepEqual(find('uncertain',token).slice(2,4),['fault','running'])
    assert.equal(verify[2],'running')
    assert.ok(events.indexOf(verify)<events.indexOf(find('reported',token)))
    witness=blocks.find(b=>b.zone==='2.3'&&b.start>at&&b.start<until&&b.end>=until)
    assert.ok(witness,'Expected real upstream blocking behind the held work')
    marks.fault=ticks.findIndex(t=>t.positions.some(p=>p.phase==='fault'))
    marks.block=witness.index
    marks.ready=ticks.findIndex(t=>t.positions.some(p=>p.phase==='ready'))
    marks.resume=ticks.findIndex(t=>t.time>=until&&t.positions.some(p=>p.token===token&&p.phase==='Draw'))
    assert.ok(Object.values(marks).every(i=>i>=0))
  }else{
    assert.equal(alarm.length,0)
    assert.equal(count('fault'),0)
  }
  const summary={jobs:jobs.length,pieces:items.length,draws:draws.length,moves:moves.length,
    handoffs:handoffs.length,services:calls.size,busyRobots:3,parallelMs:parallel.time,
    alarms:alarm.length,blocks:blocks.length,witness,stored:last.stored,free:last.free,elapsedMs:last.time,
    events:r.seq,deviceCycles:dispatch.length,reported:count('reported')}
  assert.equal(info.transport,'industrial')
  const field=fieldProof(dir,data,packets,marks)
  summary.field=field.summary
  return {summary,items,ticks,marks,blocks,actions,field}
}

export function compareRuns(normal,drill){
  const lineage=r=>r.items.map(i=>[i.job,i.lot,i.parent,i.piece,i.pallet,i.serial,i.program,
    i.draws.map(d=>[d.ws,d.recipe,d.color])]).sort()
  assert.equal(normal.summary.alarms,0)
  assert.equal(drill.summary.alarms,1)
  assert.deepEqual(lineage(normal),lineage(drill))
  return {normal:normal.summary,drill:drill.summary,deltaMs:drill.summary.elapsedMs-normal.summary.elapsedMs,matched:drill.items.length}
}

// Mutate only in-memory copies of real device records. The saved run remains
// usable for independent replay and the controller never sees these packets.
export function checkCorruptions(run){
  console.log('Rejected field mismatches',corruptField(run.dir,run))
  const invalidate=[
    ['RobotStopDrawing',(e,rows)=>rows.splice(rows.indexOf(e),1)],
    ['RobotStartDrawing',(e,rows)=>rows.splice(rows.indexOf(e),0,e)],
    ['ConveyorStopTransferring',e=>e.msg.PalletID++],
    ['Draw',e=>{e.args.Color=0}],
    ['OutOfInk',e=>{e.token=-1}]
  ]
  for(const [type,corrupt] of invalidate){
    const copy=structuredClone(run)
    const match=e=>(e.args?.Process||name(e))===type
    const rows=copy.packets.find(q=>q.raw.some(match)).raw
    corrupt(rows.find(match),rows)
    assert.throws(()=>verifyFastory(copy),assert.AssertionError,type)
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const proof=verifyFastory(readRun(process.argv[2]))
  console.log(process.argv[3]?compareRuns(proof,verifyFastory(readRun(process.argv[3]))):proof.summary)
}
