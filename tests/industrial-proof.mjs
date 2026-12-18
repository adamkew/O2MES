import assert from 'node:assert/strict'
import {verifyPLC} from './plc-proof.mjs'
import {decodeFrame} from '../scripts/industrial/controller.mjs'

export function verifyLine(wire,{result:s,digest,denied,recovery,moving,power,faults,defect,reviews=[]}){
  const {records:r,info}=wire
  const events=k=>s.events.filter(x=>x.event[0]===k)
  if(info.plc)verifyPLC(r,info,power,reviews,events)
  const jobs=s.operations.jobs
  const held=recovery.retained.length
  assert.deepEqual(jobs.map(j=>j.qty),[5,4,3])
  assert.equal(s.device_bindings.length,12)
  assert.deepEqual([s.serial,s.scrap,s.reworked,s.wip.length,s.runs.length],[12,0,1,0,0])
  assert.equal(s.stock.find(x=>x.sku==='CAST').qty,8)
  assert.equal(s.stock.filter(x=>x.bin==='stock'&&x.qty===1).length,12)
  for(const [k,n] of Object.entries({occupied:0,visiting:0,in_transit:0,moving:0,opened:89,closed:89,
    claims:178,releases:178,loads:25,deliveries:25,units:76}))assert.equal(s.activity[k],n,k)
  for(const [k,n] of Object.entries({split:12,dispatched:89,accepted:89,reported:89,consumed:12,
    'release-confirmed':76,'cargo-loaded':25,'cargo-delivered':25,'quality-decision':13,
    'putaway-confirmed':12,received:12,serialized:12,fulfilled:3,reworked:1,
    fault:2,restored:2,uncertain:held*2+2+reviews.length,reconciled:held*2+2+reviews.length,'device-takeover':held*2}))assert.equal(events(k).length,n,k)
  for(const x of denied)assert.ok(!s.events.some(e=>e.request_id===x.id))
  const dispatch=r.flatMap(x=>x.request.dispatch),starts=r.flatMap(x=>x.request.start)
  const samples=r.flatMap(x=>x.opcua.frames)
  const native=r.flatMap(x=>x.mqtt.events)
  assert.equal(new Set(dispatch.map(d=>d.token)).size,76)
  assert.equal(dispatch.length,76)
  assert.equal(starts.length,76)
  assert.equal(s.device_cycles.length,76)
  assert.equal(s.trace.length,12)
  assert.equal(new Set(starts.map(d=>d.token)).size,76)
  // Manual fault verification resumes the timed MES task. It must never
  // duplicate a physical start, an open visit or a unit of output.
  for(const d of dispatch){
    const resumes=faults.filter(f=>f.token===d.token).length
    assert.equal(events('started').filter(x=>x.event[1]===d.token).length,1+resumes)
    assert.equal(events('reported').filter(x=>x.event[1]===d.token).length,1)
  }
  for(const get of [x=>x.device_piece,x=>x.lot,x=>x.serials[0]])assert.equal(new Set(s.trace.map(get)).size,12)
  assert.equal(new Set(dispatch.filter(x=>x.machine.startsWith('AGV')).map(d=>d.machine)).size,3)
  let physicalStarts=0
  for(const row of r){
    physicalStarts+=row.request.start.length
    assert.equal(row.mqtt.starts,physicalStarts)
    const {opcua,mqtt,registers:h,request:q}=row
    assert.ok(row.mid>0)
    assert.deepEqual([mqtt.session,opcua.session,q.session],[info.session,info.session,info.session])
    assert.equal(mqtt.stamp,info.stamp)
    assert.deepEqual([mqtt.seq,opcua.seq,h[0],h[1],h[6]],[q.seq,q.seq,q.seq,mqtt.stamp,mqtt.sim%65536])
    assert.equal(mqtt.sim,opcua.sim)
    for(const x of opcua.spindles)assert.ok(s.device_cycles.some(c=>c.machine===x.machine&&c.job===x.job&&c.piece===x.piece))
  }
  assert.equal(r.at(-1).mqtt.orders.length,3)
  assert.deepEqual(r.at(-1).registers.slice(2,6),[12,0,25,0])
  const parallel=r.filter(x=>x.opcua.spindles.filter(y=>y.state==='Executing'&&y.load>0&&y.rpm>0).length===6)
  assert.ok(parallel.length>0)
  for(const row of parallel){
    for(const k of ['machine','piece'])assert.equal(new Set(row.opcua.spindles.map(c=>c[k])).size,6)
  }
  assert.ok(parallel.some(x=>new Set(x.opcua.spindles.map(a=>a.job)).size>1))
  assert.ok(held>1&&recovery.stored>0&&recovery.inTransit>0)
  assert.notEqual(recovery.oldPid,recovery.newPid)
  assert.equal(recovery.seqBefore,recovery.seqAfter)
  const before=r[recovery.seq-1],after=r[recovery.seq]
  assert.equal(before.mqtt.sim,after.mqtt.sim)
  assert.deepEqual(before.opcua.retained,recovery.retained)
  assert.deepEqual(after.opcua.retained,recovery.retained)
  assert.deepEqual(after.registers.slice(1),before.registers.slice(1))
  for(const packet of [before,after]){
    assert.ok(packet.request.inspect)
    assert.equal(packet.request.dispatch.length+packet.request.start.length+packet.opcua.frames.length,0)
  }
  const {boots}=info
  assert.equal(boots.length,5)
  assert.equal(power.cuts.length,3)
  const deviceRetries=power.retries.filter(x=>x.newBoot!==x.oldBoot)
  assert.equal(deviceRetries.length,3)
  for(const [i,cut] of power.cuts.entries()){
    const boot=boots[i+1],retry=deviceRetries[i]
    assert.equal(boot.container,boots[0].container)
    assert.notEqual(boot.started,boots[i].started)
    assert.equal(boot.exitCode,137)
    assert.equal(boot.starts,cut.starts)
    assert.equal(boot.sim,cut.sim)
    assert.deepEqual([retry.seq,retry.oldBoot,retry.newBoot],[cut.power_loss,i+1,i+2])
    assert.notEqual(retry.oldPid,retry.newPid)
    assert.equal(r[retry.seq-1].mqtt.starts,cut.starts)
  }
  assert.notEqual(boots[3].container,boots[4].container)
  assert.ok(boots.slice(1).every(b=>b.restored&&b.stamp===boots[0].stamp))
  const cut=power.cuts[0],retry=power.retries[0]
  assert.ok(cut.ticks>0&&retry.newPid!==retry.oldPid)
  assert.deepEqual([boots[1].pending,boots[1].sim,boots[1].ticks,boots[1].starts],
                   [cut.power_loss,cut.sim,cut.ticks,cut.starts])
  assert.equal(retry.seq,cut.power_loss)
  assert.ok(r[retry.seq-1].request.start.some(d=>d.token===cut.token&&d.piece===cut.piece))
  assert.equal(native.filter(x=>x.token===cut.token&&x.event==='machining_start').length,1)
  assert.ok(recovery.removed&&recovery.container!==recovery.newContainer)
  const mid=power.cuts[1],resumed=r[mid.power_loss-1],priorCut=r[mid.power_loss-2]
  assert.ok(mid.rpm>0&&mid.load>0&&mid.step&&mid.ticks>=3)
  assert.equal(priorCut.mqtt.sim+mid.ticks,mid.sim)
  assert.ok(resumed.mqtt.sim>mid.sim)
  assert.deepEqual([boots[2].pending,boots[2].ticks],[mid.power_loss,mid.ticks])
  assert.equal(native.filter(x=>x.token===mid.token&&x.event==='machining_start').length,1)
  assert.ok(resumed.opcua.spindles.some(x=>x.machine===mid.machine&&x.piece===mid.piece))
  const sealed=power.cuts[2],saved=r[sealed.power_loss-1]
  assert.ok(sealed.committed)
  assert.equal(deviceRetries[2].seq,sealed.power_loss)
  assert.deepEqual([boots[3].seq,boots[3].pending,boots[3].sim],[sealed.power_loss,0,sealed.sim])
  assert.equal(saved.registers[2],1)
  assert.equal(native.filter(x=>x.event==='stored'&&x.piece===sealed.piece).length,1)
  assert.ok(saved.opcua.frames.some(f=>f.event==='stored'&&f.token===sealed.token&&f.piece===sealed.piece))
  assert.equal(boots[4].seq,recovery.seq)
  assert.equal(boots[4].sim,recovery.sim)
  assert.equal(info.container,recovery.newContainer)
  assert.equal(info.container,moving.container)
  assert.notEqual(moving.pid,moving.newClient)
  const prior=r[moving.seq-1],online=r[moving.seq]
  assert.ok(prior.request.inspect&&online.request.inspect&&moving.sim<moving.until)
  assert.deepEqual(moving.retained,prior.opcua.retained)
  assert.deepEqual(moving.completed,online.opcua.frames)
  assert.deepEqual(moving.active,online.opcua.retained)
  assert.ok(moving.completed.length&&moving.active.length)
  assert.deepEqual(online.opcua.history.flatMap(t=>t.frames.filter(f=>f.phase==='complete')),moving.completed)
  assert.deepEqual(online.opcua.history.flatMap(t=>t.events),online.mqtt.events)
  assert.equal(online.request.dispatch.length+online.request.start.length,0)
  assert.equal(online.mqtt.sim,moving.until)
  assert.equal(online.mqtt.starts,prior.mqtt.starts)
  assert.ok(moving.observations.at(-1)[6]>moving.observations[0][6])
  for(const h of moving.observations){
    assert.deepEqual(h.slice(0,2),prior.registers.slice(0,2))
    assert.ok(h[6]>=moving.sim&&h[6]<=moving.until)
  }
  const recovered=[...moving.active,...moving.completed]
  assert.equal(recovered.length,held)
  for(const old of moving.retained){
    const same=recovered.filter(f=>f.token===old.token)
    assert.equal(same.length,1)
    const f=same[0]
    for(const k of ['machine','piece','job','lot'])assert.equal(f[k],old[k])
    assert.ok(f.elapsed>old.elapsed)
    const auto=events('device-takeover').filter(e=>e.event[1]===f.token)
    assert.deepEqual(auto.map(e=>e.event[7]),['ready',f.phase||'ready'])
    assert.ok(auto[0].event[6]<auto[1].event[6])
    assert.ok(events('reported').filter(e=>e.event[1]===f.token).every(e=>e.seq>auto[1].seq))
  }
  assert.equal(events('reconciled').filter(e=>e.event[3]==='@device').length,held*2)
  assert.equal(faults.length,2)
  for(const incident of faults){
    const {token,machine,seq,readySeq,until,at,piece}=incident
    const agv=machine.startsWith('AGV')
    assert.equal(until-at,agv?42:95)
    const gap=r.slice(seq-1,readySeq-1)
    assert.ok(gap.some(x=>x.opcua.frames.some(f=>f.token!==token)))
    assert.ok(!gap.some(x=>x.request.start.some(d=>d.machine===machine)))
    for(const packet of gap){
      if(agv){
        const offset=7+3*(Number(machine.slice(-1))-1)
        assert.deepEqual(packet.registers.slice(offset,offset+2),[4,1])
      }else{
        const spindle=packet.opcua.spindles.find(x=>x.machine===machine)
        assert.deepEqual([spindle.state,spindle.piece,spindle.rpm],['Stopped',piece,0])
      }
    }
    assert.equal(r[readySeq-1].opcua.frames.find(f=>f.token===token).phase,'ready')
  }
  assert.ok(defect.value<40008000&&defect.recheck>=40008000&&defect.recheck<=40020000)
  const seq=(kind,match)=>events(kind).find(x=>match(x.event)).seq
  for(const j of jobs){
    const traces=s.trace.filter(t=>t.order===j.id)
    assert.equal(traces.length,j.qty)
    assert.ok(j.phase==='completed'&&j.good===j.qty&&j.deliverable_qty===j.qty)
    const order=r.at(-1).mqtt.orders.find(x=>x.code===j.id)
    assert.deepEqual([order.qty,order.born,order.done],[j.qty,j.qty,j.qty])
    const parent=events('lot').find(x=>x.event[2]===j.id&&x.event[4]===j.qty).event[1]
    for(const t of traces){
      const {lot,device_piece:piece}=t
      assert.deepEqual(t.parent_lots,[parent])
      assert.equal(t.serials.length,1)
      assert.deepEqual(events('serialized').filter(x=>x.event[2]===lot).map(x=>x.event.slice(1)),
        [[t.serials[0],lot,j.id]])
      assert.ok(events('split').some(x=>x.event[1]===parent&&x.event[2]===lot&&x.event[3]===1))
      const c=s.device_cycles.filter(x=>x.lot===lot)
      const retry=piece===defect.piece
      const measures=j.measurements.filter(x=>x.lot===lot)
      const decisions=j.decisions.filter(x=>x.lot===lot)
      assert.deepEqual(decisions.map(x=>x.action),retry?['rework','accept']:['accept'])
      assert.deepEqual(measures.map(x=>x.pass),retry?[false,true]:[true])
      assert.deepEqual(measures.map(x=>x.value),c.filter(x=>x.metric==='缸孔直径').map(x=>x.value))
      assert.ok(measures.every(m=>m.reference==='QC-'+piece+'-'+m.token))
      const work=j.resource_actuals.filter(a=>a.lots.includes(lot))
      assert.ok(work.length===(retry?12:7)&&work.every(a=>a.outcome==='reported'))
      assert.ok(s.stock.some(x=>x.owner===j.id&&x.lot===lot&&x.bin==='stock'))
      const pass=['transfer','process','process','process']
      assert.deepEqual(c.map(x=>x.action),[...pass,...(retry?pass:[]),'transfer','putaway'])
      assert.deepEqual(t.device_tokens,c.map(x=>x.token))
      assert.ok(c.every((x,i)=>x.piece===piece&&x.job===j.id&&x.phase==='complete'&&(!i||x.origin===c[i-1].destination)))
      const seen=native.filter(x=>x.lot===lot)
      assert.ok(seen.every(x=>x.piece===piece&&x.job===j.id))
      const flow=['delivered','machining_start','machined','deburred','inspected']
      assert.deepEqual(seen.filter(x=>flow.includes(x.event)||x.event==='stored').map(x=>x.event),
        [...flow,...(retry?flow:[]),'stored'])
      for(const x of c){
        const d=dispatch.find(y=>y.token===x.token)
        assert.deepEqual(d,starts.find(y=>y.token===x.token))
        assert.deepEqual([d.revision,d.digest,d.job,d.lot,d.machine,d.action,d.from,d.to,d.orderQty,d.qty],
          [2,digest,j.id,lot,x.machine,x.action,x.origin,x.destination,j.qty,1])
        const frames=samples.filter(f=>f.token===x.token)
        assert.equal(frames.filter(f=>f.phase==='start').length,1)
        assert.equal(frames.filter(f=>f.phase==='complete').length,1)
        assert.equal(frames[0].phase,'start')
        assert.equal(frames.at(-1).phase,'complete')
        assert.equal(frames.at(-1).elapsed,x.elapsed_ms)
        assert.ok(frames.every(f=>f.piece===piece&&f.job===j.id&&f.machine===x.machine))
        const log=events('device-frame-v2').filter(e=>e.event[1]===x.token).map(e=>e.event[5])
        const expected=['claim','queued',...r.flatMap(row=>[
          ...row.opcua.frames.filter(f=>f.token===x.token).map(f=>f.phase),
          ...([after,online].includes(row)&&row.opcua.retained.some(f=>f.token===x.token)?['ready']:[]),
          ...(reviews.some(y=>y.reset===row.mqtt.seq&&y.token===x.token)?['ready']:[])])]
        assert.deepEqual(log,expected)
        const msg=r.find(p=>p.opcua.frames.includes(frames.at(-1)))
        assert.equal(x.ref,info.session+'-'+x.token+'-complete-'+msg.mqtt.seq)
        if(x.machine.startsWith('CNC')){
          const programs=[...frames,...online.opcua.history.flatMap(h=>h.frames.filter(f=>f.token===x.token))].map(f=>f.tags['Production/ActiveProgram/Step'].split(' ')[0]).filter(Boolean)
          for(const op of ['OP10','OP20','OP30','OP40','OP50','OP60'])assert.ok(programs.includes(op))
        }
      }
      const path=[...(retry?[seq('quality-decision',e=>e[1]===lot&&e[4]==='rework'),
        seq('reworked',e=>e[1]===lot),seq('cargo-delivered',e=>e[3]===c[4].token),
        seq('dispatched',e=>e[2]===c[5].token)]:[]),
        seq('quality-decision',e=>e[1]===lot&&e[4]==='accept'),seq('dispatched',e=>e[2]===c.at(-2).token),
        seq('cargo-delivered',e=>e[3]===c.at(-2).token),seq('dispatched',e=>e[2]===c.at(-1).token),
        seq('putaway-confirmed',e=>e[3]===piece),seq('reported',e=>e[1]===c.at(-1).token),
        seq('received',e=>e[1]===lot),seq('serialized',e=>e[2]===lot),seq('fulfilled',e=>e[1]===j.id)]
      assert.ok(path.every((n,i)=>i===0||n>path[i-1]))
    }
  }
  for(const [machine,index] of [['AGV1',8],['ASRS1',2]]){
    const packet=structuredClone(r.find(x=>x.opcua.frames.some(f=>f.machine===machine&&f.phase==='complete')))
    const f=packet.opcua.frames.find(f=>f.machine===machine&&f.phase==='complete')
    const d=dispatch.find(x=>x.token===f.token)
    decodeFrame(d,f,packet,native)
    packet.registers[index]++
    assert.throws(()=>decodeFrame(d,f,packet,native))
  }
  return {scans:r.length,frames:samples.length,parallel:parallel.length,peak:parallel[0].mqtt.seq,
    sim:r.at(-1).mqtt.sim,trips:r.at(-1).registers[4],stock:r.at(-1).registers[2]}
}
