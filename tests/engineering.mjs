// Live here is a new local SQLite journal. This test has no device port.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'o2mes-engineering-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser,page
try {
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(25000)})
  const origin='http://127.0.0.1:'+JSON.parse(ready).port
  const api=async(path,body)=>{
    const r=await fetch(origin+'/api/projects'+path,body?{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    const data=await r.json()
    assert.ok(r.ok&&data.ok,data.error)
    return data
  }
  const source=await readFile('examples/factory/return-cell.scm','utf8')
  const scenario=await readFile('examples/factory/return-normal.scm','utf8')
  const {id}=await api('',{name:'受控加工',source,selected:'T1',cases:[{id:'T1',title:'原机复用',scenario}]})
  const sample=await api('/'+id+'/workspace')
  assert.equal(sample.schema.version,28)
  assert.equal(sample.status.activity.units,8)
  assert.equal(sample.status.serial,4)
  assert.equal(sample.status.activity.closed,8)
  const live=()=>api('/'+id+'/live',{query:'status'})
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  const errors=[]
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.on('pageerror',e=>{console.error(e.stack);errors.push(e.stack)})
  page.on('console',msg=>{if(msg.type()==='error'){console.error('Browser error',msg.text(),msg.location());errors.push(msg.text())}})
  page.setDefaultTimeout(12000)
  const el=s=>page.locator(s)
  const click=s=>el(s).click()
  const submit=async()=>{
    await click('#modal-form button[type=submit]')
    await el('dialog[open]').waitFor({state:'hidden'})
  }
  const {openDesk}=await import('./workspace-navigation.mjs')
  const desk=async key=>{
    await openDesk(page,key)
    await el('[data-desk='+key+']').waitFor()
  }
  const task=name=>click('#desk-view [data-task="'+name+'"]')
  const saveShot=name=>page.screenshot({path:'test-results/desk-'+name+'.png'})
  const edit=key=>click('dialog [data-edit="'+key+'"]')
  const workspace=()=>api('/'+id+'/workspace')
  await page.goto(origin+'/?project='+id+'&view=bom')
  await el('.fac-graph .x6-node').first().waitFor()
  await desk('dev')
  await saveShot('dev')
  await task('schema')
  await el('#object-values').waitFor()
  await saveShot('schema')
  await edit('add')
  await el('[name=fieldLabel]').fill('客户编号')
  await el('[name=fieldKey]').fill('customer')
  await el('[name=datatype]').selectOption('integer')
  await el('[name=requiredMode]').selectOption('required')
  await el('[name=value0]').fill('15')
  await el('[name=value1]').fill('22')
  await submit()
  assert.equal((await workspace()).model.attributes[1].entries[1].value,'22')
  await page.reload()
  await click('.wb [data-task=back]')
  await el('.fac-graph .x6-node').first().waitFor()
  await desk('dev')
  await task('schema')
  await edit('edit-1')
  assert.equal(await el('[name=value1]').inputValue(),'22')
  await el('[name=value1]').fill('23')
  await submit()
  assert.equal((await workspace()).model.attributes[1].entries[1].value,'23')
  await task('schema')
  await el('[name=objectType]').selectOption('part')
  await el('[name=objectIndex]').selectOption('1')
  await el('[name=obj-label]').fill('定位座（精加工）')
  await submit()
  assert.equal((await workspace()).model.parts[1].label,'定位座（精加工）')
  await task('behavior')
  await el('.eng-rules summary').first().click()
  await saveShot('rules')
  await el('[name=max0-0]').fill('6')
  await submit()
  const check=await workspace()
  assert.equal(check.status.serial,2)
  assert.equal(check.status.wip[0].reason,'wait-limit')
  await click('#desk-view [data-task=desk][data-arg=draft]')
  await el('[data-desk=engine]:has-text("等待超期") .wb [data-tab-name=runtime][aria-pressed=true]').waitFor()
  await saveShot('engine')
  await desk('dev')
  await task('validation')
  await el('#factory-check:has-text("次派工")').waitFor()
  await el('[name=factor]').selectOption('limit')
  await el('[name=value]').fill('16')
  await edit('run')
  await el('#trial-result:has-text("实验通过")').waitFor()
  assert.match(await el('#trial-result').innerText(),/最晚第 12 秒开工.*最晚第 22 秒开工/)
  await saveShot('trial')
  assert.equal((await workspace()).status.serial,2)
  await edit('save')
  await el('dialog[open]').waitFor({state:'hidden'})
  assert.equal((await workspace()).status.serial,4)
  await task('validation')
  await el('[name=machine]').selectOption('CNC-01')
  await el('[name=duration]').fill('25')
  await edit('run')
  await el('#trial-result:has-text("未达到标准")').waitFor()
  await el('[name=caseName]').fill('原机停机测试')
  await edit('save')
  await el('dialog[open]').waitFor({state:'hidden'})
  const changed=await workspace()
  assert.equal(changed.project.cases.length,2)
  assert.match(changed.scenario,/trial-stop/)
  await desk('floor')
  await el('[data-task=primary]').waitFor()
  assert.equal(await el('#desk-view [data-task=schema]').count(),0)
  assert.equal((await live()).wip.length,0)
  await task('primary')
  await el('[name=order]').fill('M-001')
  await submit()
  const dispatch=async label=>{
    await click('#desk-view [data-task=dispatch-info]:has-text("'+label+'")')
    await submit()
  }
  await dispatch('接单')
  await dispatch('确认开工')
  await el('[data-task=record-unit]').waitFor()
  await saveShot('floor')
  for(const stage of ['begin','end']){
    await task('record-unit')
    await el('[name=unit]').fill('X001')
    await el('[name=stage]').selectOption(stage)
    await el('[name=proof]').fill(stage)
    await submit()
  }
  await task('release-resource')
  await el('[name=proof]').fill('release')
  await submit()
  await dispatch('报工')
  await el('#desk-view article:has-text("清洗")').waitFor()
  const state=await live()
  assert.equal(state.activity.units,1)
  assert.equal(state.wip[0].constraints[0].due_us-state.wip[0].constraints[0].at_us,15000000)
  await desk('engine')
  await el('[data-desk=engine]:has-text("绑定 CNC-01")').waitFor()
  for(const key of ['dev','engine','floor']){
    await page.goto(origin+'/?project='+id+'&product='+({dev:'studio',engine:'runtime',floor:'operations'})[key])
    await el('[data-desk='+key+']').waitFor()
    if(key==='floor')await el('#desk-view article:has-text("清洗")').waitFor()
  }
  // A different industry can opt in per operation in Studio. Editing
  // the draft leaves the active release and other operations untouched.
  const board=await api('',{name:'控制板失联策略',
    source:await readFile('examples/factory/electronics-line.scm','utf8'),selected:'T1',
    cases:[{id:'T1',title:'控制板',scenario:await readFile('examples/factory/electronics-trial.scm','utf8')}]})
  const openRules=async()=>{
    await page.goto(origin+'/?project='+board.id+'&product=studio')
    await task('behavior')
    await el('.eng-rules summary').first().click()
  }
  await openRules()
  const mode=el('#modal-form [name=reconnect0]')
  assert.equal(await mode.inputValue(),'verified')
  const dispute=el('#modal-form [name=discrepancy0]')
  assert.equal(await dispute.inputValue(),'onsite')
  await dispute.selectOption('hold')
  await mode.selectOption('manual')
  await submit()
  await openRules()
  assert.equal(await mode.inputValue(),'manual')
  assert.equal(await dispute.inputValue(),'hold')
  const publish=await api('/'+board.id+'/active')
  const draft=await api('/'+board.id+'/workspace')
  assert.equal(draft.status.serial,3)
  assert.notEqual(draft.status.manifest.digest,publish.manifest.digest)
  assert.deepEqual(publish.ir.filter(o=>o.device).map(o=>o.device.reconnect),['verified','manual','manual'])
  assert.deepEqual(errors,[])
  console.log('Studio engineering, trial isolation, reconnect policy, operator evidence and live revision passed')
} catch(e) {
  if(page){
    console.error((await page.locator('body').innerText()).slice(-900))
    await page.screenshot({path:'test-results/engineering-failure.png'})
  }
  throw e
} finally {
  await browser?.close()
  lines.close()
  proc.kill()
  await once(proc,'exit',{signal:AbortSignal.timeout(3000)}).catch(()=>{})
  await rm(dir,{recursive:true,force:true})
}
