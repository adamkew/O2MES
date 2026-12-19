// Walk from the Studio route designer to a factory, without writing to a
// user database. The source selection must also work from a different tab.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'studio-derive-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser
try{
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(25000)})
  const origin='http://127.0.0.1:'+JSON.parse(ready).port
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server']})
  const page=await browser.newPage({viewport:{width:1366,height:840}})
  page.setDefaultTimeout(15000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.stack))
  const el=s=>page.locator(s)
  const field=k=>el('#modal-form [name='+k+']')
  const act=k=>el('[data-act='+k+']:visible').first().click()
  const create=async()=>{
    await act('project')
    await el('[data-project=new]').click()
    await el('[name=start][value=derive]').check()
    await el('#try-route').waitFor()
  }
  await mkdir('test-results',{recursive:true})
  await page.goto(origin+'/?project=default')
  await el('.station').first().waitFor()
  await create()
  assert.equal(await field('route').locator('option').count(),3)
  await el('[name=start][value=copy]').check()
  assert.deepEqual(await field('copy').locator('option').evaluateAll(xs=>xs.map(x=>x.value)),['default','review','retest','factory','smt'])
  await el('[name=start][value=route]').check()
  assert.equal(await field('copy').count(),0)
  await el('[name=start][value=derive]').check()
  await el('#try-route').waitFor()
  await field('projectName').fill('传动轴试制车间')
  await field('product').fill('DRIVE-1')
  await field('usage').fill('2')
  await field('rework').selectOption('数控车削')
  await el('#try-route').click()
  await el('#trial-result:has-text("入库 2 件")').waitFor()
  await page.screenshot({path:'test-results/derive-project.png'})
  await el('#modal-form [type=submit]').click()
  await el('#project-name:text-is("传动轴试制车间")').waitFor()
  await el('.fac-graph .x6-node').first().waitFor()
  assert.equal(await el('#scene option').count(),3)
  await act('project')
  await el('#derived-from:has-text("传动轴加工")').waitFor()
  await el('dialog .tool[data-act=close]').click()
  await act('primary')
  await el('#studio.sim #factory-progress').waitFor()
  await act('end')
  await el('#factory-progress strong:text-is("2")').first().waitFor()
  // Export from a saved simulation. Importing should copy the design,
  // including the original route mapping, without copying any run history.
  const current=()=>new URL(page.url()).searchParams.get('project')
  const get=async(id,path)=>{
    const result=await (await page.request.get(origin+'/api/projects/'+id+'/'+path)).json()
    assert.ok(result.ok,result.error)
    return result
  }
  const original=current()
  const before=await get(original,'workspace')
  const cases=xs=>xs.map(({id,title,scenario})=>({id,title,scenario}))
  const trace=before.project.derivation
  assert.equal(trace.project,'default')
  assert.equal(trace.route,'传动轴加工')
  assert.equal(trace.rework,'数控车削')
  assert.equal(trace.initial.digest,before.status.manifest.digest)
  await act('project')
  const provenance=await el('dialog[open] #derived-from').innerText()
  const exported=page.waitForEvent('download')
  await el('[data-project=package]').click()
  const file=join(dir,'trial.o2mes.json')
  await (await exported).saveAs(file)
  const pkg=JSON.parse(await readFile(file,'utf8'))
  assert.equal(pkg.format,'o2mes-project/2')
  assert.ok(!('application' in pkg))
  assert.equal(pkg.source,before.source)
  assert.deepEqual(pkg.derivation,trace)
  assert.match(pkg.derivation.routeSource,/传动轴加工/)
  assert.doesNotMatch(pkg.derivation.routeSource,/轴套加工|法兰盘加工/)
  assert.deepEqual(pkg.cases.map(c=>c.id),['main','hold','rework'])
  assert.deepEqual(cases(pkg.cases),cases(before.project.cases))
  await el('[data-project=import]').click()
  await field('projectName').fill('试制车间导入复验')
  // A changed source cycle with the original manifest cannot establish
  // provenance. Retrying with the untouched file and same name must work.
  const bad=structuredClone(pkg)
  bad.derivation.routeSource=trace.routeSource.replace('12000','12001')
  assert.notEqual(bad.derivation.routeSource,trace.routeSource)
  await field('file').setInputFiles({name:'modified.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))})
  await el('#modal-form [type=submit]').click()
  await el('#problem:has-text("建厂时的模型清单")').waitFor()
  assert.equal(current(),original)
  await field('file').setInputFiles(file)
  await el('#modal-form [type=submit]').click()
  await el('#project-name:text-is("试制车间导入复验")').waitFor()
  await el('.fac-graph .x6-node').first().waitFor()
  const imported=current()
  assert.notEqual(imported,original)
  const after=await get(imported,'workspace')
  assert.equal(after.project.selected,before.project.selected)
  assert.deepEqual(after.project.derivation,trace)
  assert.deepEqual(cases(after.project.cases),cases(pkg.cases))
  assert.deepEqual(after.status.manifest,before.status.manifest)
  assert.deepEqual(after.events,before.events)
  assert.deepEqual((await get(imported,'runs')).runs,[])
  assert.equal((await get(original,'runs')).runs.length,1)
  assert.equal(await el('#scene option').count(),3)
  await act('project')
  assert.equal(await el('dialog[open] #derived-from').innerText(),provenance)
  await el('dialog .tool[data-act=close]').click()
  for(const id of ['hold','rework']){
    const draft=page.waitForResponse(r=>r.url().endsWith('/'+imported+'/draft'))
    await el('#scene').selectOption(id)
    const {ok,status,error}=await (await draft).json()
    assert.ok(ok,error)
    await page.waitForFunction(id=>document.querySelector('#scene').value===id,id)
    if(id==='hold'){
      assert.equal(status.serial,0)
      assert.ok(status.runs.some(r=>r.state==='inspecting'))
    }else{
      assert.equal(status.serial,2)
      assert.equal(status.reworked,1)
    }
  }
  assert.equal((await get(original,'workspace')).project.selected,'main')
  await create()
  await field('parent').selectOption('review')
  await el('.branch-note:has-text("特采放行")').waitFor()
  assert.equal(await el('.branch-note .derivation-losses li').count(),5)
  await field('projectName').fill('返修试制')
  assert.equal(await field('normalOnly').evaluate(e=>e.validity.valueMissing),true)
  await field('normalOnly').check()
  await field('inspection').selectOption('last')
  await field('rework').selectOption('车削')
  await el('#try-route').click()
  await el('#trial-result:has-text("入库 2 件")').waitFor()
  await el('#trial-mapping summary').click()
  await el('#trial-mapping:has-text("现场绑定确认单号")').waitFor()
  assert.deepEqual(errors,[])
  console.log('Studio route selection, project reuse, explicit branch mapping, trial, trace, playback and 3-scene package round-trip passed')
}finally{
  await browser?.close()
  lines.close()
  proc.kill()
  if(proc.exitCode===null&&proc.signalCode===null)await once(proc,'exit')
  await rm(dir,{recursive:true,force:true})
}
