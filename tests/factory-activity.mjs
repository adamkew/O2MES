// Live here is a new local SQLite journal. This test has no device port.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'o2mes-visits-'))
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
  const source=await readFile('examples/factory/transfer-cell.scm','utf8')
  const scenario=await readFile('examples/factory/transfer-shift.scm','utf8')
  const {id}=await api('',{name:'板件加工',source,selected:'T1',cases:[{id:'T1',title:'共享搬运',scenario}]})
  const sample=await api('/'+id+'/workspace')
  assert.equal(sample.schema.version,24)
  assert.equal(sample.status.activity.deliveries,4)
  assert.equal(sample.status.serial,6)
  assert.equal(sample.status.activity.closed,8)
  const live=()=>api('/'+id+'/live',{query:'status'})
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  const errors=[]
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.on('pageerror',e=>errors.push(e.stack))
  page.setDefaultTimeout(12000)
  const el=s=>page.locator(s)
  const click=s=>el(s).click()
  const submit=async()=>{
    await click('#modal-form button[type=submit]')
    await el('dialog[open]').waitFor({state:'hidden'})
  }
  const openStep=()=>click('#fac-active button:has-text("剪切")')
  await page.goto(origin+'/?project='+id+'&view=bom')
  await el('.fac-graph .x6-node').first().waitFor()
  await click('[data-act=mode][data-arg=live]:visible')
  await click('[data-act=primary]:has-text("下达订单")')
  await el('[name=order]').fill('A-01')
  await el('[name=sku]').selectOption('A')
  await submit()
  for (const stage of ['begin','end']){
    await openStep()
    await click('[data-act=record-unit]')
    await el('[name=unit]').fill('S1')
    await el('[name=stage]').selectOption(stage)
    await el('[name=proof]').fill('proof-'+stage)
    await submit()
  }
  await openStep()
  await click('[data-act=release-resource]')
  await el('[name=proof]').fill('release-1')
  await submit()
  await el('#fac-active button:has-text("已释放")').first().waitFor()
  const w=await live()
  assert.equal(w.activity.visiting,1)
  assert.equal(w.activity.occupied,0)
  assert.equal(w.runs[0].visits[0].done,1)
  await openStep()
  await submit()
  await el('#fac-active button').waitFor({state:'detached'})
  const moved=await live()
  assert.equal(moved.activity.moving,1)
  assert.equal(moved.activity.closed,1)
  assert.deepEqual(errors,[])
  console.log('Shared vehicle, release before report and unit evidence passed in Studio')
} catch(e) {
  if(page) console.error(await page.locator('dialog[open],#problem').allTextContents())
  throw e
} finally {
  await browser?.close()
  lines.close()
  proc.kill()
  await once(proc,'exit',{signal:AbortSignal.timeout(3000)}).catch(()=>{})
  await rm(dir,{recursive:true,force:true})
}
