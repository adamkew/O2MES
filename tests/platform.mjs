// Studio integration from a clean data directory. Chrome drives the same
// controller that serves both reference factories. The platform also drives
// business-app.mjs for generated task forms on controlled production lines.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'

const dir=await mkdtemp(join(tmpdir(),'o2mes-acceptance-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser,page
const issues=[]
try {
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(25000)})
  const origin='http://127.0.0.1:'+JSON.parse(ready).port
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server']})
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(20000)
  page.on('pageerror',e=>issues.push(e.stack))
  const el=s=>page.locator(s)
  const wait=s=>el(s).first().waitFor()
  const click=s=>el(s).click()
  const act=s=>click(`[data-act="${s}"]:visible`)
  const submit=()=>click('#modal-form button[type=submit]')
  const close=()=>click('dialog .tool[data-act=close]')
  const shot=name=>page.screenshot({path:'test-results/'+name+'.png'})
  await mkdir('test-results',{recursive:true})
  await page.goto(origin+'/?project=factory&view=bom')
  await wait('.fac-graph .x6-node')
  assert.equal(await el('#scene option').count(),25)
  await act('project')
  await click('[data-open=smt]')
  await page.waitForURL(url=>url.searchParams.get('project')==='smt')
  await wait('.fac-graph .x6-node')
  assert.equal(await el('#scene option').count(),13)
  assert.equal(await el('.dock').isVisible(),false)
  await act('analysis')
  await wait('#chart canvas')
  await act('fold')
  await wait('#project-name:has-text("SMT")')
  await shot('smt-workspace')
  await click('[data-act=fac-page][data-arg=semantics]')
  await wait('.sem-flow:has-text("SMT-A / 贴片")')
  await click('[data-act=fac-page][data-arg=outcome]')
  const selectScene=async id=>{
    await el('#scene').selectOption(id)
    await page.waitForFunction(id=>document.querySelector('#scene').value===id,id)
  }
  await selectScene('E11')
  await wait('#fac-kpi strong:has-text("隔离 2 台")')
  await selectScene('E01')
  await wait('#fac-kpi strong:has-text("12 / 12")')
  await act('releases')
  const draft=page.waitForResponse(r=>r.url().endsWith('/smt/draft'))
  await act('bump')
  assert.equal((await draft).status(),200)
  await el('dialog').waitFor({state:'hidden'})
  await act('releases')
  await act('confirm-publish')
  await el('input[name=author]').fill('工程师')
  await el('input[name=note]').fill('验证工艺变更')
  await submit()
  await wait('.gate-cases tr[data-pass=true]')
  assert.equal(await el('.gate-cases tr[data-pass=true]').count(),13)
  await wait('dialog details:has-text("建议复核范围")')
  await shot('smt-approval')
  await el('input[name=reviewer]').fill('车间负责人')
  await submit()
  await wait('.release-row:has-text("R2")')
  await close()
  await click('[data-act=mode][data-arg=live]')
  await wait('#studio.live')
  await act('forecast')
  await submit()
  await wait('#forecast-report:has-text("两个方案耗时相同")')
  await el('#forecast-scene').selectOption('E02')
  const plan=el('[name=candidate]')
  await plan.fill((await plan.inputValue()).replace('at 1000000','at 0'))
  await submit()
  // E02 waits for MCU at placement, not at print. The last two boards
  // have already completed 8 s of printing and 2 s of SPI at restock.
  await wait('#forecast-report:has-text("候选提前 6 分 15 秒")')
  assert.deepEqual(await el('#forecast-report meter').evaluateAll(xs=>xs.map(x=>x.value)),[1225000,850000])
  await shot('smt-forecast')
  await close()
  const status=await (await page.request.post(origin+'/api/projects/smt/live',{data:{query:'status'}})).json()
  assert.equal(status.seq,0)
  assert.deepEqual(issues,[])
  console.log('Chrome • precision → SMT • independent review, 13-case release, isolated live forecast passed')
} catch(e){
  if(page){
    console.error(issues, (await page.locator('dialog').innerText().catch(()=>'' )).slice(-360))
    await page.screenshot({path:'test-results/platform-failure.png'})
  }
  throw e
} finally {
  if(browser)await browser.close()
  lines.close()
  proc.kill()
  if(proc.exitCode===null&&proc.signalCode===null)await once(proc,'exit')
  await rm(dir,{recursive:true,force:true})
}
