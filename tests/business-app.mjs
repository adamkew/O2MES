// Build a second domain application without editing source, then use its
// generated forms in a separate live project, not in the design sandbox.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'

const dir=await mkdtemp(join(tmpdir(),'o2mes-app-'))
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
  const create=async(name,source,scenario)=>(await api('',{name,source,cases:[{id:'T',title:'试制',scenario}],selected:'T'})).id
  const plant=async id=>create(id,await readFile(`examples/business/${id}.scm`,'utf8'),await readFile(`examples/business/${id}-trial.scm`,'utf8'))
  const cz=await plant('dossier'),su=await plant('suzhou')
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server']})
  page=await browser.newPage({viewport:{width:1440,height:960}})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.stack);console.error(e.stack)})
  page.setDefaultTimeout(7000)
  const el=s=>page.locator(s),click=s=>el(s).first().click(),btn=a=>click(`button[data-ba="${a}"]`)
  const prop=(k,i=0)=>el(`[data-prop="${k}"]`).nth(i)
  const fill=(name,text)=>el(`#modal-form [name="${name}"]`).fill(text)
  const save=el('#modal-form [type=submit]')
  async function design(id){
    await page.goto(origin+'/?project='+id+'&product=studio');await click('[data-task="business-designer"]');await el('#ba-open').waitFor()
  }
  await design(cz);await btn('tab:1');await btn('edge:0')
  assert.equal(await el('.ba-graph button').count(),5);assert.equal(await el('.ba-check input:checked').count(),2)
  await btn('try');await el('#ba-samples .ba-log').waitFor()
  assert.match(await el('#ba-samples').innerText(),/CAL-21/);assert.match(await el('#ba-samples').innerText(),/打标台/)
  await click('[data-point="1"]');assert.match(await el('#ba-point').innerText(),/D1/);assert.doesNotMatch(await el('#ba-point').innerText(),/D3|D5|CAL-21|DONE|已归档/)
  await click('[data-point="4"]');assert.match(await el('#ba-point').innerText(),/DONE/)
  await btn('tab:1');assert.equal(await el('.ba-graph svg g').count(),5);await click('.ba-graph button[data-ba="edge:4"]');assert.equal(await el('.ba-check input:checked').count(),1)
  if(process.env.DESIGN_OUT){
    await page.setViewportSize({width:1440,height:1950});await el('.modal-body').evaluate(n=>n.scrollTop=0)
    await el('dialog[open]').screenshot({path:join(process.env.DESIGN_OUT,'business-designer.png')})
  }
  await page.setViewportSize({width:390,height:830})
  for(const i of [0,1,2,3,4,5]){
    await btn('tab:'+i)
    const [w,s]=await el('.modal-body').evaluate(n=>[n.clientWidth,n.scrollWidth]);assert.ok(s<=w+1,`tab ${i} ${w}/${s}`)
  }
  await page.setViewportSize({width:1440,height:960})
  await btn('tab:3');await btn('page:1');await btn('move:1:-1');assert.equal(await save.isDisabled(),true)
  await btn('try');await el('#ba-samples .ba-log').waitFor();assert.equal(await el('#ba-version').textContent(),'v2')
  assert.equal(await el('#ba-samples [data-app-block]').first().getAttribute('data-app-block'),'job')
  assert.equal((await api('/'+cz+'/workspace')).project.generation,0)
  await design(su)
  await prop('id').fill('TOOL');await prop('title').fill('刀具使用交接');await prop('label').fill('刀具交接单')
  await prop('label',1).fill('工具柜');await btn('add:fields');await prop('label',2).fill('刀具编号')
  await prop('scope',1).selectOption('line');await btn('add:fields');await prop('scope',2).selectOption('line')
  await prop('type',2).selectOption('positive');await prop('label',3).fill('实点把数')
  await btn('tab:2');await btn('add:tasks');await prop('mode',1).selectOption('independent')
  await prop('skill',1).selectOption('班长');await prop('role',1).selectOption('planner');await prop('actor',1).selectOption('L-SU')
  await btn('tab:1');await btn('add:states');await prop('id',4).fill('待签收');await prop('kind',2).selectOption('approved')
  await prop('to').selectOption('待签收');await prop('label').fill('交出刀具');await click('[data-link="1"]')
  await btn('add:edges');await prop('to').selectOption('已办结');await prop('label').fill('独立签收')
  await btn('add:tests');await prop('fact').selectOption('sum');await prop('field').selectOption('字段2');await prop('value').fill('3')
  await btn('tab:2');await btn('entry:1');await prop('id',3).fill('received');await prop('label').fill('实收把数');await prop('type').selectOption('positive')
  await btn('tab:5');await btn('add:calculations');await prop('id',1).fill('delta');await prop('label').fill('刀具差额')
  await prop('operator').selectOption('-');await prop('fact').selectOption('sum');await prop('fact',1).selectOption('entry')
  assert.equal(await prop('field').inputValue(),'字段2');assert.equal(await prop('field',1).inputValue(),'received')
  // A temporary duplicate while editing the tool code must not move the
  // quantity guard or its calculation to that code.
  await btn('tab:0');const toolCode=prop('id',3)
  assert.equal(await toolCode.inputValue(),'字段1')
  await toolCode.fill('字段2');assert.ok(await el('#ba-try').isDisabled());await toolCode.fill('tool')
  await btn('tab:5');assert.equal(await prop('field').inputValue(),'字段2')
  await btn('tab:1');await btn('edge:1');assert.equal(await prop('field').inputValue(),'字段2')
  await btn('add:tests');await prop('fact',1).selectOption('result')
  await prop('compare',1).selectOption('=');await prop('value',1).fill('0')
  await btn('tab:3');await prop('layout').selectOption('stack');await prop('title',1).fill('核对刀具清单')
  await el('#ba-preview').selectOption('待签收');assert.equal(await el('.ba-page [name=answer0]').count(),1)
  assert.equal(await el('.ba-page [name=document]').count(),0);assert.match(await el('.ba-page').innerText(),/实收把数/)
  await el('#ba-preview').selectOption('已办结');assert.equal(await el('.ba-page [name=answer0]').count(),0)
  await btn('tab:4');await btn('try');await el('#ba-result:has-text("漏测")').waitFor();assert.equal(await save.isDisabled(),true)
  page.once('dialog',d=>d.accept());await btn('clear')
  const manufacturingStep=async(label,values)=>{
    await el('[data-sequence]').selectOption('add');await el('[data-new-step]').selectOption({label})
    const args=el('[data-step-editor] input:not([readonly])');assert.equal(await args.count(),values.length)
    for(const [i,v] of values.entries())await args.nth(i).fill(String(v))
    assert.ok(await el('#ba-try').isDisabled());await click('[data-step-apply]')
  }
  await manufacturingStep('检验试制读数',[0,'内径',10000,'um'])
  await manufacturingStep('投放工单',[1,'SU-01','RING',4,10,86400000])
  await manufacturingStep('车削-A / 车削 / 齐套投料开工 v1',[2,'SU-01','OP-SU','SU-A',4,'SU-LOAD'])
  await el('#ba-time').fill('500');await el('#ba-ref').fill('OUT');await el('#ba-note').fill('交接三把')
  await fill('document','TOOL-01');await fill('job','SU-01');await fill('h0','B3');await fill('l0_0','CUT-1');await fill('l0_1','2')
  await click('[data-app-add]');await fill('l1_0','CUT-2');await fill('l1_1','1');await btn('append');await btn('restart')
  await el('#ba-edge').selectOption('1');await el('#ba-note').fill('实收三把');await el('#ba-ref').fill('IN');await fill('answer0','4');await btn('append')
  await btn('try');await el('#ba-result:has-text("单据条件")').waitFor();assert.equal(await save.isDisabled(),true)
  await el('[data-step-editor] label:has-text("实收把数") input').fill('3');await click('[data-step-apply]')
  await btn('try');await el('#ba-samples .ba-log').waitFor();assert.match(await el('#ba-result').innerText(),/覆盖 2/)
  assert.match(await el('#ba-point').innerText(),/刀具差额\s*0/)
  assert.equal((await api('/'+su+'/workspace')).project.generation,0);await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const candidate=await api('/'+su+'/workspace');assert.equal(candidate.project.generation,1);assert.equal(candidate.appCoverage[0].pass,true)
  assert.equal((await api('/'+su+'/active')).model.businessApps.length,0)
  const cell=await create('工具交接执行',candidate.source,candidate.scenario)
  const live=body=>api('/'+cell+'/live',{revision:1,...body}),send=(id,...command)=>live({id,command})
  const status=()=>live({query:'status'}),ops=role=>page.goto(origin+'/?project='+cell+'&product=operations&area=production&role='+role)
  await send('o','order','LIVE','RING',4,10,4102444800000);const k=(await status()).runs[0].token
  await send('a','ack',k);await send('start','invoke-operation',k,'齐套投料开工','OP-SU','SU-A',4,'SCAN');await send('f','finish-work',k)
  await ops('operator');await click('#desk-view [data-arg^="start/"]')
  await fill('document','LIVE-01');await fill('job','LIVE');await fill('h0','B3');await fill('l0_0','CUT-1');await fill('l0_1','2')
  await click('[data-app-add]');await fill('l1_0','CUT-2');await fill('l1_1','1');await fill('ref','SEND');await fill('note','交出三把')
  await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  await ops('planner');await click('#desk-view [data-arg^="work/"]');assert.match(await el('.ba-page').innerText(),/CUT-2/)
  assert.match(await el('.ba-page').innerText(),/交出三把/);await fill('ref','TAKE');await fill('note','收到三把');await fill('answer0','3')
  await save.click();await el('dialog[open]').waitFor({state:'hidden'});const result=await live({query:'job-response',job:'LIVE'})
  assert.deepEqual(result.job.documents[0].history.map(h=>h.reference),['SEND','TAKE']);assert.equal(result.job.documents[0].closed,true)
  assert.equal(result.job.documents[0].history[1].results[0].value,0);assert.equal(result.job.documents[0].history[1].entries[0].value,3)
  await page.locator('#desk-view summary:has-text("业务单据查询")').click();await click('#desk-view [data-arg^="view/"]')
  await el('[data-app-query]').fill('NOT-THIS');assert.equal(await el('[data-app-record]:visible').count(),0)
  await el('[data-app-query]').fill('B3');assert.equal(await el('[data-app-record]:visible').count(),1)
  const sz=await plant('shenzhen');await design(sz)
  await click('#ba-work summary:has-text("复用其他工厂")');await el('#ba-peer').selectOption(cell);await btn('copy')
  assert.equal(await prop('id').inputValue(),'TOOL')
  await btn('tab:1');await el('text=本站未匹配').first().waitFor();await btn('unlink:0');await click('[data-link="1"]')
  await btn('tab:2');await prop('skill').selectOption('机加操作');await prop('skill',1).selectOption('调度');await prop('actor',1).selectOption('L-SZ')
  await btn('tab:4');await el('#ba-time').fill('600');await el('#ba-ref').fill('SZ-OUT');await el('#ba-note').fill('交接')
  await fill('document','TOOL-02');await fill('job','SZ-01');await fill('h0','A1');await fill('l0_0','CUT-8');await fill('l0_1','3')
  await btn('append');await el('#ba-edge').selectOption('1');await el('#ba-note').fill('核实');await el('#ba-ref').fill('SZ-IN');await fill('answer0','3');await btn('append')
  await btn('try');await el('#ba-samples .ba-log').waitFor();await save.click();await el('dialog[open]').waitFor({state:'hidden'})
  const copy=await api('/'+sz+'/workspace'),local=copy.model.businessApps[0],source=candidate.model.businessApps[0]
  assert.deepEqual(local.objects,source.objects);assert.deepEqual(local.states,source.states);assert.deepEqual(local.pages,source.pages)
  assert.equal(local.edges[0].links[0].recipe,'机加-B');assert.equal((await api('/'+cell+'/active')).model.businessApps[0].edges[0].links[0].recipe,'车削-A')
  assert.deepEqual(copy.status.execution.documents[0].history.map(h=>h.actor),['OP-SZ','L-SZ'])
  const usage=await plant('usage');await design(usage)
  await el('#ba-open').selectOption('-1')
  const usageIndex=await el('#ba-component option:has-text("逐批实耗"):has-text("OIL")').getAttribute('value')
  await el('#ba-component').selectOption(usageIndex);page.once('dialog',d=>d.accept());await btn('attach')
  assert.match(await el('.ba-check:has(input:checked)').innerText(),/注油.*OIL/);await btn('tab:0')
  assert.deepEqual(await el('[data-prop="type"]').evaluateAll(xs=>xs.map(x=>x.value)),['text','stock','positive'])
  page.once('dialog',d=>d.accept());await el('#ba-open').selectOption('0');await btn('tab:1')
  assert.match(await el('.ba-check:has(input:checked)').innerText(),/逐批实耗.*数控成形.*BAR/)
  await btn('edge:1');assert.match(await el('.ba-check:has(input:checked)').innerText(),/逐批实耗.*注油.*OIL/)
  await btn('tab:4');const trial=await el('#ba-script').inputValue()
  await el('#ba-script').fill(trial.replace('"SZ-A" 1 "SZ-B" 3','"SZ-A" 3 "SZ-B" 1'));await btn('try')
  await el('#ba-result:has-text("逐批实耗")').waitFor();assert.equal(await save.isDisabled(),true)
  await el('#ba-script').fill(trial);await btn('try');await el('#ba-samples .ba-log').waitFor()
  assert.match(await el('#ba-point').innerText(),/SZ-A × 1 件/);await el('#ba-sample').selectOption('1')
  const usageText=await el('#ba-point').innerText()
  assert.match(usageText,/416 ms.*OIL-X × 4 ml.*FLOW-1/);assert.match(usageText,/470 ms.*OIL-X × 8 ml.*FLOW-2/)
  if(process.env.DESIGN_OUT){
    await page.setViewportSize({width:1440,height:2100});await el('.modal-body').evaluate(n=>n.scrollTop=0)
    await el('#ba-work footer').evaluate(n=>n.style.position='static')
    await el('#ba-samples').screenshot({path:join(process.env.DESIGN_OUT,'usage-reconciliation.png')})
  }
  assert.equal((await api('/'+usage+'/live',{revision:1,query:'status'})).seq,0)
  const variance=await plant('variance');await design(variance);await el('#ba-open').selectOption('1');await btn('tab:5')
  assert.equal(await prop('origin').inputValue(),'油料');assert.equal(await prop('source').inputValue(),'USAGE')
  assert.equal(await el('[data-calculation]').count(),2)
  await btn('del:relations:0');await btn('add:relations');await prop('origin').selectOption('油料')
  assert.equal(await el('#ba-version').innerText(),'v1')
  await btn('tab:4');await el('#ba-trial-app').selectOption('1');assert.match(await el('#ba-edge').innerText(),/核对注油/)
  await el('#ba-trial-app').selectOption('0');await el('[data-sequence]').selectOption('add')
  assert.match(await el('[data-new-step]').innerText(),/分次实耗/)
  await el('[data-new-step]').selectOption('1');const formInputs=el('[data-step-editor] input')
  for(const [i,v] of ['0','孔径','10000','um'].entries())await formInputs.nth(i).fill(v)
  await click('[data-step-apply]');assert.equal(await el('[data-sequence] option:has-text("检验试制读数")').count(),2)
  await el('[data-sequence]').selectOption('0');await click('[data-step-drop]')
  await btn('try');await el('#ba-samples .ba-log').waitFor()
  assert.match(await el('#ba-point').innerText(),/成品入库.*RING.*4 件/)
  await click('[data-point="1"]');const earlier=await el('#ba-point').innerText()
  assert.match(earlier,/未解释差额（ml）\s*1/);assert.match(earlier,/量筒-A/);assert.doesNotMatch(earlier,/量筒-B|成品架|V5/)
  await click('[data-point="3"]');assert.match(await el('#ba-point').innerText(),/未解释差额（ml）\s*0/)
  await btn('final');assert.equal((await api('/'+variance+'/live',{revision:1,query:'status'})).seq,0)
  if(process.env.DESIGN_OUT){
    await page.setViewportSize({width:1440,height:2450});await el('.modal-body').evaluate(n=>n.scrollTop=0)
    await el('#ba-work footer').evaluate(n=>n.style.position='static')
    await el('#ba-samples [data-app-block=history]').evaluate(n=>n.style.maxHeight='none')
    await el('#ba-samples').screenshot({path:join(process.env.DESIGN_OUT,'variance-history.png')})
    await btn('tab:5');await el('dialog[open]').screenshot({path:join(process.env.DESIGN_OUT,'variance-rules.png')})
  }
  assert.deepEqual(errors,[]);console.log('Studio and Operations: model-only tool counts, cross-site rebinding, rule guards, per-source reconciliation, linked variance and visual timeline passed')
} catch(e){if(page)console.error(await page.locator('dialog').first().innerText().catch(()=>''));throw e}
finally{await browser?.close();proc.kill();lines.close();await rm(dir,{recursive:true,force:true})}
