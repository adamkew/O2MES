import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright-core'
import {defineUnit,initialFields,spanOf} from '../web/unit-model.js'
import {differences,combine,adoption} from '../web/unit-asset-model.js'
import {hierarchy} from '../web/hierarchy.js'
const dir=await mkdtemp(join(tmpdir(),'o2-assets-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
let browser,page
try{
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(25000)})
  const root='http://127.0.0.1:'+JSON.parse(line).port
  const api=async(id,op='workspace',body)=>{
    const r=await fetch(root+'/api/projects'+(id?'/'+id+'/'+op:''),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    return r.json()
  }
  const ok=r=>{assert.equal(r.ok,true,r.error);return r}
  const a='lydia',lib='unit-assets',prep=lib+'/prepare',original=ok(await api(a)),m=structuredClone(original.model)
  assert.equal(hierarchy(m).asset('GA-01'),'总装车间 / 整车装配线 / 合装站 / GA-01')
  m.layouts[0].width=66000
  m.attributes.push({id:'o2mes.space.frame.v1',scope:'place',label:'图框',datatype:'text',required:'optional',entries:[{owner:'总装车间',value:'1000,7000,63000,5000'}]})
  const compiled=ok(await api(a,'compile',{model:m}))
  const target=ok(await api('',null,{name:'异地试制',source:compiled.source,selected:'main',cases:[{id:'main',title:'整车试制',scenario:original.scenario}]})).id
  const template=ok(await api(a,'space-templates',{name:'末检线',root:'下线检测线',previous:0,expected:0,recipient:target})).template
  const span=spanOf(m,'EV-R1',4,5),f=initialFields(span)
  const d=defineUnit(m,span,{...f,definition:'末检段',output:'检后整车'})
  const save=async(id,model,expected)=>{
    const draft={source:ok(await api(id,'compile',{model})).source,scenario:original.scenario,selected:id===a?original.selected:'main',expected}
    const prepared=ok(await api(id,'draft/prepare',draft))
    assert.deepEqual(prepared.intent,draft)
    return api(id,'draft',{...draft,confirmation:prepared.confirmation})
  }
  const base=original.model;base.unitDefinitions.push(d)
  ok(await save(a,base,0))
  const capture={name:'末检标准',definition:d.id,expected:1,previous:0,recipient:target}
  const privateAsset=ok(await api(a,lib,{...capture,name:'私有定义',recipient:''})).asset
  assert.equal((await api(target,prep,{uid:privateAsset.uid,expected:0,from:''})).ok,false)
  browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
  page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(6500)
  const errors=[];page.on('pageerror',e=>{console.error(e);errors.push(e.message)})
  const el=s=>page.locator(s),ua=k=>el(`[data-ua="${k}"]`).click(),field=k=>el(`[data-ua-field="${k}"]`),set=(k,v)=>field(k).selectOption(String(v)),fill=(k,v)=>field(k).fill(String(v))
  const go=async id=>{await page.goto(`${root}/?project=${id}&panel=assets`);await el('[data-ua=capture]').waitFor()}
  const msg=()=>el('.wb-assets [role=status]').innerText()
  const shot=async name=>{if(process.env.ASSET_SHOTS)await page.screenshot({path:join(process.env.ASSET_SHOTS,name+'.png')})}
  const confirm=()=>page.once('dialog',d=>d.accept())
  const preview=async()=>{await ua('preview');await el('.wb-assets:not([inert])').waitFor();assert.equal(await el('[data-task=unit-asset-save]').count(),1,await msg())}
  const commit=async n=>{confirm();await el('[data-task=unit-asset-save]').click();await el(`.desk-root[data-generation="${n}"] [data-ua=capture]`).waitFor()}
  await go(a);await ua('capture');await set('definition',d.id);await fill('name',capture.name);await set('recipient',target);confirm();await ua('store');await el('.ua-tree').getByText(capture.name).waitFor()
  const items=ok(await api(target,lib)).assets;assert.equal(items.length,1)
  const v1=items[0];assert.deepEqual(v1.definition,d);assert.equal(v1.recipient,target)
  assert.ok(!(await api(a,lib,capture)).ok);assert.ok(!(await api('factory',prep,{uid:v1.uid,expected:0,from:''})).ok)
  const c=ok(await api(target,prep,{uid:v1.uid,expected:0,from:''}));assert.equal(c.change,'adopt')
  assert.deepEqual(c.model.unitInstances,[]);assert.deepEqual(c.model.unitCalls,[]);assert.deepEqual(c.model.assets,m.assets)
  const fields={recipe:'EV-R1',start:4,instance:'复用单元',call:'调灯复检',place:'总装车间',assets:['复线-ADJ-01','EOL-01'],skills:['调整岗','质检岗'],parts:[],parent:'总装车间',prefix:'复线',serial:'NEW',x:33000,z:800,shift:m.shifts[0].id}
  const expected=combine(c.model,c.ir,v1,template,fields)
  assert.throws(()=>combine(c.model,c.ir,v1,template,{...fields,assets:['复线-ADJ-01','复线-EOL-01']}))
  assert.throws(()=>combine(c.model,c.ir,v1,template,{...fields,x:0,z:0}))
  assert.deepEqual(c.model.assets,m.assets)
  await go(target)
  await ua('capture')
  await el('.wb-assets .ua-tree [data-task=unit-studio]').filter({hasText:'前照灯调整'}).click()
  assert.equal(await el('.wb-unit [name=recipe]').inputValue(),'EV-R1')
  await el('.wb-unit .nu-left [data-pick-step="5"]').click()
  await el('.wb-unit [name=definition]').fill('保留编辑')
  let warning='';page.once('dialog',d=>{warning=d.message();return d.dismiss()})
  await el('#desks [data-product=runtime]').click()
  assert.match(warning,/单元设计/);assert.equal(await el('.wb-unit [name=definition]').inputValue(),'保留编辑')
  confirm();await el('.wb-unit [data-return]').click()
  await ua('inbox');await set('mode','space');await set('recipe','EV-R1');await set('start',4);await set('template',template.uid)
  for(const k of ['parent','shift'])await set(k,fields[k])
  for(const k of ['prefix','serial','x','z'])await fill(k,fields[k]);await ua('place')
  for(const k of ['instance','call'])await fill(k,fields[k]);await set('place',fields.place)
  assert.match(await field('assets.0').innerText(),/总装车间 \/ 复线 \/ 复线-/)
  await set('assets.0',fields.assets[0]);await set('skills.0',fields.skills[0]);await set('skills.1',fields.skills[1])
  await ua('preview');await el('.wb-assets:not([inert])').waitFor();assert.equal(await el('[data-task=unit-asset-save]').count(),0)
  await set('assets.1',fields.assets[1]);await shot('bind');await preview();await shot('candidate')
  await fill('limit',2);assert.equal(await el('[data-task=unit-asset-save],[data-ua-result]').count(),0)
  assert.equal((await api(target)).project.generation,0);await fill('limit',1);await preview();await commit(1)
  const saved=ok(await api(target));assert.deepEqual(saved.model,expected);assert.equal(saved.status.unit_executions[0].assignments.length,4)
  assert.deepEqual(saved.status.unit_executions[0].assignments.map(x=>x.asset),['复线-ADJ-01','EOL-01','复线-ADJ-01','EOL-01'])
  const archive=ok(await api(target,'simulate',{source:saved.source,scenario:saved.scenario,selected:'main'}))
  await go(a);await ua('revise');await set('definition',d.id);await fill('revision','2');await fill('id','末检第二版');await fill('output','复检完成');await preview();await commit(2)
  await ua('capture');await set('definition','末检第二版');await set('prior',v1.uid);assert.equal(await field('recipient').inputValue(),'');await set('recipient',target);confirm();await ua('store');await el('.ua-tree').getByText('资产 v2').waitFor()
  const versions=ok(await api(target,lib)).assets,v2=versions[0];assert.equal(versions.length,2);assert.equal(v2.revision,2);assert.equal(v1.series,v2.series)
  assert.equal(v2.definition.id,'末检第二版','local binding must not rename a captured source contract')
  assert.deepEqual(versions[1],v1)
  assert.equal(adoption(saved.model,versions,v2).status,'待升级');assert.deepEqual(differences(d,v2.definition).map(x=>x[0]).sort(),['编号','定义版次','输出 1 / 编号'].sort())
  assert.ok(!(await api(target,prep,{uid:v2.uid,expected:1,from:''})).ok)
  assert.ok(!(await api(target,prep,{uid:v2.uid,expected:0,from:v1.uid})).ok)
  const drift=structuredClone(saved.model);drift.unitDefinitions[0].outputs[0].id='手动变更'
  assert.equal(adoption(drift,versions,v2).status,'本地已变更')
  await go(target);await shot('upgrade');assert.match(await el('.ua-impact').innerText(),/复用单元[\s\S]*调灯复检/)
  await ua('preview');assert.match(await msg(),/确认升级/);await field('review').check();await preview();await commit(2)
  const upgraded=ok(await api(target));assert.equal(upgraded.model.unitInstances[0].revision,2);assert.equal(upgraded.model.unitDefinitions[0].outputs[0].id,'复检完成')
  assert.equal(upgraded.status.unit_executions[0].revision,2);assert.equal(ok(await api(target,'runs/'+archive.id)).status.unit_executions[0].revision,1)
  assert.equal(ok(await api(target,'active')).revision,1);assert.equal((await api(target,prep,{uid:v1.uid,from:v2.uid,expected:2})).ok,false)
  const src=ok(await api(a)).model,broken=structuredClone(v2.definition);broken.id='检验修订';broken.revision=3;broken.stages[1].checks[0].upper=9;src.unitDefinitions.push(broken)
  ok(await save(a,src,2));const v3=ok(await api(a,lib,{...capture,previous:2,expected:3,definition:broken.id})).asset
  assert.ok(!(await api(target,prep,{uid:v3.uid,from:v2.uid,expected:2})).ok);assert.equal((await api(target)).source,upgraded.source)
  await go(target);await page.setViewportSize({width:390,height:844});await shot('asset-mobile')
  assert.ok(await el('#desk-view').evaluate(x=>x.scrollWidth===x.clientWidth))
  await ua('revise');await set('definition',upgraded.model.unitDefinitions[0].id)
  await fill('revision',4);await fill('id','未存修订');await fill('output','未存交付');await preview()
  ok(await save(target,drift,2));confirm();await el('[data-task=unit-asset-save]').click()
  await el('.wb-assets [role=status]:has-text("服务器为第 3 代")').waitFor()
  assert.equal(await field('id').inputValue(),'未存修订');assert.equal(await el('[data-task=unit-asset-save]').count(),0)
  assert.equal((await api(target)).project.generation,3)
  assert.ok(!(await api(target,prep,{uid:v2.uid,from:v1.uid,expected:3})).ok)
  assert.deepEqual(errors,[])
  console.log('Unit assets: private, selected sharing, hierarchical binding, atomic space + call, review, upgrade, reject changed checks and immutable archive passed')
} catch(e){if(page)console.error((await page.locator('#desk-view').innerText()).slice(-1000));throw e}
finally{await browser?.close();if(proc.exitCode===null){const exit=once(proc,'exit');proc.kill();await exit}await rm(dir,{force:true,recursive:true})}
