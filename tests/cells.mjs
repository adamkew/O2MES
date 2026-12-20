import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright-core'
import {proposeSpace,spaceIndex,internalLinks} from '../web/space-units.js'
import {sourcePorts,targetPorts,portKey} from '../web/coordination-model.js'

const dir=await mkdtemp(join(tmpdir(),'o2mes-cells-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
let browser,page
try{
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(25000)})
  const root=`http://127.0.0.1:${JSON.parse(line).port}`,lib='space-templates'
  const api=async(id,path='workspace',data)=>{
    const r=await fetch(root+'/api/projects'+(id?`/${id}/${path}`:''),data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
    return r.json()
  }
  const ok=r=>{assert.ok(r.ok,r.error);return r}
  const source=await api('lydia'),recipe='EV-R1',steps=['整车合装','前照灯调整','下线终检']
  const request={name:'总装段',previous:0,expected:0,recipient:'',root:'总装车间'}
  const capture=(ops,extra={})=>api('lydia',lib,{...request,...extra,behavior:{recipe,steps:ops,cycle:999}})
  for(const bad of [steps.toReversed(),steps.slice(0,1),[steps[0],steps[2]],[steps[1],steps[1]],['车身涂装',...steps]])assert.equal((await capture(bad)).ok,false)
  assert.deepEqual((await api('lydia',lib)).templates,[])
  const t=ok(await capture(steps)).template,port=t.behavior
  assert.equal(port.ports[0].cycle,200);assert.equal(port.gate.back,1);assert.equal(port.gate.limit,1)
  assert.ok(!/GA-OP|4102444800000|RE-AIM|EV-001/.test(JSON.stringify(t)))
  const model=structuredClone(source.model);model.layouts[0].width=66000
  const ops=model.recipes[0].steps,scope=spaceIndex(model).get(request.root)
  assert.ok(sourcePorts(model,scope).some(p=>p.steps?.length===3))
  const candidates=targetPorts(model,port);assert.equal(candidates.length,1)
  for(const change of [m=>m.executions[0].standards[0].upper++,m=>m.recipes[0].steps[5].limit++,m=>m.recipes[0].steps[5].rework=steps[0],m=>m.recipes[0].steps[5].inspections[0].mode='batch',m=>m.recipes[0].steps[0].branches.push({})]){
    const copy=structuredClone(model);change(copy);assert.deepEqual(targetPorts(copy,port),[])
  }
  const fields={type:'add',template:t,prefix:'复线',x:34000,z:1000,serial:'NEW',shift:model.shifts[0].id,binding:'apply',target:portKey(candidates[0]),gauge:'EOL-01',
    s0_setup:0,s0_cycle:200,s0_capacity:1,s0_skill:'装配岗',s0_port0:'PACK',s0_port1:'KIT',s0_handover:'instance',s1_setup:0,s1_cycle:50,s1_capacity:1,s1_skill:'调整岗'}
  const add=extra=>proposeSpace(model,'@factory',{...fields,...extra})
  for(const change of [{s1_skill:''},{s0_port1:'PACK'},{gauge:'复线-EOL-01'},{target:JSON.stringify([recipe,...steps.toReversed()])}])assert.throws(()=>add(change))
  assert.deepEqual(ops,source.model.recipes[0].steps)
  const run=async(m,scenario)=>{const c=ok(await api('lydia','compile',{model:m}));return api('lydia','preview',{source:c.source,scenario})}
  const scenario=source.scenario.replaceAll('"合装站"','"复线-合装站"')
  assert.equal((await run(add(),source.scenario)).ok,false)
  const expired=add();expired.executions[0].calibrations[0].until=800
  assert.equal((await run(expired,scenario)).ok,false)
  assert.equal((await run(add(),scenario.replace('"P8" "RE-AIM"','"P6" "RE-AIM"'))).ok,false)
  const secondFail=scenario.split('(at 1060')[0]+'(at 960 "second-test" (feedback "EV" "下线终检" "rework" 1 16)))'
  assert.match((await run(add(),secondFail)).error,/rework limit exceeded/)
  const full=ok(await run(add(),scenario));assert.ok(full.status.fulfilled)
  const verifyQuality=(r,adjuster)=>{
    assert.deepEqual(r.status.operations.jobs[0].measurements.map(x=>[x.value,x.gauge,x.pass]),[[16,'EOL-01',false],[4,'EOL-01',true]])
    assert.deepEqual(r.events.filter(x=>x.event[0]==='dispatched'&&x.event[3]===steps[1]).map(x=>x.event[4]),[adjuster,adjuster])
    assert.ok(r.events.some(x=>x.event[0]==='rework-authorized'&&x.event.includes('RE-AIM')))
  }
  verifyQuality(full,'复线-ADJ-01');assert.deepEqual(full.model.executions,source.model.executions)
  assert.deepEqual(full.status.operations.jobs[0].material_actuals.filter(x=>x.step===steps[0]&&x.action==='consumed').map(x=>x.delivery.reference),['SEND-B','SEND-K'])
  const delayed=s=>s.replace('(at 950 ', '(at 1058 ').replace('(at 1060 ', '(at 1168 ').replace('(at 1070 ', '(at 1178 ')
  const lane={id:'入口',origin:'GA-01',destination:'ADJ-01',slots:1,enabled:'on',speed:100000,carriers:[]}
  const linked=structuredClone(source.model);linked.layouts[0].lanes.push(lane)
  const project=async(m,scenario,name)=>{
    const c=ok(await api('lydia','compile',{model:m}));return ok(await api('',null,{name,source:c.source,selected:'main',cases:[{id:'main',title:name,scenario}]})).id
  }
  const origin=await project(linked,delayed(source.scenario),'内部物流教学')
  const withLane=ok(await api(origin,lib,{...request,behavior:{recipe,steps}})).template
  assert.deepEqual(internalLinks(withLane),[lane]);assert.equal(add({template:withLane}).layouts[0].lanes.at(-1).enabled,'off')
  const sent=ok(await run(add({template:withLane,logistics:'enable'}),delayed(scenario)))
  assert.ok(sent.status.fulfilled);verifyQuality(sent,'复线-ADJ-01')
  for(const k of ['departed','arrived'])assert.ok(sent.events.some(x=>x.event[0]===k))
  console.log('Full segment',full.status.seq,'events; internal transport',sent.events.filter(x=>['departed','arrived'].includes(x.event[0])).map(x=>[x.time_ms,x.event[0]]))
  // Only the target grants authority to the gauge. No change to the target scenario.
  model.attributes.push({id:'o2mes.space.frame.v1',scope:'place',label:'图框',datatype:'text',required:'optional',entries:[{owner:'总装车间',value:'1000,7000,63000,5000'}]})
  const target=await project(model,source.scenario,'异地终检教学'),before=await api(target)
  browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
  page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(9000)
  const errors=[],drafts=[]
  page.on('pageerror',e=>{errors.push(e);console.error(e)})
  page.on('request',r=>{if(r.url().endsWith('/draft'))drafts.push(r.postDataJSON())})
  const el=s=>page.locator(s),click=s=>el(s).click(),su=k=>click(`[data-su="${k}"]`),f=k=>el(`#modal-form [name="${k}"]`),choose=(key,v)=>f(key).selectOption(v)
  const fill=async values=>{for(const [k,v] of Object.entries(values))await f(k).fill(String(v))}
  const save=el('#modal-form [type=submit]'),ready=()=>el('.su:not([inert])').waitFor()
  const snap=async name=>{if(process.env.CELL_SHOTS)await page.screenshot({path:join(process.env.CELL_SHOTS,name+'.png')})}
  const open=async(id,scope)=>{await page.goto(root+`/?project=${id}&view=layout`);await click('[data-act=space-studio]');await ready();await choose('scope',scope)}
  await open('lydia','下线检测线');await su('capture');await choose('behavior',JSON.stringify({recipe,steps:steps.slice(1)}));await fill({name:'调灯与终检'});await choose('recipient',target);await snap('capture')
  page.once('dialog',d=>d.accept());await su('store');await ready();assert.equal((await api(target,lib)).templates.length,1)
  await open(target,'总装车间');await el('[data-unit]').filter({hasText:'调灯与终检'}).click();await fill({prefix:'试制',serial:'CELL',x:33000,z:800})
  assert.equal(await f('binding').inputValue(),'');await choose('binding','apply');await choose('target',{index:1});await choose('s0_skill','调整岗');await su('add');assert.match(await el('.su [role=status]').innerText(),/沿用的量具/)
  await choose('gauge','EOL-01');await f('gauge').scrollIntoViewIfNeeded();await snap('binding');await su('add');await su('enter');await su('view');await choose('equipment','试制-ADJ-01')
  await fill({width:60000});await su('assembly');assert.match(await el('.su [role=status]').innerText(),/超出/);await su('reset')
  await choose('profile','bench-v1');await choose('clip','drive');await fill({period:100});await su('assembly');await el('.su canvas[data-lod="1"]').waitFor();await snap('assembly')
  const preview=async()=>{const result=page.waitForResponse(r=>r.url().endsWith('/preview')||r.url().endsWith('/compile')&&r.status()>=400);await su('preview');const r=ok(await (await result).json());await ready();return r}
  const r=await preview();verifyQuality(r,'试制-ADJ-01');assert.equal(r.status.seq,101);assert.ok(r.status.fulfilled)
  await click('.su [data-lod="2"]');await el('.su canvas[data-asset=ready]').waitFor()
  const seek=async ms=>{const select=el('.su-sample select');await select.selectOption(await select.locator('option').filter({hasText:new RegExp(`^${ms} ms`)}).getAttribute('value'))}
  await seek(950);await el('.su canvas[data-active=true]').waitFor()
  const scrub=async ms=>el('.su-sample input').evaluate((s,v)=>{s.value=v;s.dispatchEvent(new Event('input',{bubbles:true}))},ms)
  await scrub(975);await el('.su canvas[data-worked="25"][data-phase="0.25"]').waitFor();await snap('trial')
  await seek(1050);await el('.su canvas[data-active=false]').waitFor();await scrub(975);await el('.su canvas[data-worked="25"]').waitFor()
  await su('view');await su('view');await el('.su canvas[data-worked="25"]').waitFor();assert.ok(await save.isEnabled())
  assert.equal(drafts.length,0);await su('undo');assert.ok(await save.isDisabled());assert.equal(await el('.su-sample select').count(),0);await su('redo');await preview()
  await page.setViewportSize({width:390,height:844});await el('.su canvas[data-lod="1"]').waitFor();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await snap('mobile');assert.ok(await el('#dialog .modal-body').evaluate(e=>e.scrollWidth===e.clientWidth))
  await page.setViewportSize({width:1440,height:900});await save.click();await el('#dialog').waitFor({state:'hidden'});assert.equal(drafts.length,1);assert.equal((await api(target)).source,r.source)
  await click('[data-act=undo]');await el('[data-act=undo]:disabled').waitFor();assert.equal((await api(target)).source,before.source);assert.equal((await api(target,'active')).revision,1)
  await page.addInitScript(()=>{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...args){return k==='webgl2'?null:get.call(this,k,...args)}})
  await open(target,'总装车间');await su('view');await el('.su .space-error').waitFor();await su('view');await el('.su-board').waitFor();assert.deepEqual(errors,[])
  console.log('Explicit gate, cross-project mapping, native QA/rework, GLB replay, undo invalidation, one save, R1 isolation and WebGL fallback OK')
}catch(e){if(page&&process.env.CELL_SHOTS)await page.screenshot({path:join(process.env.CELL_SHOTS,'failure.png')});throw e}
finally{await browser?.close();proc.kill();await once(proc,'exit');await rm(dir,{recursive:true,force:true})}
