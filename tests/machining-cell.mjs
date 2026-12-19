import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'

export async function runCell({cell,key,out,live,query,job,identity,runtime,digest,shot,taskButton,send,
    wait,click,fill,select,submit,page,field,task}){
  const denied=[]
  const recorded=async()=> (await readFile(join(out,'simfactory.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line))
  const reject=async(command,reason,deviceKey)=>{
    const id=randomUUID()
    const err=await query('live',{revision:2,id,command,deviceKey},false)
    assert.match(err.error,reason)
    denied.push({command:command[0],error:err.error,id})
  }
  const until=async fn=>{
    for(let i=0;i<150;i++){
      cell.check()
      const s=await live()
      if(fn(s))return s
      await delay(150)
    }
    throw Error('Device timeout')
  }
  let probe
  for(const [i,machine] of cell.info.machines.entries()){
    const queued=await until(s=>s.device_cycles.some(x=>x.machine===machine&&x.phase==='queued'))
    const r=queued.runs[0],t=r.token,lot=r.members[0]
    assert.equal(r.machine,machine)
    assert.equal(r.state,'dispatched')
    await identity(runtime,2,digest,queued.seq)
    if(!i)await shot('派工到 Docker 中的 '+machine,'派工 #'+t+' 已在 SimFactory 排队。原生生产计划收到 '+job+'，尚未投料。',runtime)
    await wait('#desk-view article:has-text("'+r.step+'")')
    await send('接单')
    assert.equal((await live()).runs[0].state,'accepted')
    const output=(await recorded()).filter(x=>x.data.token===t)
    assert.deepEqual(output.map(x=>x.data.action||x.data.kind),['dispatch','queued'])
    if(!i){
      assert.equal(output[1].data.born,0)
      await shot('操作员接单','OP-01 已接单，虚拟工厂还没有生成工件。确认开工后才允许自动投料。')
      const spoof=['device-frame-v2',t,machine,job,lot,'start','FAKE',1,'Executing','伪造','-',0,'-','BAD','-','-']
      await reject(spoof,/适配器/,'wrong')
      await reject(spoof,/开工/,key)
      await reject(['ack',t],/./)
    }
    await send('确认开工')
    if(!i){
      await reject(['finish-work',t],/设备完工/)
      await reject(['record-unit',t,lot,'BAD','begin','M-1'],/适配器/)
      await reject(['release-resource',t,machine,'M-2'],/适配器/)
      await runtime.locator('.device-history').getByText(/rpm/).filter({visible:true}).first().waitFor()
      await shot('加工中心正在执行','CNC1 按原生程序推进 OP10 至 OP60。画面为运行中采集的工步、刀具、转速、负载和振动。',runtime)
    }
    const done=await until(s=>s.device_cycles.some(x=>x.token===t&&x.phase==='complete'))
    const receipt=done.device_cycles.find(x=>x.token===t)
    assert.equal(done.runs[0].awaiting_release,false)
    assert.equal(done.runs[0].state,'running')
    assert.equal(done.serial,0)
    assert.equal(receipt.state,'Idle')
    if(!i)probe=receipt
    assert.equal(receipt.piece,probe.piece)
    await identity(page,2,digest,done.seq)
    await identity(runtime,2,digest,done.seq)
    assert.equal(await page.locator(task('record-unit')).count(),0)
    assert.equal(await page.locator(task('release-resource')).count(),0)
    await taskButton('报工').click()
    await shot(machine+' 完工，操作员核对报工',receipt.piece+' · '+receipt.detail+'。设备已释放，等待操作员确认报工。')
    await submit()
    if(!i)await reject(['finish-work',t],/过期/)
  }
  await click('[data-ops-role=inspector]')
  await send('接单')
  await send('确认开工')
  await send('报工')
  const inspection=(await live()).runs[0]
  assert.equal(inspection.state,'inspecting')
  await reject(['reading',inspection.token,probe.metric,1,probe.value+1,probe.unit,'QA-01','QC-01',0,'BAD-QC','-'],/不一致/)
  await taskButton('实测与处置').click()
  const value=page.locator(field('value'))
  assert.equal(await value.inputValue(),(probe.value/1e6).toFixed(4))
  assert.equal(await value.getAttribute('readonly'),'')
  await fill('failed',0)
  await fill('ref','QC-'+probe.piece)
  await shot('质检员复核设备读数','核对工件 '+probe.piece+' 的三站回执。测头原始值按纳米精确存档，图纸范围 40.0000 至 40.0250 mm。')
  await submit()
  assert.equal((await live()).serial,0)
  await taskButton('实测与处置').click()
  await select('result','accept')
  await fill('reason','缸孔尺寸符合 SGH-450-B，内窥检测 OK')
  await shot('质检员确认合格放行','实测已登记，成品尚未入库。由 QC-01 核对记录并提交放行决定。')
  await submit()
  cell.check()
  return {...cell.info,records:await recorded(),denied}
}

export function verifyCell(plant,s){
  const j=s.operations.jobs[0],frames=plant.records.map(x=>x.data)
  const events=k=>s.events.filter(x=>x.event[0]===k)
  assert.deepEqual(events('job-scheduled')[0].event.slice(1,4),['O2MES',j.id,'SGH-450'])
  for(const [k,n] of Object.entries({accepted:4,started:4,reported:4,'wait-met':1,'wait-expired':0,
    'release-confirmed':3,'unit-evidence':6,'quality-decision':1,fulfilled:1,serialized:1}))
    assert.equal(events(k).length,n,k)
  for(const x of plant.denied)assert.ok(!s.events.some(e=>e.request_id===x.id))
  assert.equal(new Set(s.device_cycles.map(c=>c.piece)).size,1)
  for(const c of s.device_cycles){
    const raw=frames.filter(x=>x.token===c.token)
    assert.deepEqual(raw.filter(x=>x.action).map(x=>x.action),['dispatch','start'])
    assert.ok(raw.every(x=>x.job===j.id&&x.lot===c.lot&&x.digest===plant.digest&&x.revision===j.release&&x.machine===c.machine))
    const actual=raw.filter(x=>x.kind==='state'||x.kind==='complete')
    const logged=events('device-frame-v2').filter(x=>x.event[1]===c.token).slice(2)
    assert.deepEqual(actual.map(x=>[x.serial,x.elapsed_ms,x.state]),logged.map(x=>x.event.slice(6,9)))
    const at=k=>events(k).find(x=>x.event[1]===c.token).seq
    assert.ok(at('accepted')<at('started')&&at('started')<logged[0].seq&&logged.at(-1).seq<at('release-confirmed')&&at('release-confirmed')<at('reported'))
  }
  const programs=frames.map(x=>x.tags?.['Production/ActiveProgram/Step']?.slice(0,4)).filter(Boolean)
  assert.deepEqual([...new Set(programs)],['OP10','OP20','OP30','OP40','OP50','OP60'])
  const [cnc,deb,ins]=frames.filter(x=>x.kind==='complete')
  assert.deepEqual([cnc.event,deb.event,ins.event],['machined','deburred','inspected'])
  assert.equal(ins.tags['Result/Last'],'OK')
  assert.equal(j.measurements[0].value,Math.round(cnc.tags['Quality/BoreDiameter']*1e6))
  assert.equal(j.measurements[0].reference,'QC-'+cnc.serial)
  assert.deepEqual(j.material_actuals.map(m=>[m.action,m.lot,m.qty]),[['consumed','CAST-1217',1],['received','@B1',1]])
  assert.deepEqual(s.trace[0].serials,['SN-000001'])
  assert.equal(s.stock.find(x=>x.lot==='CAST-1217').qty,9)
  assert.equal(s.stock.find(x=>x.sku==='SGH-450').qty,1)
  console.log('Device and quality evidence matched',cnc.serial,cnc.tags['Quality/BoreDiameter'],ins.tags['Result/Last'])
}

// Attach the serial cell to a completed release and check that new units of
// one order can interleave with a second order without reusing old identities.
export async function verifyAdditionalOrders(cell,query,live){
  const send=command=>query('live',{id:randomUUID(),revision:2,command})
  for(const [job,qty] of [['CELL-A',2],['CELL-B',1]]){
    await send(['schedule-job','O2MES',job,'SGH-450','件',qty,10,0,Date.now()+3600000,'壳体-A'])
    await send(['release-job',job])
  }
  const deadline=Date.now()+100000
  for(;;){
    cell.check()
    const s=await live()
    if(s.serial===4){
      assert.deepEqual(s.operations.jobs.map(j=>j.good),[1,2,1])
      assert.equal(s.wip.length,0)
      assert.equal(new Set(s.trace.map(x=>x.device_piece)).size,4)
      assert.equal(s.device_cycles.length,12)
      for(const t of s.trace){
        const cycles=s.device_cycles.filter(c=>c.lot===t.lot)
        assert.equal(cycles.length,3)
        assert.ok(cycles.every(c=>c.job===t.order&&c.piece===t.device_piece))
      }
      console.log('Serial cell reattached, orders of 1 + 2 + 1 complete, four distinct parts')
      return
    }
    assert.ok(Date.now()<deadline,'serial cell stalled')
    for(const {token:t,members:[lot],state,machine} of s.runs){
      if(machine==='QA-01'&&state==='dispatched'){
        const probe=s.device_cycles.find(c=>c.lot===lot&&c.metric==='缸孔直径')
        const ref='QC-'+probe.piece
        for(const name of ['ack','begin-work','finish-work'])await send([name,t])
        await send(['reading',t,probe.metric,1,probe.value,probe.unit,machine,'QC-01',0,ref,'-'])
        await send(['signal',lot,t,'accept','QC-01','合格',ref])
      }else{
        const cycle=s.device_cycles.find(c=>c.token===t)
        if(state==='dispatched'&&cycle?.phase==='queued'){
          await send(['ack',t])
          await send(['begin-work',t])
        }else if(state==='running'&&cycle?.phase==='complete')await send(['finish-work',t])
      }
    }
    await delay(180)
  }
}
