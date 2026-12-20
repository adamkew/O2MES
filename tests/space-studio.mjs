import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'o2mes-units-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
let browser,page
try{
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(25000)})
  const root=`http://127.0.0.1:${JSON.parse(line).port}`
  browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(9000)
  const errors=[],writes=[]
  page.on('pageerror',e=>{errors.push(e);console.error(e)})
  page.on('request',r=>{if(r.url().endsWith('/draft'))writes.push(r.postDataJSON())})
  const get=async (project,op='workspace')=>(await page.request.get(`${root}/api/projects/${project}/${op}`)).json()
  const store=async data=>(await page.request.post(`${root}/api/projects/lydia/space-templates`,{data})).json()
  const el=s=>page.locator(s),click=s=>el(s).click(),btn=k=>el(`[data-su="${k}"]`),act=k=>btn(k).click()
  const field=k=>el(`.su [name="${k}"]`),scope=id=>field('scope').selectOption(id)
  const fill=async values=>{for(const [k,v] of Object.entries(values))await field(k).fill(String(v))}
  const save=el('#modal-form [type=submit]'),status=el('.su [role=status]'),ready=()=>el('.su:not([inert])').waitFor()
  const snap=async name=>{if(process.env.SPACE_SHOTS)await page.screenshot({path:join(process.env.SPACE_SHOTS,name+'.png')})}
  async function open(){await click('[data-act=space-studio]');await ready()}
  async function preview(){
    const response=page.waitForResponse(r=>r.url().endsWith('/preview')||r.url().endsWith('/compile')&&r.status()>=400)
    await act('preview');const r=await (await response).json();await ready();assert.ok(r.ok,r.error);return r
  }
  async function commit(){await save.evaluate(b=>{b.click();b.click()});await el('#dialog').waitFor({state:'hidden'})}
  const original=await get('lydia')
  await page.goto(root+'/?project=lydia&product=studio')
  await el('[data-search]').fill('下线检测线');await el('.wb-tree [data-object]').filter({hasText:'下线检测线'}).click()
  await click('[data-task=space-studio]');await ready();assert.equal(await field('scope').inputValue(),'下线检测线')
  await act('capture');await fill({name:'下线复核'});await act('store');await ready()
  assert.match(await status.innerText(),/已保存 下线复核 v1/)
  const lib='space-templates',first=(await get('lydia',lib)).templates[0]
  assert.equal(first.people,2);assert.equal(first.equipment.length,2);assert.ok(first.uid)
  assert.ok(!JSON.stringify(first).includes('serial'));assert.deepEqual((await get('factory',lib)).templates,[])
  assert.equal(writes.length,0)
  const stale={name:first.name,root:first.root,recipient:'',expected:0,previous:0}
  for(const patch of [{},{previous:1,expected:1},{name:'仓储',root:'物流仓'},{name:'错误目标',recipient:'review'}])assert.equal((await store({...stale,...patch})).ok,false)
  await click('.modal-actions [data-act=close]')
  await page.goto(root+'/?project=lydia&view=layout');await open();await snap('factory')
  await fill({width:44000});await act('hall')
  await click('[data-unit="0"]');await fill({prefix:'试制车间',x:33000,z:1000,width:10000,depth:7000});await act('add');await act('enter')
  const board=el('.su-board')
  await el('[data-unit="2"]').dragTo(board);await field('prefix').waitFor()
  await fill({prefix:'试制线',serial:'PILOT',x:1000,z:1000});await act('add');await snap('line')
  await act('enter');await act('parent');assert.equal(await field('scope').inputValue(),'试制车间')
  const region=el('[data-region="试制线"] rect'),box=await region.boundingBox()
  const drag=async cancel=>{
    await page.mouse.move(box.x+20,box.y+20);await page.mouse.down();await page.mouse.move(box.x+70,box.y+45,{steps:6})
    if(cancel)await page.keyboard.press('Escape');await page.mouse.up()
  }
  await drag(true);assert.equal(await field('x').inputValue(),'1000')
  await drag(false);assert.notEqual(await field('x').inputValue(),'1000');await act('undo');await act('redo');await act('undo')
  await act('enter');await scope('试制线-1站');await field('equipment').selectOption('试制线-M1')
  assert.equal(await field('x').inputValue(),'1000');await scope('@factory');await click('[data-child="试制车间"]')
  await fill({x:0,z:0});await act('move');assert.match(await status.innerText(),/重叠/)
  assert.ok(await btn('preview').isDisabled());await act('reset');assert.equal(await field('x').inputValue(),'33000');assert.equal(writes.length,0)
  const trial=await preview();assert.deepEqual(trial.events,original.events);assert.ok(await save.isEnabled())
  await act('undo');assert.ok(await save.isDisabled());await act('redo');assert.ok(await save.isDisabled())
  await preview();await commit();assert.equal(writes.length,1)
  const saved=await get('lydia');assert.equal(saved.source,trial.source);assert.equal(saved.model.assets.length,original.model.assets.length+2)
  assert.deepEqual(saved.model.recipes,original.model.recipes);assert.equal((await get('lydia','active')).revision,1)
  assert.deepEqual(saved.model.layouts[0].machines.slice(-2).map(b=>[b.x,b.z]),[[35500,3500],[38500,3500]])
  assert.equal((await store({...stale,previous:1})).ok,false)
  console.log('Nested creation, drag/cancel, local coordinates, global conflict, one write, 101 unchanged events OK')
  await open();await scope('试制车间');await act('capture');await fill({name:'试制单元'})
  await field('recipient').selectOption('factory');page.once('dialog',d=>d.accept());await act('store');await ready()
  assert.match(await status.innerText(),/试制单元 v1/)
  const shared=(await get('factory',lib)).templates[0]
  assert.equal(shared.frames.length,2);assert.ok(!JSON.stringify(shared).includes('PILOT'))
  // Change the source, append a private revision and check that the target
  // still gets the old geometry, even after undoing both source edits.
  await click('[data-child="试制线"]');await fill({x:2000});await act('move')
  assert.ok(await btn('capture').isDisabled());await preview();await commit()
  await open();await scope('试制车间');await act('capture');await field('existing').selectOption('试制单元');await act('store');await ready()
  assert.match(await status.innerText(),/试制单元 v2/);await act('browse');await snap('versions')
  const versions=(await get('lydia',lib)).templates
  assert.equal(versions.length,3);assert.deepEqual((await get('factory',lib)).templates,[shared])
  const v2=versions.find(t=>t.revision===2)
  assert.equal(v2.machines[0].x,shared.machines[0].x+1000);assert.notEqual(v2.uid,shared.uid)
  await act('cancel');await click('.modal-actions [data-act=close]');await click('[data-act=undo]');await el('[data-act=redo]:not(:disabled)').waitFor()
  assert.equal((await get('lydia')).source,saved.source);await click('[data-act=undo]');await el('[data-act=undo]:disabled').waitFor()
  assert.equal((await get('lydia')).source,original.source);assert.deepEqual((await get('factory',lib)).templates,[shared])
  const target=await get('factory');await page.goto(root+'/?project=factory&view=layout');await open()
  await fill({width:36000});await act('hall');await el('[data-unit]').filter({hasText:'试制单元 v1'}).click()
  await fill({prefix:'验证车间',x:24000,z:1000});if(await field('serial').count())await fill({serial:'NEW'})
  await fill({x:0});await el('.su-ghost.su-conflict').waitFor();assert.match(await status.innerText(),/重叠/)
  await fill({x:24000});assert.equal(await el('.su-ghost rect').count(),3)
  await snap('reuse');await act('add');await act('enter');await snap('instance')
  const applied=await preview();assert.deepEqual(applied.events,target.events);await commit()
  const accepted=await get('factory'),m=accepted.model
  assert.ok(m.attributes.some(a=>a.entries.some(e=>e.value===shared.uid+' / v1')))
  assert.equal(m.assets.at(-1).place,'验证车间-试制线-2站');assert.equal(m.assets.at(-1).shift,target.model.shifts[0].id)
  assert.equal(m.layouts[0].machines.at(-1).x,29500);assert.deepEqual(m.recipes,target.model.recipes)
  assert.equal((await get('factory','active')).revision,1);assert.equal(writes.length,5)
  assert.deepEqual((await get('factory','runs')).runs,[])
  // A copied resource cannot receive work until an engineer explicitly binds it.
  await click('.plan-editor [data-act=composition]')
  const cm=k=>el(`.cm [name="${k}"]`)
  await cm('recipe').selectOption('法兰-A');await click('[data-template=step]')
  await cm('name').fill('试制复核');await cm('cycle').fill('1');await cm('pool').selectOption(m.assets.at(-1).pool);await cm('skill').selectOption('数控工')
  await click('[data-cm=accept]')
  const report=page.waitForResponse(r=>r.url().endsWith('/preview')||r.url().endsWith('/compile')&&r.status()>=400)
  await click('[data-cm=preview]');const scenario=await (await report).json();assert.ok(scenario.ok,scenario.error)
  const issued=scenario.events.filter(e=>e.event[0]==='dispatched'&&e.event[3]==='试制复核'&&e.event[4]===m.assets.at(-1).id)
  assert.ok(issued.length);console.log('Explicit binding:',issued.length,'trial dispatches to',m.assets.at(-1).id)
  await el('.cm:not([inert])').waitFor();await snap('dispatch')
  page.once('dialog',d=>d.accept());await page.keyboard.press('Escape');await el('#dialog').waitFor({state:'hidden'})
  assert.equal(writes.length,5);assert.equal((await get('factory')).source,accepted.source)
  await page.setViewportSize({width:390,height:844});await open();await scope('验证车间');await snap('mobile')
  assert.ok(await el('#dialog .modal-body').evaluate(x=>x.scrollWidth===x.clientWidth))
  const concurrent=await Promise.all([1,2].map(()=>store({...stale,name:'并发版本',expected:4})))
  assert.equal(concurrent.filter(r=>r.ok).length,1)
  assert.deepEqual(errors,[]);console.log('Private versions, stale rejection, explicit sharing, cross-project deployment, project undo and R1 isolation OK')
}catch(e){console.error(await page?.locator('#dialog').innerText({timeout:1000}).catch(()=>''));throw e}
finally{await browser?.close();if(proc.exitCode===null&&proc.signalCode===null){proc.kill();await once(proc,'exit')}await rm(dir,{force:true,recursive:true})}
