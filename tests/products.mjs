// Read and write the same project through all three products on an empty, private site.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'o2mes-products-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser,page
try{
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  const origin='http://127.0.0.1:'+JSON.parse(ready).port
  const api=async(path,body)=>{
    const response=await fetch(origin+'/api/projects'+path,body?{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    const data=await response.json()
    assert.ok(response.ok&&data.ok,data.error)
    return data
  }
  await mkdir('test-results',{recursive:true})
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  const errors=[]
  const tab=async()=>{
    const p=await browser.newPage({viewport:{width:1440,height:1000}})
    p.setDefaultTimeout(12000)
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    return p
  }
  page=await tab()
  const el=s=>page.locator(s)
  const desk=el('.desk-root')
  const entry=(id,product)=>origin+'/?project='+id+'&product='+product
  const {openDesk}=await import('./workspace-navigation.mjs')
  const product=async name=>{
    await openDesk(page,name)
    await el('.desk-root[data-product='+name+']').waitFor()
  }
  const shot=(name,p=page)=>p.screenshot({path:'test-results/product-'+name+'.png'})
  const area=name=>el('[data-domain='+name+']').click()
  const select=id=>el('#ops-role').selectOption(id)
  const work=async(role,domain)=>{
    await el(`.ops-workspace[data-role="${role}"][data-area="${domain}"]`).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('role'),role)
  }
  const has=text=>desk.getByText(text,{exact:false}).filter({visible:true}).first().waitFor()
  const action=key=>desk.locator(`[data-task=ops-task][data-arg="${key}"]`)
  const field=key=>el('#modal-form [name='+key+']')
  const submit=async(fields={})=>{
    for(const [key,value] of Object.entries(fields))await field(key).fill(value)
    await el('#modal-form button[type=submit]').click()
    await el('#modal-form').waitFor({state:'hidden'})
  }
  const identity=async(p,active,seq)=>{
    const root=p.locator('.desk-root[data-mode=live][data-seq="'+seq+'"]')
    await root.waitFor()
    assert.equal(await root.getAttribute('data-digest'),active.manifest.digest)
    assert.equal(await root.getAttribute('data-revision'),String(active.revision))
  }
  for(const id of ['factory','smt']){
    const active=await api('/'+id+'/active')
    const live=()=>api('/'+id+'/live',{query:'status'})
    const initial=await live()
    await page.goto(entry(id,'studio'))
    await desk.locator('[data-task=schema]').waitFor()
    assert.equal(await desk.getAttribute('data-digest'),active.manifest.digest)
    assert.equal(await el('#desks [data-product]').count(),3)
    if(id==='factory')await shot('studio')
    await product('runtime')
    await identity(page,active,initial.seq)
    await product('operations')
    await work('operator','production')
    await identity(page,active,initial.seq)
    assert.equal(await el('#ops-role option').count(),8)
    assert.equal(await el('[data-domain]').count(),4)
    await desk.locator('[data-ops-role=planner]').click()
    await work('planner','production')
    await action('schedule-job').waitFor()
    await select('operator')
    for(const [role,domain] of [['inspector','quality'],['warehouse','inventory'],['maintenance','maintenance']]){
      await area(domain)
      await select(role)
      await work(role,domain)
    }
    await page.reload()
    await work('maintenance','maintenance')
    assert.equal((await live()).seq,initial.seq)
    await page.goto(entry(id,'operations')+'&role=constructor&area=__proto__')
    await work('operator','production')
    // Both reference factories start with an empty ERP schedule. Enter a
    // real order in this private journal and follow it across product views.
    const job='DEMO-'+id
    await desk.locator('[data-ops-role=planner]').click()
    await action('schedule-job').click()
    await field('recipe').selectOption(id==='factory'?'法兰-A':'SMT-A')
    await submit({job,qty:'10'})
    await desk.locator('tr').filter({hasText:job}).filter({hasText:'待投放'}).waitFor()
    await select('leader')
    await action('release-job').click()
    await submit()
    await action('release-job').waitFor({state:'detached'})
    await select('operator')
    const launched=await live()
    assert.equal(launched.operations.jobs[0].id,job)
    assert.equal(launched.operations.indicators.production.jobs,1)
    assert.ok(launched.seq>initial.seq&&launched.wip.length>0)
    await identity(page,active,launched.seq)
    await desk.locator('[data-task=desk][data-arg=runtime]').click()
    await identity(page,active,launched.seq)
    assert.equal(await desk.getAttribute('data-product'),'runtime')
    assert.equal((await live()).seq,launched.seq)
  }
  const fixture=name=>readFile('tests/fixtures/operations/'+name+'.scm','utf8')
  const {id}=await api('',{name:'跨岗位生产验收',source:await fixture('cell'),selected:'shift',
    cases:[{id:'shift',title:'盘点与验收',scenario:await fixture('shift')}]})
  const active=await api('/'+id+'/active')
  const live=()=>api('/'+id+'/live',{query:'status'})
  const runtime=await tab()
  await runtime.goto(entry(id,'runtime'))
  await identity(runtime,active,(await live()).seq)
  const shadow=await tab()
  await shadow.goto(entry(id,'runtime')+'&shadow=live')
  const bench=shadow.locator('#shadow-bench')
  const shadowAt=n=>bench.locator('.shadow-stats > div:first-child b:text-is("'+n+'")').waitFor()
  await shadowAt(0)
  await page.goto(entry(id,'operations')+'&area=inventory')
  await work('warehouse','inventory')
  await action('count-stock').click()
  await submit({qty:'11'})
  await has('待复核')
  const counted=(await live()).seq
  await shadowAt(counted)
  await bench.locator('[data-v=follow]').click()
  await action('reconcile').click()
  await submit({reason:'复点短少一件'})
  await has('已调整')
  await area('maintenance')
  await action('open-repair').click()
  await submit({order:'R-UI',reason:'例行检查'})
  await action('start-repair').click()
  await submit()
  await action('finish-repair').click()
  await submit({proof:'检查完成'})
  await has('待验收')
  assert.equal(await action('verify-repair').count(),0)
  await select('inspector')
  await work('inspector','maintenance')
  await action('verify-repair').click()
  assert.equal(await field('result').inputValue(),'')
  await field('result').selectOption('pass')
  await submit({reason:'独立验收'})
  await has('验收通过')
  await area('production')
  await select('planner')
  await action('resize-job').waitFor()
  await select('leader')
  assert.equal(await action('resize-job').count(),0)
  await action('release-job').click()
  await field('job').selectOption('J1')
  await submit()
  await select('operator')
  const dispatch=()=>desk.locator('[data-task=dispatch-info]').click()
  await dispatch()
  await submit()
  await area('quality')
  await select('inspector')
  await dispatch()
  await submit({reading:'10001'})
  await has('10001 um')
  await dispatch()
  await submit({reason:'尺寸合格'})
  await has('放行')
  await select('supervisor')
  await area('production')
  await has('已完成')
  await el('#notice').waitFor({state:'hidden'})
  assert.equal(await desk.locator('[data-task=ops-task]').count(),0)
  await shot('operations')
  const state=await live()
  assert.equal(state.operations.jobs.find(j=>j.id==='J1').phase,'completed')
  assert.equal(state.operations.repairs[0].phase,'closed')
  assert.equal(state.operations.counts[0].phase,'adjusted')
  assert.equal(state.operations.measurements[0].value,10001)
  assert.equal(state.operations.indicators.quality.decisions,1)
  assert.equal(state.operations.indicators.production.completed,1)
  await identity(runtime,active,state.seq)
  await identity(page,active,state.seq)
  // A paused observer keeps the count snapshot through all four workspaces.
  // This fixture records a disposition without an execution-standard rule.
  assert.ok(state.seq>counted)
  await shadowAt(counted)
  await bench.locator('[data-v=follow]').click()
  await shadowAt(state.seq)
  await bench.locator('[data-panel=compare]').click()
  const proof=bench.locator('#sv-proofs')
  await proof.waitFor()
  const evidence=await proof.innerText()
  assert.ok(evidence.includes(active.manifest.digest))
  assert.match(evidence,/生产完工 1 单/)
  assert.match(evidence,/质量处置 1 次/)
  assert.match(evidence,/库存待复核 0 笔/)
  assert.match(evidence,/维修闭环 1 单/)
  assert.match(evidence,/按工序检验标准核对 0 次质量处置/)
  await bench.locator('[data-panel=replay]').click()
  await bench.locator('[data-v=audit]').click()
  await bench.locator('#sv-verified:has-text("已核对前 '+state.seq+' 条事件")').waitFor()
  assert.deepEqual(await live(),state)
  await shadow.close()
  await runtime.locator('.desk-root').getByText('J1',{exact:false}).first().waitFor()
  const pick=runtime.locator('#runtime-job')
  await pick.selectOption('J2')
  await runtime.locator('.job-history[data-job="J2"]').waitFor()
  assert.equal(await runtime.locator('.job-history tbody tr').count(),0)
  assert.doesNotMatch(await runtime.locator('.job-history').innerText(),/10001/)
  await runtime.locator('[data-tab-name=history]').click()
  assert.equal(await runtime.locator('[data-pick=job]').inputValue(),'J2')
  await runtime.reload()
  await runtime.locator('.job-history[data-job="J2"]').waitFor()
  await pick.selectOption('J1')
  await runtime.locator('.job-history[data-job="J1"]:has-text("10001")').waitFor()
  await shot('runtime',runtime)
  await select('manager')
  await work('manager','production')
  assert.equal(await desk.locator('table,[data-task=ops-task],[data-task=dispatch-info]').count(),0)
  assert.equal(await desk.locator('.desk-stats').count(),4)
  const metrics=await desk.locator('.desk-stats b').allTextContents()
  assert.deepEqual(metrics.map(Number),[2,1,0,0,1,0,1,0,2,0,0,0,0,0,1,0])
  await page.setViewportSize({width:1024,height:768})
  await shot('manager')
  assert.ok(await el('#desk-view').evaluate(x=>x.scrollWidth<=x.clientWidth))
  assert.equal((await live()).seq,state.seq)
  assert.deepEqual(errors,[])
  console.log('Studio, Runtime and Operations passed on precision and SMT. Eight roles, four areas, independent repair verification, live receipts and cross-tab event parity passed.')
}catch(e){
  if(page){
    console.error((await page.locator('body').innerText()).slice(-720))
    await page.screenshot({path:'test-results/products-failure.png'})
  }
  throw e
}finally{
  await browser?.close()
  lines.close()
  if(proc.exitCode===null&&proc.signalCode===null){
    const stopped=once(proc,'exit')
    proc.kill()
    const fallback=setTimeout(()=>proc.kill('SIGKILL'),3000)
    await stopped
    clearTimeout(fallback)
  }
  await rm(dir,{recursive:true,force:true})
}
