// One versioned standard, two independent workplaces. No real site data.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'

const dir=await mkdtemp(join(tmpdir(),'o2mes-standards-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser,page
try{
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  const origin='http://127.0.0.1:'+JSON.parse(ready).port
  const api=async(path,data)=>{
    const r=await fetch(origin+'/api/projects'+path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
    const x=await r.json();assert.ok(x.ok,x.error);return x
  }
  async function plant(id){
    const source=await readFile('examples/business/'+id+'.scm','utf8')
    const scenario=await readFile('examples/business/'+id+'-trial.scm','utf8')
    return (await api('',{name:id,source,cases:[{id:'T',title:'试制',scenario}],selected:'T'})).id
  }
  const a=await plant('suzhou'),b=await plant('shenzhen')
  const before=await api('/'+b+'/standards')
  const station=await api('/'+a+'/standards')
  assert.equal(station.bindings[0].digest,before.bindings[0].digest)
  const active=await api('/'+a+'/active')
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server']})
  page=await browser.newPage({viewport:{width:1440,height:960}})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.stack);console.error(e.stack)})
  page.setDefaultTimeout(16000)
  const el=s=>page.locator(s),click=s=>el(s).first().click()
  const designView=async name=>{
    if(process.env.DESIGN_OUT){
      await page.setViewportSize({width:1440,height:2350})
      await el('.modal-body').evaluate(n=>n.scrollTop=0)
      await el('dialog[open]').screenshot({path:join(process.env.DESIGN_OUT,name+'.png')})
    }
    await page.setViewportSize({width:390,height:830})
    const sizes=await el('.modal-body').evaluate(n=>[n.clientWidth,n.scrollWidth])
    assert.ok(sizes[1]<=sizes[0]+1,`${name} overflow: ${sizes}`)
    await page.setViewportSize({width:1440,height:960})
  }
  const desk=async id=>{
    await page.goto(origin+'/?project='+id+'&product=studio')
    await click('[data-task="standard-work"]')
    await el('#std-work #std-step').waitFor()
  }
  await desk(a)
  await click('#std-network summary')
  await el('#std-peer').selectOption(b)
  await el('#std-comparison:has-text("与目录同版"):has-text("数控成形")').waitFor()
  await el('#std-version').selectOption('/active')
  await el('#std-comparison:has-text("发布 R1"):has-text("CNC-88"):has-text("料架批号")').waitFor()
  await click('[data-sw-edge="0"]')
  await el('[data-local="label"]').fill('仅多箱时执行')
  await click('#std-check')
  await el('#std-result:has-text("未覆盖已改动作：核对来源批")').waitFor()
  assert.equal(await el('#modal-form button[type="submit"]').isDisabled(),true)
  await el('[data-local="label"]').fill('逐批核对')
  await click('[data-sw-edge="1"]')
  await el('[data-local="label"]').fill('钢坯上机确认')
  await el('[data-local="0"]').fill('扫描钢坯箱号')
  assert.match(await el('#std-preview').innerText(),/扫描钢坯箱号/)
  await click('#std-check')
  await el('#std-result:has-text("SU-LOAD")').waitFor()
  const save=el('#modal-form button[type="submit"]')
  assert.equal(await save.isEnabled(),true)
  await el('[data-local="instruction"]').fill('核对钢坯与派工。')
  assert.equal(await save.isEnabled(),false)
  await click('#std-check')
  await save.click()
  await el('dialog[open]').waitFor({state:'hidden'})
  const draft=await api('/'+a+'/workspace')
  assert.equal(draft.project.generation,1)
  const panel=draft.model.recipes[0].steps[0].stationStandards[0].panels[0]
  assert.equal(panel.label,'钢坯上机确认')
  assert.equal(panel.captions[0].label,'扫描钢坯箱号')
  assert.equal(panel.guard,'首件批不超过四件')
  assert.equal((await api('/'+a+'/active')).source,active.source)
  assert.deepEqual(await api('/'+b+'/standards'),before)
  assert.equal((await api('/'+a+'/live',{query:'status'})).seq,0)
  await desk(a)
  await click('#std-upgrade')
  assert.match(await el('#std-panel').innerText(),/钢坯上机确认/)
  for(const [i,v] of ['@B1','4','COUNT-SU'].entries())await el('[data-rollout="0"]').nth(i).fill(v)
  await click('#std-migrate');await click('#std-check')
  await el('#std-result:has-text("升级试制完成"):has-text("COUNT-SU")').waitFor()
  await designView('standard-upgrade')
  await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const newer=await api('/'+a+'/workspace')
  assert.equal(newer.model.version,2);assert.equal(newer.project.generation,2)
  const pin=newer.model.recipes[0].steps[0].stationStandards[0]
  assert.equal(pin.id,'material/scan-start-v2');assert.deepEqual(pin.panels,[panel])
  assert.equal((await api('/'+a+'/active')).source,active.source)
  assert.deepEqual(await api('/'+b+'/standards'),before)
  await desk(b)
  await click('#std-check')
  await el('#std-result:has-text("SZ-1"):has-text("SZ-2")').waitFor()
  await el('#std-step').selectOption('1')
  await click('#std-check')
  await el('#std-result:has-text("FLOW-1"):has-text("FLOW-2")').waitFor()
  await el('#std-step').selectOption('2')
  await click('#std-check')
  await el('#std-result:has-text("保持抽检")').waitFor()
  await el('#std-package').selectOption({label:'齐套投料台 · material/scan-start-v1'})
  await click('#std-check')
  await el('#std-result:has-text("校验未通过")').waitFor()
  assert.equal(await save.isDisabled(),true)
  // A blank station: select a package, make a new local predicate and
  // construct the test transaction from the generated input controls.
  const fresh=structuredClone(draft.model)
  fresh.recipes[0].steps[0].applicationBindings=[]
  fresh.recipes[0].steps[0].stationStandards=[]
  fresh.actions=[];fresh.rules=fresh.rules.filter(r=>r.id==='抽样发现不合格');fresh.applications=[]
  const {source}=await api('/'+a+'/compile',{model:fresh})
  const noLoad='(scenario (at 0 "gauge" (samples "内径" 10000 "um")) (at 1 "erp" (order "NEW" "RING" 4 10 86400000)))'
  const c=(await api('',{name:'新线',source,cases:[{id:'T',title:'试制',scenario:noLoad}],selected:'T'})).id
  await desk(c)
  await el('#std-step').selectOption('0')
  await click('[data-sw-edge="1"]')
  await click('#std-rule summary')
  await el('#std-rule-name').fill('本站车床')
  await el('#std-fact').selectOption('machine')
  await el('#std-value').fill('LATHE-01')
  await click('#std-set-rule')
  await click('#std-check')
  await el('#std-result:has-text("未覆盖")').waitFor()
  assert.equal(await save.isDisabled(),true)
  for(const [i,value] of ['SU-A','4','NEW-SCAN'].entries())await el('#std-preview input').nth(i).fill(value)
  await click('#std-script summary')
  await el('#std-time').fill('2');await el('#std-job').fill('NEW');await el('#std-actor').fill('OP-SU')
  await click('#std-add');await click('#std-check')
  await el('#std-result:has-text("NEW-SCAN")').waitFor()
  await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const created=await api('/'+c+'/workspace')
  assert.deepEqual(created.model.rules.find(r=>r.id==='本站车床').tests,[{fact:'machine',compare:'=',value:'LATHE-01'}])
  assert.deepEqual(created.status.operations.jobs[0].resource_actuals[0].actions[0].guards,['本站车床'])
  const binding=(await api('/'+c+'/standards')).bindings[0]
  assert.equal(binding.digest,before.bindings[0].digest)
  assert.deepEqual(binding.panels[1].conditions[0].tests,created.model.rules.find(r=>r.id==='本站车床').tests)
  assert.equal((await api('/'+c+'/standards/active')).bindings.length,1)
  // Compose a local, atomic transaction at another blank station. The
  // standard designer and this editor never overwrite each other's bindings.
  const d=(await api('',{name:'动作组合',source,cases:[{id:'T',title:'试制',scenario:noLoad}],selected:'T'})).id
  await page.goto(origin+'/?project='+d+'&product=studio')
  await click('[data-task="compose-action"]')
  await el('#ca-id').fill('点数投料');await el('#ca-event').fill('机台收料已确认')
  await el('#ca-label').fill('点数并上机');await el('#ca-instruction').fill('先扫随工单，再扫钢坯箱。')
  await el('#ca-guard').selectOption('new');await el('#ca-rule').fill('车削小批')
  await el('#ca-rows input').fill('4');await click('#ca-more')
  await el('#ca-rows select[aria-label="制造事实"]').last().selectOption('machine')
  await el('#ca-rows input').last().fill('LATHE-01')
  for(const verb of ['check-wip','scan-material','begin-work']){
    await el('#ca-command').selectOption(verb);await click('#ca-add')
  }
  await click('#ca-pop');await el('#ca-command').selectOption('begin-work');await click('#ca-add')
  await el('[data-caption="0"]').fill('随工单号')
  for(const [i,v] of ['@B1','4','IN','SU-A','3','BIN'].entries())await el(`[data-sample="${i}"]`).fill(v)
  await el('#ca-job').fill('NEW');await el('#ca-actor').fill('OP-SU');await el('#ca-time').fill('2')
  await click('#ca-try');await el('#std-result:has-text("校验未通过")').waitFor()
  assert.equal(await save.isDisabled(),true)
  await el('[data-sample="4"]').fill('4');await click('#ca-try')
  await el('#std-result:has-text("试制完成"):has-text("机台收料已确认")').waitFor()
  await designView('compose-action')
  await el('#ca-instruction').fill('先扫随工单，再核对钢坯箱数量。');assert.equal(await save.isDisabled(),true)
  await click('#ca-try');await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const local=await api('/'+d+'/workspace'),actual=local.status.operations.jobs[0].resource_actuals[0]
  assert.equal(local.model.actions[0].inputs[0].label,'随工单号')
  assert.deepEqual(local.model.actions[0].transactions[0].effects.map(e=>e.command),['check-wip','scan-material','begin-work'])
  assert.deepEqual(actual.actions[0].guards,['车削小批']);assert.equal(actual.wip_checks[0].reference,'IN')
  assert.equal(local.model.rules.at(-1).tests.length,2);assert.equal((await api('/'+d+'/live',{query:'status'})).seq,0)
  await click('[data-task="compose-action"]')
  assert.equal(await el('#ca-app').isEditable(),false)
  assert.equal(await el('#ca-role').isDisabled(),true)
  await el('#ca-id').fill('结束车削');await el('#ca-event').fill('已下机')
  await el('#ca-label').fill('确认下机');await el('#ca-instruction').fill('核实工件已下机。')
  await el('#ca-command').selectOption('finish-work');await click('#ca-add')
  await el('#ca-job').fill('NEW');await el('#ca-actor').fill('OP-SU');await el('#ca-time').fill('402')
  await click('#ca-try');await el('#std-result:has-text("试制完成"):has-text("已下机")').waitFor()
  await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const extended=await api('/'+d+'/workspace')
  assert.deepEqual(extended.model.applications[0].transitions.map(t=>t.action),['点数投料','结束车削'])
  assert.deepEqual(extended.status.operations.jobs[0].resource_actuals[0].actions.map(t=>t.event),['机台收料已确认','已下机'])
  // Design two guarded paths from accepted, plus completion, in a single
  // candidate. The first scan must not consume; the last starts the cut.
  const split=structuredClone(fresh)
  split.stocks=[{id:'S1',part:'BLANK',qty:1},{id:'S2',part:'BLANK',qty:3}]
  const splitSource=(await api('/'+a+'/compile',{model:split})).source
  const multi=(await api('',{name:'多动作分支',source:splitSource,cases:[{id:'T',title:'试制',scenario:noLoad}],selected:'T'})).id
  await page.goto(origin+'/?project='+multi+'&product=studio');await click('[data-task="compose-action"]')
  const branch=async(id,event,steps,when,guard,compare,samples)=>{
    await el('#ca-id').fill(id);await el('#ca-event').fill(event);await el('#ca-label').fill(id)
    await el('#ca-instruction').fill('核对派工 · '+id)
    if(guard){
      await el('#ca-guard').selectOption('new');await el('#ca-rule').fill(guard)
      await el('#ca-rows select').first().selectOption('pendingScans');await el('#ca-rows select').last().selectOption(compare)
      await el('#ca-rows input').fill('1')
    }
    for(const verb of steps){await el('#ca-command').selectOption(verb);await click('#ca-add')}
    for(const [i,v] of samples.entries())await el(`[data-sample="${i}"]`).fill(v)
    await el('#ca-job').fill('NEW');await el('#ca-actor').fill('OP-SU');await el('#ca-time').fill(when)
  }
  await branch('核对前箱','已核对前箱',['scan-material'],'2','尚有多箱','>',['S1','1','FIRST'])
  await click('#ca-next');await branch('末箱开工','齐套已开工',['scan-material','begin-work'],'3','只剩末箱','=',['S2','3','LAST'])
  await click('#ca-next');await branch('下机','工件已下机',['finish-work'],'403',null,null,[])
  await click('#ca-next');await branch('漏测动作','不应出现',['scan-material'],'5',null,null,[])
  await el('#ca-insert').uncheck();await click('#ca-try')
  await el('#std-result:has-text("试制必须执行新动作")').waitFor();assert.ok(await save.isDisabled())
  assert.equal((await api('/'+multi+'/workspace')).project.generation,0)
  await click('#ca-remove');await click('#ca-routes [data-sw-edge="0"]')
  assert.equal(await el('#ca-rows select').last().inputValue(),'>');assert.equal(await el('[data-sample="0"]').inputValue(),'S1')
  await click('#ca-routes [data-sw-edge="1"]');await click('#ca-try')
  await el('#std-result:has-text("已核对前箱"):has-text("齐套已开工"):has-text("工件已下机")').waitFor()
  await designView('application-branches');await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const complete=await api('/'+multi+'/workspace'),work=complete.status.operations.jobs[0]
  assert.equal(complete.project.generation,1);assert.equal(complete.model.applications[0].transitions.length,3)
  assert.deepEqual(work.resource_actuals[0].actions.map(x=>x.guards),[['尚有多箱'],['只剩末箱'],[]])
  assert.deepEqual(work.material_actuals.filter(m=>m.action==='consumed').map(m=>[m.confirmation.time_ms,m.time_ms]),[[2,3],[3,3]])
  assert.equal((await api('/'+multi+'/live',{query:'status'})).seq,0)
  // Exercise the saved definition in an isolated execution project. The
  // server recomputes choices on the same token after each source scan.
  const cell=(await api('',{name:'多分支执行核验',source:complete.source,cases:[{id:'T',title:'试制',scenario:complete.scenario}],selected:'T'})).id
  const cellLive=body=>api('/'+cell+'/live',{revision:1,...body})
  const cellSend=(id,...command)=>cellLive({id,command})
  const cellStatus=()=>cellLive({query:'status'})
  await cellSend('order','order','BRANCH','RING',4,10,4102444800000)
  const k=(await cellStatus()).runs[0].token
  await cellSend('ack','ack',k)
  const choices=async()=> (await cellStatus()).runs[0].application.actions.map(x=>x.id)
  assert.deepEqual(await choices(),['核对前箱'])
  await cellSend('first','invoke-operation',k,'核对前箱','OP-SU','S1',1,'FIRST')
  assert.deepEqual(await choices(),['末箱开工'])
  const stale=(await cellStatus()).seq
  await assert.rejects(cellSend('old','invoke-operation',k,'核对前箱','OP-SU','S2',3,'LAST'),/未满足业务规则/)
  assert.equal((await cellStatus()).seq,stale)
  await cellSend('last','invoke-operation',k,'末箱开工','OP-SU','S2',3,'LAST')
  assert.deepEqual(await choices(),['下机'])
  await cellSend('end','invoke-operation',k,'下机','OP-SU')
  const gauge=(await cellStatus()).runs[0].token
  await cellSend('finish','finish-work',gauge)
  for(const n of [1,2])await cellSend('r'+n,'reading',gauge,'内径',1,10001,'um','G-01','QA-SU',0,'R'+n,'-',n)
  await cellSend('accept','quality',gauge,'QA-SU','accept','合格','R2')
  const production=(await cellLive({query:'job-response',job:'BRANCH'})).job
  assert.equal(production.good,4)
  assert.deepEqual(production.resource_actuals[0].actions.map(x=>x.operation),['核对前箱','末箱开工','下机'])
  const wx=await plant('kitting')
  await desk(wx)
  await el('#std-package').selectOption({label:'工序配送与退换批 · material/line-kit-v1'})
  await el('#std-exchange').selectOption('forbidden');await click('#std-check');await el('#std-result:has-text("禁止换批")').waitFor()
  await el('#std-exchange').selectOption('same-sku');await click('#std-check')
  await el('#std-result:has-text("试制完成"):has-text("BIN-C"):has-text("D5")').waitFor()
  await designView('kit-standard')
  page.once('dialog',d=>d.accept());await el('#std-step').selectOption('1')
  await click('#std-check');await el('#std-result:has-text("首件放行"):has-text("整改 FIX")').waitFor()
  await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  assert.equal((await api('/'+wx+'/standards/active')).revision,1)
  // Drive the generated Operations forms with a real dispatch. A standard
  // start must not hide the prerequisite UID screen. Receiving is a
  // separate request with an independent barcode and piece count.
  const nb=await plant('transfer')
  const live=body=>api('/'+nb+'/live',{revision:1,...body})
  const status=()=>live({query:'status'})
  let seq=0
  const issue=(...command)=>live({id:'nb-'+(++seq),command})
  const act=async(verb,...args)=>issue(verb,(await status()).runs[0].token,...args)
  const ops=role=>page.goto(origin+'/?project='+nb+'&product=operations&area=production&role='+role)
  const formAction=async(selector,values)=>{
    await click('#desk-view '+selector)
    for(const [name,value] of Object.entries(values)){
      const input=el(`#modal-form [name="${name}"]`)
      if(await input.evaluate(x=>x.localName==='select'))await input.selectOption(value)
      else await input.fill(value)
    }
    await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  }
  await issue('order','B-NB','SPOOL',1,10,4102444800000);await act('ack')
  await ops('operator')
  await formAction('[data-task="dispatch-info"]:has-text("登记单件")',{uid:'B-27',ref:'TAG'})
  await formAction('[data-arg^="business:"]',{v0:'BAR-70',v1:'1',v2:'RAW',v3:'B-27',v4:'1',v5:'IN'})
  await act('finish-work');await act('ack');await act('invoke-operation','异常转复核','OP','毛刺','DIV')
  const flow=(await status()).execution.workflows[0]
  await issue('workflow-step',flow.id,1,'OP','修整','FIX')
  await ops('inspector')
  await formAction('[data-arg^="workflow:"]',{result:'hold',ref:'WAIT'})
  await el('#desk-view :text("暂缓 WAIT")').first().waitFor()
  await formAction('[data-arg^="workflow:"]',{result:'release',ref:'OK'})
  await act('ack');await act('invoke-operation','确认在制开工','OP','B-27',1,'POLISH');await act('finish-work')
  await act('ack');await act('begin-work');await act('invoke-operation','出站点交','OP','B-27',1,'OUT')
  await ops('planner')
  await formAction('[data-arg^="move-next:"]',{code:'B-27',qty:'1',ref:'RECEIVE'})
  const next=await status();assert.equal(next.runs[0].step,'终检')
  await act('finish-work');await act('reading','外径',1,8001,'um','G1','QA',0,'R','-')
  await act('quality','QA','accept','合格','R')
  const {job}=await live({query:'job-response',job:'B-NB'})
  assert.equal(job.good,1)
  assert.deepEqual(job.resource_actuals[3].wip_checks.map(x=>x.phase),['output','pending','received'])
  const wxLive=body=>api('/'+wx+'/live',{revision:1,...body})
  const wxSend=(...command)=>wxLive({id:'wx-'+(++seq),command})
  await wxSend('order','WX-B','BUSH',1,10,4102444800000)
  await page.goto(origin+'/?project='+wx+'&product=operations&area=inventory&role=warehouse')
  await formAction('[data-command="prepare-kit"]',{actor:'E4',ref:'PICK'})
  await formAction('[data-command="exchange-input"]',{actor:'E4',ref:'EX',source:'BIN-A',qty:'1',replacement:'BIN-C',reason:'换箱'})
  await formAction('[data-command="deliver-input"]',{actor:'E4',ref:'SEND',source:'BIN-C',qty:'1',point:'精车线'})
  const cut=(await wxLive({query:'status'})).runs[0].token
  await wxSend('ack',cut);await wxSend('invoke-operation',cut,'齐套投料开工','OP','BIN-C',1,'S','@B1',1,'N')
  await wxSend('finish-work',cut)
  const reject=(await wxLive({query:'status'})).runs[0].token
  await wxSend('finish-work',reject);await wxSend('reading',reject,'内径',1,10023,'um','G1','QA',1,'R','-',1)
  await wxSend('quality',reject,'QA','reject','超差','R')
  await page.goto(origin+'/?project='+wx+'&product=operations&area=production&role=planner')
  await formAction('[data-command="correct-first"]',{reason:'修整端面',ref:'FIX'})
  const retried=(await wxLive({query:'status'})).runs[0].token
  assert.notEqual(retried,reject)
  const wxJob=(await wxLive({query:'job-response',job:'WX-B'})).job
  assert.equal(wxJob.material_actuals[0].delivery.reference,'SEND');assert.equal(wxJob.resource_actuals[1].correction.reference,'FIX')
  const cz=await plant('review')
  await page.goto(origin+'/?project='+cz+'&product=studio')
  await click('[data-task="case-board"]')
  await el('#qb-graph [data-sw-edge="review"]').waitFor()
  assert.equal(await el('#qb-graph button').count(),6)
  assert.match(await el('#qb-path').innerText(),/驳回.*提出处置/)
  await el('#qb-limit').fill('29');await click('#qb-try')
  await el('#std-result:has-text("实测或处置不允许")').waitFor()
  assert.ok(await save.isDisabled())
  await el('#qb-limit').fill('30');await el('#qb-title').fill('色差独立复核')
  await el('#qb-lead').selectOption('history')
  assert.equal(await el('#qb-preview [data-case-block]').first().getAttribute('data-case-block'),'history')
  await click('#qb-try');await el('#std-result:has-text("试制完成"):has-text("让步接收")').waitFor()
  await el('#qb-lead').selectOption('measurements');assert.ok(await save.isDisabled())
  await click('#qb-graph [data-sw-edge="rework"]');await click('#qb-graph [data-sw-edge="review"]')
  assert.equal(await el('#qb-title').inputValue(),'色差独立复核')
  await click('#qb-try');await el('#std-result:has-text("6 个节点 / 15 次办理")').waitFor()
  assert.equal((await api('/'+cz+'/workspace')).project.generation,0)
  assert.match(await el('#qb-preview').innerText(),/待审：返工/)
  assert.doesNotMatch(await el('#qb-preview').innerText(),/FIX|10001|DONE/)
  await el('#qb-sample').selectOption('2')
  assert.match(await el('#qb-preview').innerText(),/待审：让步接收/)
  assert.match(await el('#qb-preview').innerText(),/授权 CUST-42/)
  assert.equal(await el('#qb-graph svg path[marker-end]').count(),9)
  await designView('case-designer');await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const saved=await api('/'+cz+'/standards')
  assert.equal(saved.caseStandard.allowance,30)
  assert.equal(saved.caseStandard.panels.find(p=>p.stage==='review').title,'色差独立复核')
  assert.equal((await api('/'+cz+'/standards/active')).caseStandard.allowance,50)
  const czLive=body=>api('/'+cz+'/live',{revision:1,...body})
  const czSend=(...command)=>czLive({id:'cz-'+(++seq),command})
  const czStatus=()=>czLive({query:'status'})
  assert.equal((await czStatus()).seq,0)
  await czSend('order','CZ','BUSH',1,10,4102444800000)
  const ct=(await czStatus()).runs[0].token
  await czSend('ack',ct);await czSend('invoke-operation',ct,'齐套投料开工','OP','BOX-A',1,'BOX');await czSend('finish-work',ct)
  const qt=(await czStatus()).runs[0].token
  await czSend('finish-work',qt);await czSend('reading',qt,'内径',1,10001,'um','G','QA',0,'T','-',1)
  await czSend('quality',qt,'QA','accept','合格','T');await czSend('isolate','NC','SN-000001','色差抽查')
  const caseOps=role=>page.goto(origin+'/?project='+cz+'&product=operations&area='+(role==='inspector'?'quality':'production')+'&role='+role)
  const stage=title=>`[data-arg^="case-step:"]:has-text("${title}")`
  await caseOps('inspector')
  await formAction(stage('调查原因'),{reason:'复核色差',ref:'ROOT'})
  await formAction(stage('双特性复检'),{value0:'10000',value1:'1030',ref:'M'})
  await formAction(stage('提出处置'),{decision:'concede',reason:'仅色差偏高',ref:'P'})
  await caseOps('planner');await click('#desk-view '+stage('独立审理'))
  assert.match(await el('.case-context').innerText(),/1030 mDE.*超差/)
  await el('[name=decision]').selectOption('approve');await el('[name=reason]').fill('客户接受');await el('[name=ref]').fill('APP')
  assert.equal(await el('[name=permit]').evaluate(x=>x.required&&!x.value),true)
  await el('[name=permit]').fill('PERMIT');await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  assert.equal((await czStatus()).execution.units[0].held,true)
  await formAction(stage('独立结案'),{reason:'逐件核验完成',ref:'DONE'})
  const cj=(await czLive({query:'job-response',job:'CZ'})).job
  assert.equal(cj.deliverable_qty,1);assert.equal(cj.quality_cases[0].case_log[3].permit,'PERMIT')
  console.log('Quality application: six pages, independent approval, actual failed reading and separate closure passed')
  assert.deepEqual(errors,[])
  console.log('Studio and Operations: three transitions, uncovered branch refused, delivery and first-article protocols passed')
  console.log('Studio: standard overlays, independent upgrade trial, action composition, mobile layout and release isolation passed')
  console.log('Operations: UID before v2 start, independent hold/release, rescan and count before inspection passed')
}catch(e){
  if(page)console.error((await page.locator('dialog').innerText({timeout:1000}).catch(()=>'' )).slice(-800))
  throw e
}finally{
  await browser?.close();lines.close();proc.kill()
  if(proc.exitCode===null&&proc.signalCode===null)await once(proc,'exit')
  await rm(dir,{recursive:true,force:true})
}
