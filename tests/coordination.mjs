import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright-core'
import {proposeSpace} from '../web/space-units.js'
import {compose} from '../web/composition-model.js'
import {targetPorts} from '../web/coordination-model.js'

const dir=await mkdtemp(join(tmpdir(),'o2mes-coord-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
let browser,page
try{
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(25000)})
  const root=`http://127.0.0.1:${JSON.parse(line).port}`
  browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
  page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(9000)
  const errors=[],drafts=[]
  page.on('pageerror',e=>{errors.push(e);console.error(e)})
  page.on('request',r=>{if(r.url().endsWith('/draft'))drafts.push(r.postDataJSON())})
  const api=async (project,op='workspace',data)=>{
    const url=root+'/api/projects'+(project?`/${project}/${op}`:'')
    // APIRequestContext otherwise retains every full replay until browser close.
    const response=await (data?page.request.post(url,{data}):page.request.get(url))
    try{return await response.json()}finally{await response.dispose()}
  }
  const el=s=>page.locator(s),click=s=>el(s).click(),cm=k=>click(`[data-cm="${k}"]`),su=k=>click(`[data-su="${k}"]`)
  const field=k=>el(`#modal-form [name="${k}"]`),choose=(key,v)=>field(key).selectOption(v)
  const fill=async values=>{for(const [k,v] of Object.entries(values))await field(k).fill(String(v))}
  const save=el('#modal-form [type=submit]'),status=el('.cm [role=status]'),ready=()=>el('.cm:not([inert])').waitFor()
  const snap=async name=>{if(process.env.COORD_SHOTS)await page.screenshot({path:join(process.env.COORD_SHOTS,name+'.png')})}
  async function preview(act=cm,ok=true){
    const result=page.waitForResponse(r=>r.url().endsWith('/preview')||r.url().endsWith('/compile')&&r.status()>=400)
    await act('preview');const report=await (await result).json();await ready();assert.equal(report.ok,ok,report.error);return report
  }
  const source=await api('lydia')
  await page.goto(root+'/?project=lydia&product=studio');await el('[data-search]').fill('整车合装')
  await el('.wb-tree [data-object]').filter({hasText:'整车合装'}).click();await click('[data-task=coordination]')
  assert.equal(await el('.co-table tbody tr').count(),6);assert.equal(await el('[data-alloc]').count(),4)
  assert.match(await el('.cm-panel').innerText(),/GA-01/);await snap('matrix')
  await preview();const ledger=el('.co-log');assert.equal(await ledger.locator('tbody tr').count(),6)
  assert.match(await ledger.innerText(),/SEND-B/);assert.match(await ledger.innerText(),/USE-B/)
  await ledger.evaluate(t=>t.scrollIntoView({block:'nearest'}));await snap('ledger')
  await click('[data-select-step="2"]:not([data-alloc])');assert.doesNotMatch(await ledger.innerText(),/SEND-B/)
  await cm('flow');assert.equal(await field('selected').inputValue(),'车身涂装');await cm('matrix')
  await click('[data-alloc="1"]');await fill({amount2:3});await cm('accept');assert.match(await status.innerText(),/核平/)
  await fill({amount3:1});await choose('timing3','manual');await snap('allocation');await cm('accept')
  assert.equal(await el('[data-alloc="1"]').count(),2);assert.equal(await ledger.count(),0);assert.ok(await save.isDisabled())
  await preview(cm,false);assert.ok(await save.isDisabled());await cm('undo')
  await click('[data-select-step="3"]:not([data-alloc])');await cm('params');await choose('point','灯光调整站');await cm('accept')
  await preview(cm,false);assert.match(await status.innerText(),/配送/);await cm('undo')
  await cm('params');await choose('exchange','forbidden');await cm('accept');const revised=await preview()
  assert.ok(revised.status.fulfilled);assert.equal(revised.status.seq,101);assert.equal(revised.model.recipes[0].steps[3].kitStandards[0].exchange,'forbidden')
  await save.click();await el('#dialog').waitFor({state:'hidden'});assert.equal(drafts.length,1)
  await page.goto(root+'/?project=lydia&view=layout');const saved=await api('lydia')
  assert.equal(saved.source,revised.source);assert.equal((await api('lydia','active')).revision,1)
  console.log('Matrix: single generation, split totals, mismatched trial and invalid handover rejected; separate delivery and usage OK')

  // Explicitly provision a second isolated project with its own part IDs,
  // skill, wider drawing and delivery point. The UI must not rewrite a script.
  const adjusted=compose(saved.model,saved.schema,'EV-R1','车身涂装',{action:'allocation',material:'PAINT',quota:3,
    amount0:0,amount2:3,timing2:'manual',amount3:0}).model
  const paint=await api('lydia','compile',{model:adjusted});assert.ok(paint.ok,paint.error)
  const use3=await api('lydia','preview',{source:paint.source,scenario:saved.scenario.replaceAll('"P-01" 4','"P-01" 3')})
  assert.ok(use3.ok,use3.error);assert.equal(use3.status.operations.jobs[0].material_actuals.find(x=>x.part==='PAINT'&&x.action==='consumed').qty,3)
  assert.equal((await api('lydia')).source,saved.source)
  const rename=text=>text.replaceAll('"PACK"','"BATTERY"').replaceAll('"KIT"','"TRIM"').replaceAll('"装配岗"','"总装技能"')
  const m=JSON.parse(rename(JSON.stringify(saved.model)))
  m.layouts[0].width=42000
  m.attributes.push({id:'o2mes.space.frame.v1',label:'空间图框 X,Z,宽,深 (mm)',scope:'place',datatype:'text',required:'optional',entries:[{owner:'整车装配线',value:'1900,7800,39000,3200'}]})
  m.recipes[0].steps[3].kitStandards[0].point='整车装配线'
  const compiled=await api('lydia','compile',{model:m});assert.ok(compiled.ok,compiled.error)
  const scenario=rename(saved.scenario).replaceAll('"合装站"','"整车装配线"')
  const target=await api('',null,{name:'异地总装教学',source:compiled.source,selected:'main',cases:[{id:'main',title:'异地交接',scenario}]})
  assert.ok(target.ok,target.error);const before=await api(target.id)
  const lib='space-templates',bad={name:'不可用',recipient:'',expected:1,previous:0,root:'合装站'}
  for(const step of ['车身涂装','下线终检','冲压成形'])assert.equal((await api('lydia',lib,{...bad,behavior:{recipe:'EV-R1',step}})).ok,false)
  await click('[data-act=space-studio]');await ready();await choose('scope','合装站');await su('capture')
  assert.equal(await field('behavior').inputValue(),'');await choose('behavior',{index:1});await fill({name:'整车合装单元'});await choose('recipient',target.id)
  await snap('contract');page.once('dialog',d=>d.accept());await su('store');await ready()
  const t=(await api(target.id,lib)).templates[0];assert.equal(t.behavior.inputs.length,2);assert.equal(t.behavior.skill,'装配岗')
  assert.equal(t.behavior.output.unit,'辆');assert.equal(t.behavior.cycle,200);assert.ok(!JSON.stringify(t).includes('GA-OP'))
  await page.goto(root+`/?project=${target.id}&view=layout`);await click('[data-act=space-studio]');await ready();await choose('scope','整车装配线')
  const start=async()=>{
    await el('[data-unit]').filter({hasText:'整车合装单元'}).click();await fill({prefix:'复用站',serial:'TEACH-B',x:31100,z:0})
    assert.equal(await field('binding').inputValue(),'');await choose('binding','apply');assert.equal(await field('target').inputValue(),'')
    await choose('target',{index:1});assert.equal(await field('skill').inputValue(),'');assert.equal(await field('port0').inputValue(),'')
    await su('add');assert.match(await status.innerText(),/人员技能/);await choose('skill','总装技能');await choose('port0','BATTERY');await choose('port1','BATTERY')
    await su('add');assert.match(await status.innerText(),/目标物料/);await choose('port1','TRIM')
  }
  await start();await choose('handover','instance');await su('add');await preview(su,false)
  assert.ok(await save.isDisabled());assert.equal((await api(target.id)).source,before.source);await su('undo')
  await start();await choose('handover','target');await field('handover').scrollIntoViewIfNeeded();await snap('mapping');await su('add')
  const verified=await preview(su);assert.ok(verified.status.fulfilled);assert.equal(verified.scenario,scenario)
  const task=verified.events.find(e=>e.event[0]==='dispatched'&&e.event[3]==='整车合装');assert.equal(task.event[4],'复用站-GA-01')
  const job=verified.status.operations.jobs[0],used=job.material_actuals.filter(x=>x.action==='consumed'&&x.step==='整车合装')
  assert.deepEqual(used.map(x=>[x.part,x.delivery.point,x.delivery.reference,x.time_ms]),[['BATTERY','整车装配线','SEND-B',700],['TRIM','整车装配线','SEND-K',750]])
  assert.equal(verified.model.recipes[0].steps[3].requires[1].pool,'总装技能');await save.click();await el('#dialog').waitFor({state:'hidden'})
  assert.equal(drafts.length,2);assert.equal((await api(target.id)).source,verified.source);assert.equal((await api(target.id,'active')).revision,1)
  await click('[data-act=composition]');await choose('selected','整车合装');await cm('matrix');await preview()
  assert.match(await el('.cm-panel').innerText(),/复用站-GA-01/);await snap('deployed')
  await page.setViewportSize({width:390,height:844});await snap('mobile');assert.ok(await el('#dialog .modal-body').evaluate(e=>e.scrollWidth===e.clientWidth))
  await click('.modal-actions [data-act=close]');await click('[data-act=undo]');await el('[data-act=undo]:disabled').waitFor()
  assert.equal((await api(target.id)).source,before.source);assert.deepEqual(errors,[])
  console.log('Explicit ports across projects: dispatch',task.time_ms,task.event[4],'; 2 delivery proofs; single draft + undo and R1 isolation OK')
  const precision=await api('factory'),machine=precision.model
  const a=await api('factory',lib,{root:'精加工线',name:'精钻',expected:0,previous:0,recipient:'',behavior:{recipe:'法兰-A',step:'钻孔',cycle:1}})
  assert.ok(a.ok,a.error);const port=a.template.behavior
  assert.equal(port.cycle,20000);assert.equal(port.constraint.tolerance,20);assert.equal(port.ontology.version,2)
  assert.deepEqual(targetPorts(machine,{...port,constraint:{...port.constraint,tolerance:21}}),[])
  machine.layouts[0].width=55000
  machine.attributes.push({id:'o2mes.space.frame.v1',scope:'place',label:'图框',datatype:'text',required:'optional',entries:[{owner:'机加车间',value:'0,0,55000,15500'}]})
  const proposal=proposeSpace(machine,'机加车间',{type:'add',template:a.template,prefix:'精钻',x:26000,z:0,shift:machine.shifts[0].id,serial:'NEW',binding:'apply',target:'["法兰-A","钻孔"]',skill:'数控工',setup:10000,cycle:20000,capacity:10})
  const c=await api('factory','compile',{model:proposal});assert.ok(c.ok,c.error)
  const trial=await api('factory','preview',{source:c.source,scenario:precision.scenario});assert.ok(trial.ok,trial.error)
  const matches=trial.status.ir.find(x=>x.recipe==='法兰-A'&&x.op==='钻孔').semantic.candidates.filter(x=>x.accepted&&x.role==='machine')
  assert.deepEqual(matches.map(x=>x.asset).sort(),['精钻-MC-1','精钻-MC-2'])
  const drilling=trial.events.filter(x=>x.event[0]==='dispatched'&&x.event[3]==='钻孔'&&x.event[10]==='法兰-A')
  assert.equal(drilling.length,10);assert.ok(drilling.every(t=>matches.some(m=>m.asset===t.event[4])))
  assert.equal((await api('factory')).source,precision.source)
  await page.setViewportSize({width:1280,height:800});await page.goto(root+'/?project=factory&view=layout');await click('[data-act=composition]')
  await cm('matrix');await choose('coProduct','TA-001');await click('[data-subpart="FLANGE"]');assert.equal(await field('recipe').inputValue(),'法兰-A')
  await click('[data-select-step="2"]:not([data-alloc])');await preview();assert.match(await el('.cm-panel').innerText(),/编译匹配/)
  await snap('capability');assert.deepEqual(errors,[])
  console.log('3 L paint usage; precision contract 20 um, 2 accepted machines, 10 native dispatches, subassembly drill-down OK')
}catch(e){console.error((await page?.locator('#dialog').innerText({timeout:1000}).catch(()=>''))?.slice(-680));throw e}
finally{await browser?.close();if(proc.exitCode===null&&proc.signalCode===null){proc.kill();await once(proc,'exit')}await rm(dir,{force:true,recursive:true})}
