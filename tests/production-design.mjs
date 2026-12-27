// Studio integration from a clean data directory. Chrome drives the same
// controller that serves both factories, including the generated task form.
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
  page.setDefaultTimeout(45000)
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
  const field=key=>el('#modal-form [name="'+key+'"]')
  const select=(key,value)=>field(key).selectOption(value)
  const fill=(key,value)=>field(key).fill(String(value))
  const post=async run=>{
    const done=page.waitForResponse(r=>r.url().endsWith('/draft')&&r.request().method()==='POST')
    await run()
    const draft=await (await done).json()
    assert.equal(draft.ok,true,draft.error)
    await el('dialog').waitFor({state:'hidden'})
  }
  // A predecessor's secondary line may also mention this destination.
  const op=(step,route='')=>click('#fac-route button[data-act=factory-op]'+(route?'[data-recipe="'+route+'"]':'')+':has(b:has-text(". '+step+' ·"))')
  const product=sku=>click('.fac-graph .x6-node:has-text("'+sku+'")')
  const workspace=async()=>await (await page.request.get(origin+'/api/projects/factory/workspace')).json()
  // Same output and step, two routes: a new license must not leak to the sibling.
  await product('SHAFT')
  await act('quality-design')
  const scopes=await field('scope').locator('option').allTextContents()
  assert.ok(scopes.some(s=>s.endsWith('SHAFT / 轴-A / 轴终检')))
  await select('scope',{label:scopes.find(s=>s.endsWith('SHAFT / 轴-B / 轴终检'))})
  await fill('characteristic','端差B');await fill('unit','um');await fill('hi',18)
  await post(submit)
  const quality=(await workspace()).model.executions[0]
  assert.deepEqual(quality.scopes.at(-1),{standard:'端差B',part:'SHAFT',recipe:'轴-B',step:'轴终检'})
  assert.deepEqual(quality.standards.at(-1).files,[])
  for(const route of ['轴-A','轴-B']){
    await product('SHAFT');await op('轴终检',route)
    assert.deepEqual(await field('standard').locator('option').allTextContents(),route==='轴-A'?['ShaftOD']:['ShaftOD','端差B'])
    assert.equal(await page.getByText('同时检验 端差B').count(),Number(route==='轴-B'))
    await close()
  }
  await post(()=>el('#scene').selectOption('O01'))
  await product('FLANGE')
  await op('法兰终检')
  assert.deepEqual(await field('standard').locator('option').allTextContents(),['HoleDiameter'])
  await select('sampling','all')
  await select('coupling','linked')
  await post(submit)
  const first=await workspace()
  assert.equal(first.status.execution.measurements.length,10)
  assert.deepEqual(first.status.execution.measurements.map(m=>m.piece),[1,2,3,4,5,6,7,8,9,10])
  await product('FLANGE')
  await op('钻孔')
  await fill('tolerance',12)
  await select('splitMode','auto')
  await fill('capacity',5)
  await post(submit)
  const second=await workspace()
  assert.equal(second.status.operations.jobs.find(j=>j.id==='MO-OP').good,10)
  const drilling=second.status.operations.jobs.find(j=>j.id==='MO-OP').resource_actuals.filter(a=>a.step==='钻孔')
  assert.deepEqual(drilling.map(a=>[a.machine,a.qty]),[['MC-1',5],['MC-1',5]])
  const limits=second.status.ir.find(op=>op.op==='法兰终检').control.standard
  assert.deepEqual([limits.lower,limits.upper],[9988,10012])
  await product('FLANGE')
  await op('法兰终检')
  await shot('mde-quality-plan')
  await close()
  await el('#search').fill('P08')
  await click('#assets [data-act=asset]:has-text("P08")')
  await act('resource-design')
  await fill('copyId','P99')
  await fill('realId','E-P99')
  await fill('identity','检验乙')
  await fill('copyCert','C-P99')
  await post(submit)
  const after=await workspace()
  assert.ok(after.status.ir.find(o=>o.op==='法兰终检').semantic.candidates.some(c=>c.accepted&&c.asset==='P99'))
  await el('#search').fill('')
  await product('TA-001')
  await act('route-policy')
  await select('terminal','any')
  await el('.plan-step:has(b:has-text("包装")) input').check()
  // An incomplete edit must not remove a second step on retry.
  await select('copy0','总装')
  await submit()
  await wait('#problem:has-text("请填写新工序名称")')
  await select('copy0','')
  await post(submit)
  const result=await workspace()
  assert.equal(result.model.recipes.find(x=>x.part==='TA-001').steps.at(-1).kind,'test')
  await product('TA-001')
  await op('总装')
  await select('slot0','质检员')
  await post(submit)
  const edited=await workspace()
  assert.ok(edited.status.ir.find(x=>x.op==='总装').requires.includes('质检员'))
  await page.reload()
  await wait('.fac-graph .x6-node')
  assert.equal((await workspace()).source,edited.source)
  // The design draft cannot affect an order bound to the active release.
  const endpoint=origin+'/api/projects/factory/live'
  let seq=0
  async function send(...command){
    const data={revision:1,id:'fixture-'+(++seq),command}
    const out=await (await page.request.post(endpoint,{data})).json()
    assert.equal(out.ok,true,out.error)
    return out
  }
  let receipt=await send('order','LIVE-Q','FLANGE',10,10,4102444800000)
  let token
  for(const expected of ['钢板下料','铣端面','钻孔','法兰终检']){
    const [dispatch]=receipt.dispatches
    assert.equal(dispatch[2],expected)
    token=dispatch[1]
    if(['钻孔','铣端面'].includes(expected)){
      await send('ack',token)
      await send('begin-work',token)
    }
    receipt=await send('finish-work',token)
  }
  await click('[data-act=mode][data-arg=live]')
  const inspect=()=>click('#fac-active button:has-text("法兰终检")')
  await inspect()
  await fill('value',10002)
  await fill('failed',0)
  await fill('ref','ORIGINAL')
  await submit()
  await el('dialog').waitFor({state:'hidden'})
  await inspect()
  await wait('dialog:has-text("ORIGINAL")')
  await send('reading',token,'HoleDiameter',1,10000,'um','CMM-1','P08',0,'UPDATED','ORIGINAL')
  await fill('reason','放行')
  await submit()
  await wait('#problem:has-text("变化")')
  await close()
  await wait('#fac-active button:has-text("法兰终检")')
  // Reload restores ?source=live. The draft graph is only transient and
  // need not be painted before the active inspection is restored.
  await page.waitForURL(url=>url.searchParams.get('source')==='live')
  await page.reload()
  await wait('#studio.live #fac-active button:has-text("法兰终检")')
  await inspect()
  await wait('dialog:has-text("UPDATED")')
  await fill('reason','复核完毕')
  const seen=[]
  await page.route(endpoint,async route=>{
    const payload=route.request().postDataJSON()
    if(payload?.command?.[0]==='signal'){
      seen.push(payload.id)
      if(seen.length===1){
        const committed=await route.fetch()
        assert.equal((await committed.json()).ok,true)
        return route.abort()
      }
    }
    await route.continue()
  })
  await submit()
  await wait('dialog:has-text("核对未决操作")')
  await submit()
  await el('dialog').waitFor({state:'hidden'})
  assert.equal(seen.length,2)
  assert.equal(seen[0],seen[1])
  const liveResult=await (await page.request.post(endpoint,{data:{query:'result'}})).json()
  assert.equal(liveResult.orders.find(o=>o.id==='LIVE-Q').good,10)
  assert.deepEqual(liveResult.execution.decisions.map(d=>d.reference),['UPDATED'])
  // The same editor must resolve another plant's characteristic, gauge
  // and per-unit identity without sharing the previous factory's draft.
  await page.goto(origin+'/?project=smt&view=bom')
  await wait('.fac-graph .x6-node')
  await product('CTRL-1')
  await op('FCT','BOX-A')
  assert.deepEqual(await field('standard').locator('option').allTextContents(),['Output'])
  await select('sampling','all')
  await post(submit)
  const smt=await (await page.request.get(origin+'/api/projects/smt/workspace')).json()
  const output=smt.status.execution.measurements.filter(m=>m.characteristic==='Output')
  assert.equal(output.length,12)
  assert.ok(output.every(m=>m.piece===1&&m.value===5000&&m.unit==='mV'))
  assert.equal(smt.status.serial,12)
  assert.equal((await workspace()).source,edited.source)
  assert.deepEqual(issues,[])
  console.log('Studio production design: scoped standards, all 10 parts, linked tolerance, capacity 5, second inspector, remove pack, multi-role, reload, lost receipt and SMT per-unit FCT passed')
} catch(e){
  if(page){
    console.error(issues, (await page.locator('dialog').innerText().catch(()=>'' )).slice(-360))
    await page.screenshot({path:'test-results/design-failure.png'})
  }
  throw e
} finally {
  if(browser)await browser.close()
  lines.close()
  proc.kill()
  if(proc.exitCode===null&&proc.signalCode===null)await once(proc,'exit')
  await rm(dir,{recursive:true,force:true})
}
