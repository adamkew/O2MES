// Compare host reads with the two Docker processes' independent journals.
// The view consumes only the verified scans, never the Docker control plane.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {decodeScan} from '../scripts/fastory/industrial.mjs'
import {reconcile} from '../scripts/fastory/rejoin.mjs'

const one=xs=>{assert.equal(xs.length,1);return xs[0]}
export function fieldProof(dir,{info,link,result},packets,marks){
  const read=f=>readFileSync(join(dir,f),'utf8')
  const rows=f=>read(f+'.jsonl').trim().split('\n').map(JSON.parse)
  const gateway=rows('gateway'),plant=rows('plant'),host=rows('industrial')
  const boot=gateway.filter(r=>r.ready)
  const transitions=plant.filter(r=>r.offline)
  const events=result.events.map(x=>x.event)
  const takeovers=events.filter(e=>e[0]==='device-takeover')
  assert.equal(boot.length,info.drill?2:1)
  assert.deepEqual(boot,info.boots.map(({ports,started,client,...ready})=>ready))
  const sent=gateway.filter(r=>r.rx)
  assert.equal(sent.length,host.length)
  for(const [i,r] of host.entries()){
    assert.deepEqual(sent[i],{rx:r.rx,tx:r.mqtt,ua:r.opcua,hr:r.registers},'Gateway mismatch at scan '+(i+1))
  }
  assert.deepEqual(gateway.filter(r=>r.echo),[{echo:info.echo.seq}])
  assert.equal(host[info.echo.seq-1].mid,info.echo.mid)
  assert.notEqual(info.echo.repeat,info.echo.mid)
  assert.ok(host[info.echo.seq-1].rx.request.start.length)
  assert.equal(host.length,packets.length)
  const clock=plant.filter(r=>!r.offline)
  assert.equal(clock.length,host.length)
  const counts=[0,0,0]
  let end=-1
  const scans=host.map((row,i)=>{
    const {request,...packet}=packets[i]
    const {seq,time}=packet
    assert.deepEqual(row.rx,{request,session:info.session.run,seq})
    assert.deepEqual(decodeScan(row,request,info.stamp,counts),packet)
    assert.deepEqual(clock[i],{seq,time,start:request.start,inspect:!!request.inspect})
    end+=packet.ticks.length
    return {end,time,seq,mid:row.mid,regs:row.registers,frames:packet.frames.length,
      dispatch:request.dispatch.length,start:request.start.length,events:packet.raw.length}
  })
  assert.deepEqual(counts,[486,216,27])
  assert.equal(!!link,info.drill)
  const summary={scans:scans.length,duplicates:1,outages:transitions.length,takeovers:takeovers.length}
  if(!link){
    assert.deepEqual([transitions,takeovers,clock.filter(x=>x.inspect)],[[],[],[]])
    return {summary,scans}
  }
  const {seq,exit,failedRead,reason,before,after}=link.outage
  const prior=packets[seq-1],fresh=packets[seq]
  const held=JSON.parse(read('held.json'))
  assert.ok(link.restarted&&exit===137&&failedRead>0&&/refused|reset|closed|unreachable/i.test(reason))
  for(const failed of [link.outage.mqtt,link.outage.opcua])assert.ok(failed.status>0&&failed.error.length)
  assert.notEqual(info.boots[0].started,info.boots[1].started)
  assert.notEqual(info.boots[0].client,info.boots[1].client)
  assert.equal(info.boots[1].stamp,info.boots[0].stamp)
  assert.ok(boot[1].offline&&boot[1].seq===seq&&boot[1].time===fresh.time)
  assert.deepEqual(before,host[seq-1].registers)
  assert.deepEqual(after,host[seq].registers)
  assert.deepEqual(one(transitions),{offline:true,seq,from:prior.time,time:fresh.time,
    registers:[seq,...after.slice(1)],frames:fresh.frames})
  assert.equal(one(clock.filter(x=>x.inspect)).seq,seq+1)
  assert.deepEqual([fresh.request.start,fresh.request.dispatch,fresh.request.resume],[[],[],[]])
  assert.deepEqual([link.at,link.until,link.held],[prior.time,fresh.time,held.seq])
  assert.ok(fresh.time>prior.time&&link.held>link.from&&link.restored>link.held)
  assert.ok(after[13]>before[13]&&after[14]>before[14]&&after[15]>before[15])
  const pending=new Map(packets.slice(0,seq).flatMap(x=>x.request.dispatch)
    .filter(d=>held.runs.some(r=>r.token===d.token)).map(d=>[d.token,d]))
  const checked=reconcile(prior,fresh,held,pending)
  assert.equal(link.visits.length,checked.length)
  assert.equal(takeovers.length,checked.length)
  assert.ok(link.completed===fresh.frames.length&&link.completed>0)
  assert.ok(link.continued===fresh.retained.length&&link.continued>0)
  assert.equal(link.held-link.from,checked.length)
  assert.equal(events.filter(e=>e[0]==='uncertain'&&e[2]==='lost').length,checked.length)
  const visits=link.visits.map(v=>{
    const {token:t,piece,job,lot,machine,phase,epoch}=v
    const {frame:f}=one(checked.filter(x=>x.d.token===t))
    const run=one(held.runs.filter(r=>r.token===t))
    assert.deepEqual([v.visit,epoch],[one(run.visits).id,run.epoch])
    assert.deepEqual([f.piece,f.phase,f.machine,f.job,f.lot],[piece,phase,machine,job,lot])
    const ev=verb=>one(events.filter(e=>e[0]===verb&&e[1]===t))
    const lost=ev('uncertain'),take=ev('device-takeover'),restored=ev('reconciled')
    assert.deepEqual(lost.slice(2,4),['lost','running'])
    assert.deepEqual(take.slice(2,8),[machine,job,lot,piece,epoch,phase])
    assert.deepEqual(restored.slice(2),[phase==='complete'?'completed':'running','@device',take[8]])
    const sequence=[ev('started'),lost,restored,take,ev('reported')].map(e=>events.indexOf(e))
    assert.deepEqual(sequence,sequence.toSorted((a,b)=>a-b))
    const tokenFrames=events.filter(e=>e[0]==='device-frame-v2'&&e[1]===t)
    for(const step of ['start','complete'])one(tokenFrames.filter(e=>e[5]===step))
    assert.deepEqual(events.filter(e=>e[0]==='unit-evidence'&&e[1]===t).map(e=>e.slice(2,5)),
      [[lot,piece,'begin'],[lot,piece,'end']])
    assert.equal(one(tokenFrames.filter(e=>e[13]===take[8]))[5],phase)
    const priorSlot=prior.retained.find(x=>x.token===t)
    return {...v,pallet:f.pallet,source:'WS'+priorSlot.station+' Z'+priorSlot.zone,
      target:'WS'+f.station+' Z'+f.zone,observed:priorSlot.phase,service:f.service,
      lost:events.indexOf(lost)+1,taken:events.indexOf(take)+1}
  })
  const idle=prior.ticks.at(-1).positions.filter(p=>!p.token)
  assert.equal(idle.length+visits.length,9)
  marks.lost=scans[seq-1].end
  marks.rejoin=scans[seq].end
  Object.assign(summary,{continued:link.continued,completed:link.completed,waiting:idle.length,
    offlineMs:fresh.time-prior.time,moves:after[13]-before[13],handoffs:after[14]-before[14]})
  return {summary,scans,visits,idle}
}

export function corruptField(dir,{data,packets}){
  const {seq}=data.info.outage
  const prior=packets[seq-1],fresh=packets[seq]
  const held=JSON.parse(readFileSync(join(dir,'held.json')))
  const pending=new Map(packets.slice(0,seq).flatMap(q=>q.request.dispatch)
    .filter(d=>held.runs.some(r=>r.token===d.token)).map(d=>[d.token,d]))
  const negatives=[
    x=>x.retained.pop(),
    x=>x.retained[0].pallet++,
    x=>x.retained[0].piece='OTHER',
    x=>x.retained[0].to='OTHER',
    x=>x.frames[0].service='UNKNOWN',
    x=>x.frames.push(x.frames[0]),
    x=>x.raw=x.raw.filter(e=>(e.msg?.MSG||e.msg?.Msg)!=='ConveyorStopTransferring'),
    x=>x.raw=x.raw.filter(e=>e.msg?.MSG!=='RobotStopDrawing'&&e.msg?.Msg!=='RobotStopDrawing'),
    x=>x.ticks.at(-1).loading=false
  ]
  for(const change of negatives){
    const copy=structuredClone(fresh)
    change(copy)
    assert.throws(()=>reconcile(prior,copy,held,pending),assert.AssertionError)
  }
  const sample=JSON.parse(readFileSync(join(dir,'industrial.jsonl'),'utf8').split('\n')[seq])
  const counts=data.info.outage.before.slice(13)
  const check=row=>decodeScan(row,fresh.request,data.info.stamp,counts.slice())
  check(sample)
  for(const change of [x=>x.mqtt.seq--,x=>x.opcua.stamp++,x=>x.registers[8]^=1,x=>x.registers[15]--]){
    const copy=structuredClone(sample)
    change(copy)
    assert.throws(()=>check(copy),assert.AssertionError)
  }
  return negatives.length+4
}
