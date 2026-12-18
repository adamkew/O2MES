import {matchesInventory} from '../scripts/industrial/controller.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

function canonical(x){
  if(Array.isArray(x))return x.map(canonical)
  if(x!==null&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]))
  return x
}
const digest=x=>createHash('sha256').update(JSON.stringify(canonical(x))
  .replace(/[\u0080-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))).digest('hex')

export function verifyPLC(records,info,power,reviews,events){
  const {scans}=power
  const {boots,program}=info.plc
  assert.deepEqual(scans.filter(x=>x.ready),boots.map(({started,exitCode,...x})=>x))
  assert.deepEqual(boots.map(x=>x.health),['ok','ok','corrupt','missing'])
  assert.equal(new Set(boots.map(x=>x.boot)).size,4)
  assert.ok(boots.every(x=>x.program===program&&x.ready===info.session))
  assert.ok(boots.slice(1).every(x=>x.exitCode===137))
  const [trip]=scans.filter(x=>x.cut)
  assert.equal(scans.filter(x=>x.cut).length,1)
  assert.ok(trip.load>0&&trip.rpm>0&&trip.ticks>0)
  const resumed=records[trip.cut-1],previous=records[trip.cut-2]
  assert.equal(previous.mqtt.sim+trip.ticks,trip.sim)
  assert.ok(resumed.mqtt.sim>trip.sim)
  assert.equal(trip.boot,boots[0].boot)
  assert.equal(boots[1].boot,resumed.opcua.plc.boot)
  assert.equal(boots[1].pending,true)
  assert.equal(boots[1].seq,trip.cut)
  assert.equal(boots[1].digest,digest(resumed.request))
  assert.equal(boots[1].starts,trip.starts)
  assert.equal(resumed.mqtt.starts,trip.starts)
  assert.ok(resumed.opcua.spindles.some(x=>x.machine===trip.machine&&x.piece===trip.piece))
  assert.equal(power.retries.length,4)
  assert.equal(power.retries.filter(x=>x.seq===trip.cut&&x.newBoot===x.oldBoot).length,1)
  const masks={issue:1,resume:2,echo:4,inspect:8,reset:16,commit:32}
  assert.equal(scans.filter(x=>x.action==='resume').length,3)
  assert.equal(scans.filter(x=>x.action==='echo').length,1)
  assert.equal(scans.filter(x=>x.action==='reset').length,2)
  assert.equal(scans.filter(x=>x.action==='inspect').length,4)
  const commands=scans.filter(x=>x.action)
  assert.ok(commands.every(x=>x.seq>=1&&x.seq<=records.length))
  let count=0
  for(const row of records){
    const {seq}=row.request
    const log=commands.filter(x=>x.seq===seq)
    const passive=reviews.some(y=>y.bad===seq||y.read===seq)
    const reset=reviews.some(y=>y.reset===seq)
    const retry=power.retries.some(x=>x.seq===seq)
    const echo=power.cuts.some(x=>x.power_loss===seq&&x.committed)
    const expected=passive?['inspect']:reset?['reset']:echo?['issue','commit','echo']:
      retry?['issue','resume','commit']:['issue','commit']
    assert.deepEqual(log.map(x=>x.action),expected,'PLC sequence '+seq)
    assert.deepEqual(row.opcua.plc,log.find(x=>x.action===row.opcua.plc.action))
    count+=row.request.start.length
    for(const x of log){
      const inputs=Buffer.from(x.inputs,'hex')
      assert.equal(inputs.readUInt32BE(4),seq)
      assert.equal(inputs.readUInt32BE(12),row.request.start.length)
      assert.equal(x.outputs,masks[x.action])
      assert.equal(x.digest,digest(row.request))
      assert.equal(x.starts,passive?0:count)
    }
    assert.equal(row.mqtt.starts,count)
  }
  assert.equal(count,76)
  assert.deepEqual(reviews.map(x=>[x.kind,x.reason]),[['corrupt','missing'],['missing','conflict']])
  for(const name of ['device-discrepancy','device-survey','wip-confirmed'])assert.equal(events(name).length,2)
  for(const x of reviews){
    const base=records[x.bad-2],bad=records[x.bad-1],fresh=records[x.read-1],reset=records[x.reset-1]
    assert.equal(x.bad+1,x.read)
    assert.equal(x.read+1,x.reset)
    assert.equal(bad.opcua.plc.health,x.kind)
    assert.notEqual(x.before,x.after)
    assert.equal(x.after===null,x.kind==='missing')
    for(const r of [bad,fresh,reset]){
      assert.equal(r.request.inspect,true)
      assert.equal(r.request.start.length+r.request.dispatch.length+r.opcua.frames.length+r.mqtt.events.length,0)
      assert.equal(r.mqtt.sim,base.mqtt.sim)
      assert.equal(r.mqtt.starts,x.starts)
      assert.equal(r.opcua.plc.boot,x.boot)
      assert.deepEqual(r.registers.slice(1),base.registers.slice(1))
    }
    const identity=base.opcua.retained.find(f=>f.token===x.token)
    for(const k of ['piece','machine','job','lot'])assert.equal(x[k],identity[k])
    const observed=bad.opcua.retained.find(f=>f.token===x.token)?.piece||'-'
    assert.equal(observed,x.observed)
    assert.notEqual(observed,x.piece)
    assert.equal(observed==='-',x.reason==='missing')
    assert.deepEqual(fresh.opcua.retained,bad.opcua.retained)
    assert.equal(digest(base.opcua.retained),fresh.opcua.holder_digest)
    const approved=field=>matchesInventory(field,base,fresh,x.boot)
    assert.ok(approved(x.field))
    assert.ok(!approved(null))
    for(const change of [
      f=>f.slots.pop(),f=>f.boot='previous',f=>f.seq--,f=>f.starts++,f=>f.sim--,
      ...['piece','machine','job','lot','state'].map(k=>f=>f.slots[0][k]='other')
    ]){
      const fake=structuredClone(x.field)
      change(fake)
      assert.equal(approved(fake),false)
    }
    assert.deepEqual(reset.opcua.retained,base.opcua.retained)
    const match=k=>events(k).find(y=>y.event[1]===x.token&&y.event[2]===x.epoch)
    const alert=match('device-discrepancy'),survey=match('device-survey'),confirmation=match('wip-confirmed')
    assert.deepEqual(alert.event.slice(3),[x.reason,x.observed,x.alarm])
    assert.deepEqual(survey.event.slice(3,8),[x.machine,x.job,x.lot,x.piece,'ready'])
    assert.equal(survey.event[14],x.witness)
    assert.deepEqual(confirmation.event.slice(3),['PLAN-01',x.serial,x.piece,x.alarm,x.witness,x.ref,'ready'])
    assert.deepEqual([alert.seq,survey.seq,confirmation.seq],[x.held,x.survey,x.approved])
    assert.ok(x.held<x.survey&&x.survey<x.approved)
    assert.equal(events('reported').filter(y=>y.event[1]===x.token&&y.seq>x.approved).length,1)
  }
}
