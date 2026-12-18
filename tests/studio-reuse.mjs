// The same UI must handle arbitrary project IDs, recipe names and scenario IDs.
// This service has its own empty database and cannot access production devices.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright-core'
import {checkPlayback} from './playback.mjs'

const dir=await mkdtemp(join(tmpdir(),'studio-reuse-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser
try{
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(25000)})
  const origin='http://127.0.0.1:'+JSON.parse(ready).port
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server']})
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(15000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.stack))
  const check=(ok,label)=>{if(!ok)errors.push(label)}
  const el=s=>page.locator(s)
  const act=(name,arg)=>el(`${name==='fac-page'?'.fac-tabs ':''}[data-act="${name}"]${arg==null?'':`[data-arg="${arg}"]`}:visible`).click()
  const close=()=>el('dialog .tool[data-act=close]').click()
  const submit=()=>el('#modal-form [type=submit]').click()
  const api=async(path='',data)=>{
    const response=await page.request.fetch(origin+'/api/projects'+path,{method:data?'POST':'GET',data})
    const body=await response.json()
    assert.ok(body.ok,body.error)
    return body
  }
  const choose=async id=>{
    await el('#scene').selectOption(id)
    await page.waitForFunction(id=>document.querySelector('#scene').value===id,id)
  }
  const enter=async id=>{
    if(page.url()==='about:blank')await page.goto(origin+'/?project='+id)
    else{
      await act('project')
      await el('[data-open="'+id+'"]').click()
      await page.waitForURL(u=>u.searchParams.get('project')===id)
    }
    await el('.fac-graph .x6-node').first().waitFor()
  }
  const copies=[]
  for(const [template,count,n,unit] of [['factory',25,100,'套'],['smt',13,12,'台']]){
    const {id}=await api('',{template,name:template+' 任意项目'})
    copies.push(id)
    await enter(id)
    const first=await api('/'+id+'/workspace')
    const {status,model,project,schema}=first
    assert.equal(schema.version,20)
    assert.equal(status.manifest.metamodel,20)
    assert.equal(status.serial,n)
    assert.equal(project.cases.length,count)
    await act('schema')
    assert.equal(await el('.entity-grid section').count(),schema.entities.length)
    const controls=await el('[data-entity=control] tbody tr td:first-child').allTextContents()
    const operationCount=model.recipes.flatMap(r=>r.steps).length
    check(controls.length===operationCount&&new Set(controls).size===operationCount,
      template+' • same-named operations must retain distinct recipe scopes')
    await close()
    await act('fac-page','semantics')
    await el('#fac-view [data-act=factory-op]').click()
    for(const key of ['cycle','setup','capacity']){
      const f=schema.entities.find(e=>e.id==='op').fields.find(f=>f.key===key)
      const input=el('dialog input[name="'+key+'"]')
      assert.equal(Number(await input.getAttribute('min')),f.min)
      assert.equal(Number(await input.getAttribute('max')),f.max)
    }
    await close()
    await act('fac-page','execution')
    const ids=await el('[data-ex-demo]').evaluateAll(nodes=>nodes.map(x=>x.dataset.exDemo))
    check(JSON.stringify(ids)===JSON.stringify(project.cases.map(x=>x.id)),template+' • missing project scene shortcuts ('+ids.length+'/'+count+')')
    check((await el('.ex-job').innerText()).includes(n+' / '+n+' '+unit),template+' • wrong production unit in execution summary')
    await act('validation')
    await el('#factory-check .diagnosis').waitFor()
    check((await el('#factory-check').innerText()).includes('成品入库 '+n+' '+unit),template+' • serialized quantity confused with batches')
    await close()
    await act('primary')
    await el('#studio.sim #factory-progress').waitFor()
    await act('end')
    assert.equal(await el('#factory-progress strong').first().innerText(),String(n))
    await act('mode','history')
    await act('open-run')
    await el('#studio.history #factory-progress').waitFor()
    await act('end')
    assert.equal(await el('#factory-progress strong').first().innerText(),String(n))
    await act('tab','events')
    assert.equal(await el('#table tbody tr').count(),status.seq)
    await act('reset')
    const frame=first.frames.findLast(f=>f.time_ms===0)
    assert.equal(await el('#fac-active button').count(),frame.tokens.length)
    await act('mode','live')
    await el('#studio.live [data-act=fac-page][data-arg=execution]').waitFor()
    assert.equal(await el('#events-badge').textContent(),'0')
    assert.equal((await api('/'+id+'/live',{query:'status'})).seq,0)
    await act('mode','model')
  }
  await act('fac-page','semantics')
  await el('#sem-operation').selectOption({label:'SMT-B / 贴片'})
  await act('behavior')
  check((await el('#recipe-choice option:checked').innerText()).includes('SMT-B'),'behavior editor needs selected recipe B, independent of A being in use')
  await close()
  await act('fac-page','execution')
  await el('[data-ex-demo="E05"]').click()
  const readings=el('.ex-view article:has(h3:has-text("实测记录"))')
  await readings.locator('tr:has-text("ICT-RAW"):has-text("已更正")').waitFor()
  await readings.locator('tr:has-text("ICT-CORR"):has-text("ICT-RAW"):has-text("放行")').waitFor()
  await el('.ex-view article:has(h3:has-text("质量处置")) tr:has-text("ICT-CORR"):has-text("放行")').waitFor()
  await act('fac-page','outcome')
  await choose('E12')
  check((await el('#fac-view').innerText()).includes('待检验'),'E12 • missing pending FCT inspection')
  await act('analysis')
  await act('end')
  await el('#studio.sim #factory-progress').waitFor()
  check((await el('[data-machine=FCT-1]').innerText()).includes('待检验'),'E12 • FCT should show inspection state')
  check((await el('#factory-progress strong').nth(2).innerText())==='0','E12 • inspecting is not processing')
  await act('mode','model')
  await act('designer')
  // Temporary name collisions during typing must never move a guard to a different field.
  const field=el('[data-field="1"] input[name=name]')
  await field.fill('不合格数')
  await field.fill('来料批号')
  check((await el('[data-action="0"] select[name=field]').inputValue())==='不合格数','model editor redirected a condition during rename')
  await close()
  const before=await api('/'+copies[1]+'/workspace')
  await act('releases')
  const restore=page.waitForResponse(r=>r.url().endsWith('/'+copies[1]+'/draft'))
  await act('restore-draft',1)
  const restored=await (await restore).json()
  assert.ok(restored.ok,restored.error)
  const scripts=cases=>cases.map(({id,title,scenario})=>[id,title,scenario])
  check(restored.selected==='E01'&&JSON.stringify(scripts(restored.cases))===JSON.stringify(scripts(before.project.cases)),
    'loading release R1 must switch to E01, leaving E12 intact')
  await el('dialog').waitFor({state:'hidden'})
  const source=before.source.replace('(require "贴片机") (require "贴片员")','(require "贴片员") (require "贴片机")')
  assert.notEqual(source,before.source)
  const variant=await api('',{name:'非默认资源排列',source,cases:[{id:'trial',title:'任意场景',scenario:before.scenario}],selected:'trial'})
  await enter(variant.id)
  const initial=await api('/'+variant.id+'/workspace')
  await act('fac-page','semantics')
  await el('#sem-operation').selectOption({label:'SMT-A / 贴片'})
  await el('#fac-view [data-act=factory-op]').click()
  const saved=page.waitForResponse(r=>r.url().endsWith('/'+variant.id+'/draft'))
  await submit()
  const changed=await (await saved).json()
  assert.ok(changed.ok,changed.error)
  check(changed.source===initial.source&&changed.status.manifest.digest===initial.status.manifest.digest,
    'no-op edit reordered resource bindings and changed the model digest')
  assert.deepEqual(changed.events,initial.events)
  await act('scenario')
  await el('[name=scenario]').fill('(scenario)')
  const updated=page.waitForResponse(r=>r.url().endsWith('/'+variant.id+'/draft'))
  await submit()
  assert.ok((await (await updated).json()).ok)
  await el('dialog').waitFor({state:'hidden'})
  await act('releases')
  const reload=page.waitForResponse(r=>r.url().endsWith('/'+variant.id+'/draft'))
  await act('restore-draft',1)
  const rebased=await (await reload).json()
  assert.ok(rebased.ok,rebased.error)
  check(rebased.cases.length===2&&rebased.cases[0].scenario==='(scenario)'&&rebased.scenario===initial.scenario,
    'release scenario absent from draft must be added separately')
  await el('dialog').waitFor({state:'hidden'})
  await enter(copies[0])
  assert.equal(await el('#scene').inputValue(),'S01')
  assert.equal((await api('/'+copies[0]+'/runs')).runs.length,1)
  assert.equal((await api('/'+copies[1]+'/runs')).runs.length,1)
  assert.equal((await api('/'+variant.id+'/runs')).runs.length,0)
  await checkPlayback(page,origin)
  assert.deepEqual(errors,[])
  console.log('Chrome • two derived projects and an independent variant • scope, units, forms, execution, replay, isolation and lossless edits passed')
}finally{
  if(browser)await browser.close()
  lines.close()
  proc.kill()
  if(proc.exitCode===null&&proc.signalCode===null)await once(proc,'exit')
  await rm(dir,{recursive:true,force:true})
}
