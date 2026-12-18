// Three open browser tabs, one local project, one real SQLite event stream.
// The test never accepts an existing site URL. --keep retains the isolated
// Studio directory, screenshots and audit data for an interactive walkthrough.
import {randomBytes} from 'node:crypto'
import {connectCell} from '../scripts/cell/adapter.mjs'
import {runCell,verifyCell,verifyAdditionalOrders} from './machining-cell.mjs'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {writeWalkthrough} from '../scripts/work-order-report.mjs'

const machining=process.argv.includes('--machining')
const key=randomBytes(32).toString('hex')
const model=machining?'housing':'guide-pin'
const drawing=machining?'SGH-450-B':'PIN-042-B'
const route=machining?['CNC1','DEB1','INS1','QA-01']:['CNC-01','WASH-01','CNC-01','QA-01']
const keep=process.argv.includes('--keep')
await mkdir('test-results',{recursive:true})
const out=await mkdtemp(join(keep?resolve('test-results'):tmpdir(),machining?'machining-':'work-order-'))
const db=join(out,'studio')
const job=machining?'WO-SGH-20261217-001':'WO-20261217-001'
let cell,plant
const errors=[],shots=[]
let studio,lines,origin,browser,page,id
async function boot(){
  studio=spawn('./bin/studio',['0','0',db],{stdio:['ignore','pipe','inherit'],env:{...process.env,O2MES_DEVICE_KEY:machining?key:''}})
  lines=createInterface({input:studio.stdout})
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  origin='http://127.0.0.1:'+JSON.parse(line).port
}
async function stop(){
  lines?.close()
  if(studio?.exitCode===null&&!studio.signalCode){
    const exit=once(studio,'exit',{signal:AbortSignal.timeout(6000)})
    studio.kill()
    await exit
  }
}
const url=product=>origin+'/?project='+id+'&product='+product
const query=async(path,body,ok=true)=>{
  const r=await fetch(origin+'/api/projects/'+id+'/'+path,body?{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  const data=await r.json()
  assert.equal(r.ok&&data.ok,ok,data.error||path)
  return data
}
const live=()=>query('live',{query:'result'})
const act=k=>'[data-act="'+k+'"]'
const task=k=>'#desk-view [data-task="'+k+'"]'
const edit=k=>'dialog [data-edit="'+k+'"]'
const field=k=>'#modal-form [name="'+k+'"]'
const submitKey='#modal-form button[type=submit]'
const click=s=>page.locator(s).click()
const fill=(key,value)=>page.locator(field(key)).fill(String(value))
const select=(key,value)=>page.locator(field(key)).selectOption(value)
const wait=s=>page.locator(s).first().waitFor()
const submit=async()=>{
  await click(submitKey)
  await page.locator('dialog[open]').waitFor({state:'hidden'})
}
const identity=async(p,revision,digest,seq)=>{
  const line=p.locator('.desk-root[data-mode=live][data-revision="'+revision+'"][data-seq="'+seq+'"]')
  await line.waitFor()
  assert.equal(await line.getAttribute('data-digest'),digest)
}
async function shot(title,detail,p=page){
  const root=p.locator('.desk-root')
  const product=await root.getAttribute('data-product')
  console.log(product,title)
  if(!keep)return
  const image=String(shots.length+1).padStart(2,'0')+'.png'
  await p.screenshot({path:join(out,image),animations:'disabled'})
  shots.push({product,title,detail,image})
}
try{
  await boot()
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  const tab=async()=>{
    const p=await browser.newPage({viewport:{width:1440,height:980}})
    p.setDefaultTimeout(13000)
    p.on('pageerror',e=>errors.push(e.stack))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    return p
  }
  page=await tab()
  await page.goto(origin+'/?project=default&product=studio')
  await wait(task('schema'))
  await click(act('project'))
  await click('[data-project=import]')
  await fill('projectName',machining?'转向器壳体 · Docker 机加工':'导向销 · 工单全流程')
  await page.locator(field('file')).setInputFiles('examples/factory/'+model+'.scm')
  await page.locator(field('script')).setInputFiles('examples/factory/'+model+'-trial.scm')
  await click(submitKey)
  await page.waitForURL(u=>u.searchParams.get('project')!=='default')
  id=new URL(page.url()).searchParams.get('project')
  assert.ok(id)
  await wait(task('schema'))
  const studioTab=page
  if(!machining){
    await click(task('study'))
    await select('extra','1')
    await click('dialog [data-study]')
    await wait('#factory-check td:has-text("CNC-02")')
    await click('#study-config button')
    await wait('dialog:has-text("工厂配置 · CNC-02")')
    await click('dialog .tool[data-act=close]')
  }
  const baseline=await query('workspace')
  const prior=await query('active')
  const machines=events=>events.filter(x=>x.event[0]==='dispatched').map(x=>x.event[4])
  assert.deepEqual(machines(baseline.events),machining?route:['CNC-01','WASH-01','CNC-02','QA-01'])
  assert.equal(prior.revision,1)
  const runtime=await tab(),site=await tab()
  await runtime.goto(url('runtime'))
  await site.goto(url('operations'))
  await identity(runtime,1,prior.manifest.digest,0)
  await identity(site,1,prior.manifest.digest,0)
  if(machining)await shot('导入壳体加工车间','一件铸坯经数控加工、机器人去毛刺、内窥检测，再交由质检员复核。')
  else await shot('导入导向销试制车间','初始版本 v1 有两台可用车床。预演中粗车用 CNC-01，精车会改用 CNC-02。')
  await click(task('schema'))
  await click(edit('add'))
  await fill('fieldLabel','图纸号')
  await fill('fieldKey','drawing')
  await fill('value1',drawing)
  await shot('添加图纸号','图纸 '+drawing+' 随物料和工艺一起编译、发布。')
  await submit()
  await click(task('behavior'))
  await page.locator('.eng-rules summary').first().click()
  await select('wait0-0',machining?'内窥检测':'精车')
  await fill('max0-0',2)
  await select('policy0-0','hold')
  if(machining)await shot('设置跨工序约束','从缸孔加工合格报工到内窥检测开工，先用 2 秒试验超期拦截。')
  else{
    await select('pin0-0','精车')
    await shot('设置跨工序约束','粗车合格报工后开始计时。要求精车回原机，先用 2 秒试验超期拦截。')
  }
  await submit()
  const failed=await query('workspace')
  assert.equal(failed.status.wip[0].reason,'wait-limit')
  assert.equal(failed.status.serial,0)
  assert.equal((await live()).seq,0)
  await click(task('validation'))
  await wait('#factory-check:has-text("仍有待处理事项")')
  await select('factor','limit')
  await select('criterion','time')
  await fill('value',machining?180:60)
  await click(edit('run'))
  await wait('#trial-result:has-text("实验通过")')
  assert.equal((await query('workspace')).status.serial,0)
  if(machining)await shot('对照试验通过','去毛刺计划节拍 45 秒。将开工期限调至 180 秒后预演通过，预演读数只用于仿真。')
  else await shot('对照试验通过','清洗需要 4 秒，原方案超期。把期限调至 60 秒，预演完成 1 件，超期 0 次。')
  await click(edit('save'))
  await page.locator('dialog[open]').waitFor({state:'hidden'})
  await click(task('releases'))
  await click(act('bump'))
  await page.locator('dialog[open]').waitFor({state:'hidden'})
  const draft=await query('workspace')
  assert.equal(draft.status.serial,1)
  assert.equal(draft.model.version,2)
  assert.deepEqual(machines(draft.events),route)
  assert.equal((await query('active')).manifest.digest,prior.manifest.digest)
  assert.equal((await live()).seq,0)
  await click(task('releases'))
  await click(act('confirm-publish'))
  await fill('author','工艺工程师（演练）')
  await fill('note',machining?'SGH-450-B 机加后 180 秒内开始内窥检测，单件设备回执':'导向销图纸 PIN-042-B，粗车后 60 秒内回原机精车')
  await click(submitKey)
  await wait('.gate-cases tr[data-pass=true]')
  await fill('reviewer','工艺复核员（演练）')
  await shot('发布前回归与复核','用同一套场景重新验收。申请和复核使用两个演练身份，当前线上仍为 R1。')
  await click(submitKey)
  await wait('.release-row:has-text("R2")')
  const active=await query('active')
  const catalog=await query('releases')
  const gate=catalog.releases[0].evidence.qualification
  assert.ok(gate.pass&&gate.results.length===1&&gate.author!==gate.reviewer)
  const digest=active.manifest.digest
  assert.equal(active.revision,2)
  assert.notEqual(digest,prior.manifest.digest)
  assert.equal(digest,draft.status.manifest.digest)
  assert.equal(digest,gate.manifest.digest)
  assert.equal(active.model.attributes[0].entries[0].value,drawing)
  assert.equal(active.ir[0].waitLimits[0].maxMs,machining?180000:60000)
  assert.deepEqual(active.ir[0].dedications,machining?[]:['精车'])
  const snapshot=await live()
  assert.equal(snapshot.operations.jobs.length,0)
  await identity(runtime,2,digest,snapshot.seq)
  await identity(site,2,digest,snapshot.seq)
  await shot('发布 R2','后台一直打开的 Runtime 和 Operations 自动读取新版本，两处清单摘要与验收模型一致。')
  await click('dialog [data-act=desk][data-arg=runtime]')
  await identity(studioTab,2,digest,snapshot.seq)
  await shot('确认引擎加载新工艺','生产 R2 已生效。此时没有现场工单，仿真记录没有进入现场日志。')
  if(machining){
    cell=await connectCell({origin,id,key,out})
    await identity(runtime,2,digest,(await live()).seq)
    console.log('Connected',cell.info.run,cell.info.image)
  }
  await click(task('desk')+'[data-arg=floor]')
  await wait('#ops-role')
  await click('[data-ops-role=planner]')
  const ops=k=>task('ops-task')+'[data-arg="'+k+'"]'
  await click(ops('schedule-job'))
  await fill('job',job)
  await fill('qty',1)
  await shot(machining?'计划员在 O2MES 新建工单':'计划员模拟接收 ERP 作业','工单 '+job+'，工艺为 '+(machining?'壳体-A':'导向销-A')+'。下达数量 1 件。')
  await submit()
  await click('[data-ops-role=leader]')
  await click(ops('release-job'))
  await select('job',job)
  await shot('班组长投放工单','投放触发工艺绑定、物料齐套检查、人员资质检查和第一次派工。')
  await submit()
  await click('[data-ops-role=operator]')
  const first=await live()
  assert.equal(first.operations.jobs.length,1)
  assert.equal(first.operations.jobs[0].id,job)
  assert.equal(first.runs[0].state,'dispatched')
  const taskButton=label=>page.locator(task('dispatch-info')).filter({hasText:label})
  const send=async label=>{await taskButton(label).click();await submit()}
  if(machining){
    plant=await runCell({cell,key,out,live,query,first,job,identity,runtime,digest,shot,taskButton,send,
      wait,click,fill,select,submit,page,field,task})
  }else{
    await identity(runtime,2,digest,first.seq)
    await shot('引擎派工到 CNC-01','派工号 #'+first.runs[0].token+'，设备 CNC-01，岗位 OP-01。引擎等待现场接单。',runtime)
    // Preserve processing times when recording the walkthrough. Ack and
    // operator actions take wall time, independent of the simulated clock.
    const finishCycle=async name=>{
      if(!keep)return
      const current=(await live()).runs.find(r=>r.step===name)
      assert.equal(current.state,'running')
      const planned=active.ir.find(o=>o.op===name).cycle
      await delay(Math.max(0,current.start+planned-Date.now()))
    }
    const evidence=async(stage,index)=>{
      await click(task('record-unit'))
      await fill('unit','PIN-0001')
      await select('stage',stage)
      await fill('proof','E-'+index+'-'+stage)
      if(stage==='end'&&index===1)await shot('登记单件完工','工件 PIN-0001 在此工序先开工、再完工。还需要单独确认机床释放。')
      await submit()
    }
    for(const [i,name] of ['粗车','清洗','精车'].entries()){
      await wait('#desk-view article:has-text("'+name+'")')
      if(i===0)await shot('操作工接单','工位任务标明批次、工单号、设备和应答时限。')
      await send('接单')
      await send('确认开工')
      if(i===1)await shot('清洗工序已开工','粗车已报工。等待期限从粗车合格报工起算，清洗时间也计入。')
      if(i!==1){
        await evidence('begin',i+1)
        await finishCycle(name)
        await evidence('end',i+1)
      }else await finishCycle(name)
      if(i===0){
        await click(task('release-resource'))
        await fill('proof','CNC-01-RELEASE-1')
        await submit()
      }
      if(i===2){
        const running=await live()
        await identity(runtime,2,digest,running.seq)
        await shot('精车返回原机','核对派工号、实际等待和原机确认。第二台车床可用，精车仍回到 CNC-01。',runtime)
      }
      await send('报工')
    }
    await click('[data-ops-role=inspector]')
    await finishCycle('外径终检')
    await send('报工')
    await taskButton('实测与处置').click()
    await fill('value',10003)
    await fill('failed',0)
    await fill('ref','QC-PIN-001')
    await shot('质检员登记外径','演练输入 10,003 μm，允许范围 9,990 至 10,010 μm。检验凭据 QC-PIN-001。')
    await submit()
    assert.equal((await live()).serial,0)
    await taskButton('实测与处置').click()
    await select('result','accept')
    await fill('reason','外径符合图纸 PIN-042-B')
    await shot('检验合格，确认放行','登记读数后尚未入库。质检员明确放行后才生成成品序列号。')
    await submit()
  }
  await wait(task('desk')+':has-text("核对工单履历")')
  await shot('现场确认完工','工单已完成。切到引擎复核工序、物料和序列号。')
  await click(task('desk')+':has-text("核对工单履历")')
  const result=await live()
  const {events,operations,activity}=result
  const j=operations.jobs[0]
  assert.equal(j.phase,'completed')
  assert.deepEqual([j.id,j.version,j.release,j.good,j.deliverable_qty,j.remaining],[job,2,2,1,1,0])
  assert.deepEqual([result.serial,result.scrap,result.reworked,result.wip.length,result.runs.length],[1,0,0,0,0])
  assert.deepEqual([activity.occupied,activity.closed,activity.units],[0,4,machining?3:2])
  assert.deepEqual(machines(events),machines(draft.events))
  if(keep&&!machining)assert.ok(events.find(x=>x.event[0]==='wait-met').event[7]>=4000)
  const byKind=k=>events.filter(row=>row.event[0]===k)
  assert.ok(j.resource_actuals.every(a=>a.version===2&&a.release===2&&a.certificate&&a.outcome==='reported'))
  if(machining)verifyCell(plant,result)
  else{
    for(const [k,n] of Object.entries({accepted:3,started:3,reported:4,'machine-match':1,'wait-met':1,
      'wait-expired':0,'release-confirmed':1,'unit-evidence':4,'quality-decision':1,fulfilled:1,serialized:1}))
      assert.equal(byKind(k).length,n,k)
    assert.deepEqual(j.resource_actuals.map(a=>a.step),['粗车','清洗','精车','外径终检'])
    assert.deepEqual(j.material_actuals.map(m=>[m.action,m.lot,m.qty]),[['consumed','BAR-1217',1],['received','@B1',1]])
    assert.equal(j.measurements[0].value,10003)
    assert.deepEqual(result.trace[0].serials,['SN-000001'])
    assert.equal(result.stock.find(x=>x.lot==='BAR-1217').qty,9)
    assert.equal(result.stock.find(x=>x.sku==='PIN').qty,1)
  }
  for(const p of [runtime,site,page])await identity(p,2,digest,result.seq)
  await wait('.job-history:has-text("SN-000001")')
  if(machining)await runtime.locator('.job-history').evaluate(el=>el.scrollIntoView({block:'center'}))
  await shot('工单履历与入库','最终事件 #'+result.seq+'。消耗 1 件 '+(machining?'CAST':'BAR')+'-1217，入库 1 件，序列号 SN-000001。',runtime)
  assert.deepEqual(errors,[])
  const archive=await query('releases/2')
  assert.deepEqual(archive.events,events)
  // Discard the three clients polling the old ephemeral port. A fresh
  // browser must recover the complete history from the restarted service.
  await Promise.all([runtime.close(),site.close(),page.close()])
  await cell?.close()
  cell=undefined
  await stop()
  await boot()
  page=await tab()
  const restored=await live()
  assert.deepEqual(restored.events,events)
  assert.deepEqual(restored.device_cycles,result.device_cycles)
  assert.deepEqual(restored.operations.jobs,operations.jobs)
  assert.equal((await query('active')).manifest.digest,digest)
  await page.goto(url('runtime')+'&job='+job)
  await identity(page,2,digest,result.seq)
  await wait('.job-history:has-text("SN-000001")')
  if(machining&&!keep){
    const session=await mkdtemp(join(out,'session-'))
    cell=await connectCell({origin,id,key,out:session})
    await verifyAdditionalOrders(cell,query,live)
  }
  assert.deepEqual(errors,[])
  if(keep){
    await writeFile(join(out,'evidence.json'),JSON.stringify({id,job,shots,plant,prior:prior.manifest,baseline:machines(baseline.events),
      failed:failed.status.wip,trial:draft.status.manifest,qualification:gate,revision:active.revision,
      model:active.source,manifest:active.manifest,result,replayed:true},null,2))
    await writeFile(join(out,'published.scm'),draft.source)
    await writeWalkthrough(out)
    console.log('Site and evidence',out,id)
  }
  console.log(job,digest,'R2',result.seq,'events, confirmed wait',byKind('wait-met')[0].event[7],'ms. Archive and restarted journal matched.')
}catch(e){
  if(page){
    console.error((await page.locator('body').innerText().catch(()=>'')).slice(-1050),errors)
    if(!page.isClosed())await page.screenshot({path:'test-results/order-failure.png'}).catch(()=>{})
  }
  throw e
}finally{
  await cell?.close()
  await browser?.close()
  await stop()
  if(!keep)await rm(out,{recursive:true,force:true})
}
