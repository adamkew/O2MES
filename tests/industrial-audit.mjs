// Cross-check a retained rehearsal without connecting to the plant or
// opening its live SQLite writer. CSV goes to stdout only after validation.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {validateHandoff} from '../scripts/industrial/controller.mjs'
import {verifyLine} from './industrial-proof.mjs'

const out=process.argv[2]
assert.ok(out,'Usage: node tests/industrial-audit.mjs test-results/industrial-XXXXXX')
const read=name=>readFileSync(join(out,name),'utf8')
const load=name=>JSON.parse(read(name+'.json'))
const log=name=>read(name+'.jsonl').trim().split('\n').map(JSON.parse)
const evidence=load('evidence')
const {result:s,recovery:r,info}=evidence
const records=log('industrial')
const [plant,...packets]=log('plant')
assert.equal(evidence.replayed,true)
assert.equal(evidence.model.trim(),read('published.scm').trim())
assert.deepEqual(info,load('container'))
assert.equal(plant.ready,info.session)
assert.equal(packets.length,records.length)
for(const [i,{request,mqtt,opcua,registers}] of records.entries()){
  assert.equal(request.seq,i+1)
  assert.deepEqual(packets[i],{rx:request,tx:mqtt,ua:opcua,hr:registers})
}
assert.deepEqual(verifyLine({records,info},evidence),evidence.summary)
const checkpoint=load('interrupted'),moving=load('moving'),lost=load('destroy')
for(const k of Object.keys(lost))assert.deepEqual(lost[k],r[k])
for(const k of Object.keys(moving))assert.deepEqual(moving[k],evidence.moving[k])
for(const k of Object.keys(checkpoint.recovery))assert.deepEqual(checkpoint.recovery[k],r[k])
if(info.plc){
  assert.deepEqual(log('plc'),evidence.power.scans)
  assert.deepEqual(log('onsite'),evidence.reviews.flatMap(x=>[x.field,x.field]))
  const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
  for(const x of evidence.reviews){
    const bytes=readFileSync(join(out,'pre-'+x.kind+'.retain'))
    assert.equal(sha(bytes),x.before)
    const retain=JSON.parse(bytes.subarray(bytes.indexOf(10)+1))
    const original=records[x.bad-2]
    assert.deepEqual(retain,{seq:original.request.seq,digest:original.opcua.plc.digest,
      pending:false,starts:original.mqtt.starts,program:info.plc.program})
    // Reconstruct the injected bit flip on a private copy only.
    if(x.kind==='corrupt'){
      bytes[bytes.length-2]^=1
      assert.equal(sha(bytes),x.after)
    }else assert.equal(x.after,null)
  }
}
const logs=log('plant-boots')
assert.deepEqual(logs.filter(x=>x.rx),packets)
assert.deepEqual(logs.filter(x=>x.power_loss),evidence.power.cuts)
assert.deepEqual(log('retries'),evidence.power.retries)
assert.deepEqual(logs.filter(x=>x.ready),info.boots.map(({container,started,reason,exitCode,...boot})=>boot))
assert.deepEqual(checkpoint.events,s.events.slice(0,r.seqBefore))
assert.equal(checkpoint.runs.length,r.retained.length)
for(const x of r.retained){
  const held=checkpoint.runs.find(y=>y.token===x.token)
  assert.deepEqual([held.state,held.previous,held.machine,held.members],['unknown','running',x.machine,[x.lot]])
}
// Replay the handoff with the actual MES interruption, then corrupt one
// identity, quantity or freshness guarantee at a time. No mutation of the
// source evidence or connection to a running controller.
const before=records[r.seq-1],after=records[r.seq]
const tokens=new Set(checkpoint.runs.map(x=>x.token))
const pending=new Map(records.slice(0,r.seq).flatMap(row=>row.request.dispatch)
  .filter(d=>tokens.has(d.token)).map(d=>[d.token,d]))
const device_cycles=checkpoint.runs.map(({token})=>{
  const {event:[,,machine,job,lot,,piece,elapsed_ms]}=checkpoint.events.findLast(
    e=>e.event[0]==='device-frame-v2'&&e.event[1]===token)
  return {token,machine,job,lot,piece,elapsed_ms}
})
const verify=(left,right)=>validateHandoff(left,right,pending,tokens,{runs:checkpoint.runs,device_cycles},
  records.slice(0,right.mqtt.seq).flatMap(row=>row.mqtt.events))
assert.equal(verify(before,after).length,tokens.size)
for(const tamper of [
  a=>a.opcua.retained.pop(),
  a=>a.opcua.retained.push(a.opcua.retained[0]),
  a=>a.opcua.retained[0].elapsed++,
  a=>a.mqtt.starts++,
  a=>a.registers[2]++,
  a=>a.opcua.session+='-other',
  ...['job','piece','lot','machine','token'].map(k=>a=>{
    const items=a.opcua.retained
    const other=items.find(it=>it[k]!==items[0][k])
    assert.ok(other)
    ;[other[k],items[0][k]]=[items[0][k],other[k]]
  })
]){
  const fake=structuredClone(after)
  tamper(fake)
  assert.throws(()=>verify(before,fake))
}
const offline=records[moving.seq-1],online=records[moving.seq]
assert.equal(verify(offline,online).length,tokens.size)
for(const tamper of [
  a=>a.opcua.frames.pop(),
  a=>a.opcua.frames.push(a.opcua.frames[0]),
  a=>a.opcua.history.splice(0),
  a=>a.opcua.frames[0].piece+='-foreign',
  a=>a.registers[4]++
]){
  const fake=structuredClone(online)
  tamper(fake)
  assert.throws(()=>verify(offline,fake))
}
const rows=[['工单','母批','子批','工件号','成品序列号','工序次数','设备路径','设备派工号','缸孔直径 (mm)','判定','异常','检验凭据']]
for(const t of s.trace){
  const j=s.operations.jobs.find(x=>x.id===t.order)
  const checks=j.measurements.filter(x=>x.lot===t.lot)
  const devices=t.device_tokens.map(token=>s.device_cycles.find(c=>c.token===token))
  const incidents=evidence.faults.filter(f=>f.lot===t.lot).map(f=>f.machine+' '+(f.until-f.at)+' s')
  for(const cut of evidence.power.cuts)if(cut.piece===t.device_piece)
    incidents.push(cut.committed?'上架断电后补回执':cut.rpm?'带载断电后续作':'开工断电后续作')
  if(evidence.power.scans?.some(x=>x.cut&&x.piece===t.device_piece))incidents.push('软 PLC 断电续作')
  for(const x of evidence.reviews||[])if(x.piece===t.device_piece)
    incidents.push((x.kind==='corrupt'?'保持文件损坏、读数缺失':'保持文件丢失、工件号冲突')+' · 复核 '+x.ref)
  if(r.retained.some(x=>x.lot===t.lot))incidents.push('容器重建接管',
    evidence.moving.completed.some(x=>x.lot===t.lot)?'离线完工补收':'原件续作')
  rows.push([j.id,t.parent_lots.join(' → '),t.lot,t.device_piece,t.serials[0],
    j.resource_actuals.filter(a=>a.lots.includes(t.lot)).length,
    devices.map(x=>x.machine).join(' → '),t.device_tokens.join(' → '),
    checks.map(m=>(m.value/1e6).toFixed(4)).join(' → '),checks.map(m=>m.pass?'合格':'判退').join(' → '),
    incidents.join(' / '),checks.map(m=>m.reference).join(' / ')])
}
function quote(value){
  let cell=String(value)
  if(/^\s*[=+\-@\t\r]/.test(cell)&&!/^@B[0-9]+$/.test(cell))cell="'"+cell
  return '"'+cell.replaceAll('"','""')+'"'
}
process.stdout.write('\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n')
