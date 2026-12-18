// Studio integration from a clean data directory. Chrome drives the same
// controller that serves both factories, including the generated task form.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {travelFraction} from '../web/geometry.js'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'

const dir=await mkdtemp(join(tmpdir(),'o2mes-space-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser,page
const issues=[]
try {
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(25000)})
  const origin='http://127.0.0.1:'+JSON.parse(ready).port
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server','--enable-unsafe-swiftshader','--enable-precise-memory-info']})
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(10000)
  page.on('console',m=>{if(['error','warning'].includes(m.type()))console.log(m.text().slice(0,300))})
  page.on('pageerror',e=>issues.push(e.stack))
  const el=s=>page.locator(s)
  const wait=s=>el(s).first().waitFor()
  const click=s=>el(s).click()
  const act=s=>click(`[data-act="${s}"]:visible`)
  const app=s=>click(`[data-app="${s}"]`)
  const submit=()=>click('#modal-form button[type=submit]')
  const close=()=>click('dialog .tool[data-act=close]')
  const shot=name=>page.screenshot({path:'test-results/'+name+'.png'})
  await mkdir('test-results',{recursive:true})
  const check=n=>!process.argv[2]||Number(process.argv[2])===n
  const open=async id=>{
    await page.goto(origin+'/?project='+id)
    await wait('.fac-graph .x6-node')
  }
  const choose=(a,k)=>click(`[data-act="${a}"][data-arg="${k}"]:visible`)
  if(check(0))for(const id of ['factory','smt']){
    await open(id)
    assert.ok(!await el('.dock').isVisible())
    await act('analysis')
    await wait('#chart canvas')
    await act('expand')
    assert.ok(!await el('.upper').isVisible())
    await act('fold')
    assert.ok(!await el('.dock').isVisible())
    await choose('mode','sim')
    await wait('#studio.sim #factory-progress')
    assert.ok(!await el('#results').isVisible())
    await choose('tab','events')
    await wait('#table tbody tr')
    await act('fold')
    await choose('mode','live')
    await wait('#studio.live #live-footer')
    assert.ok(!await el('.player').isVisible())
    assert.ok(!await el('#results').isVisible())
    console.log(id,'P0 drawer, fullscreen, simulation, live OK')
  }
  const read=async(id,path='/workspace',data)=>{
    const r=await page.request.fetch(origin+'/api/projects/'+id+path,{method:data?'POST':'GET',data})
    const body=await r.json()
    assert.ok(body.ok,body.error)
    return body
  }
  const plants=[['factory',13,'SAW-1'],['smt',12,'PRINT-1']]
  if(check(1))for(const [id,n] of plants){
    const base=await read(id)
    await open(id)
    await choose('fac-page','layout')
    assert.equal(await el('g[data-node]').count(),n+3)
    await click('#space-edit')
    await el('input[name=x]').fill('0')
    await submit()
    await wait('#problem:has-text("布局越界")')
    await el('input[name=x]').fill('5800')
    await submit()
    await wait('#space-inspect:has-text("5800,")')
    assert.equal((await read(id)).model.layouts[0].machines[0].x,5800)
    await act('undo')
    await wait('#space-inspect:has-text("5850,")')
    assert.equal((await read(id)).source,base.source)
    console.log(id,'P1 layout draft, reject out of bounds and undo OK')
  }
  if(check(2))for(const [id,n,first] of plants){
    await open(id)
    await choose('fac-page','layout')
    await click('#space-toggle')
    await wait('.space-gpu canvas[data-glb="1"][data-instances]')
    assert.ok(+await el('.space-gpu canvas').getAttribute('data-instances')>100)
    assert.equal(await el('.space-tag').count(),n+3)
    await click('[data-view=top]')
    await click('[data-pick="1"]')
    assert.ok(!(await el('#space-inspect h3').innerText()).includes(first))
    await click('[data-view=iso]')
    await shot(id+'-layout')
    await click('#space-toggle')
    await wait('g[data-node="0"]')
    console.log(id,'P2 WebGL2, GLB and pick OK')
  }
  const seek=ms=>el('#scrub').evaluate((input,t)=>{input.value=t;input.dispatchEvent(new Event('input'))},ms)
  const at=async seq=>wait('.space-gpu canvas[data-seq="'+seq+'"]')
  if(check(3))for(const [id] of plants){
    const run=await read(id)
    for(const f of run.frames){
      assert.equal(f.scene.seq,f.seq)
      assert.equal(f.scene.lots.length,f.wip_count)
      assert.deepEqual([...new Set(f.scene.lots.map(l=>l.token).filter(Boolean))].sort(),[...f.tokens].sort())
    }
    const t=id==='factory'?24000000:Math.floor(run.status.time_ms*.6)
    const key=run.frames.findLast(f=>f.time_ms<=t)
    await page.goto(origin+'/?project='+id+'&view=scene')
    await wait('#studio.sim #factory-progress')
    await wait('.space-gpu canvas[data-glb="1"]')
    await act('reset')
    await seek(t)
    await at(key.seq)
    await shot(id+'-scene')
    await el('.space-tag.running').first().click()
    await act('scene-asset')
    await wait('dialog:has-text("派工 #")')
    await close()
    await click('#space-lots')
    assert.equal(await el('[data-lot]').count(),key.wip_count)
    if(id==='factory')assert.deepEqual([key.seq,key.serial,key.wip_count,await el('.space-tag.running').count()],[1465,10,14,4])
    const digest=await el('.space-labels').innerText()
    await act('end')
    await at(run.status.seq)
    assert.equal(await el('[data-lot]').count(),0)
    assert.equal(await el('#factory-progress strong').first().innerText(),id==='factory'?'100':'12')
    await seek(t)
    await at(key.seq)
    assert.equal(await el('.space-labels').innerText(),digest)
    console.log(id,'P3 reversible frame',key.seq,key.wip_count,'WIP')
  }
  if(check(4))for(const [id,,machine] of plants){
    await open(id)
    await act('primary')
    await wait('#status:has-text("仿真记录")')
    await act('end')
    await at((await read(id)).status.seq)
    const digest=await el('.space-labels').innerText()
    await choose('mode','history')
    await act('open-run')
    await wait('#studio.history')
    await act('end')
    const w=await read(id)
    await at(w.status.seq)
    assert.equal(await el('.space-labels').innerText(),digest)
    await choose('mode','live')
    await wait('#studio.live')
    await at(0)
    const command=(verb,key)=>read(id,'/live',{id:key,revision:1,command:[verb,machine]})
    const fault=await command('fault','test-fault')
    await at(fault.last)
    await wait('.space-tag.down:has-text("'+machine+'")')
    const failed=await read(id,'/live',{query:'result'})
    assert.equal((await command('fault','test-fault')).duplicate,true)
    const restart=await command('restore','test-restore')
    await at(restart.last)
    assert.equal(await el('.space-tag.down').count(),0)
    // Observe real requests from a second client through Studio's poller.
    const issue=(key,...command)=>read(id,'/live',{id:key,revision:1,command})
    if(id==='factory'){
      await issue('test-receipt','receive','CU-02','TUBE',21)
      await issue('test-order','order','LIVE','TA-001',100,10,4102444800000)
    }else{
      await issue('test-order','schedule-job','ERP','PILOT','CTRL-1','台',1,10,0,4102444800000,'BOX-A')
      await issue('test-release','release-job','PILOT')
    }
    const released=await read(id,'/live',{query:'result'})
    assert.ok(released.runs.length)
    await at(released.seq)
    await click('#space-lots')
    assert.equal(await el('[data-lot]').count(),released.wip.length)
    const liveDigest=await el('.space-labels').innerText()
    const archive=await read(id,'/releases/1')
    assert.deepEqual(archive.frames.at(-1).scene,released.scene)
    assert.deepEqual(archive.frames[0].scene,failed.scene)
    await choose('mode','history')
    await choose('archive',1)
    await wait('#studio.history')
    await act('reset')
    await at(fault.last)
    await wait('.space-tag.down:has-text("'+machine+'")')
    await act('end')
    await at(released.seq)
    assert.equal(await el('.space-labels').innerText(),liveDigest)
    assert.equal(await el('.space-tag.down').count(),0)
    assert.deepEqual((await read(id,'/live',{query:'result'})).events,archive.events)
    console.log(id,'P4 archived simulation, live fault+dedup, restore, production replay OK')
  }
  if(check(5))for(const [id] of plants){
    await open(id)
    const base=await read(id)
    await choose('fac-page','layout')
    await click('#space-lanes')
    await el('[name=on0]').selectOption('on')
    await submit()
    await wait('#notice:has-text("草稿已保存")')
    const w=await read(id)
    const moves=k=>w.events.filter(x=>x.event[0]===k)
    assert.ok(moves('departed').length)
    assert.equal(moves('departed').length,moves('arrived').length)
    assert.equal(w.status.serial,base.status.serial)
    const t=moves('departed')[0].time_ms
    await choose('mode','sim')
    await act('reset')
    await seek(t)
    await wait('#space-traffic:has-text("在途 1")')
    await click('#space-lots')
    await wait('[data-lot]:has-text("在途")')
    await seek(moves('arrived')[0].time_ms)
    assert.equal(await el('[data-lot]:has-text("在途")').count(),0)
    console.log(id,'P5',moves('arrived').length,'transfers, finish',w.status.time_ms,'vs',base.status.time_ms)
    await choose('mode','model')
    await act('undo')
    await wait('button[data-act=undo]:disabled')
    assert.equal((await read(id)).source,base.source)
  }
  const switchScene=async name=>{
    await el('#scene').selectOption(name)
    await page.waitForFunction(id=>document.querySelector('#scene').value===id,name)
  }
  if(check(6))for(const [id,scenario,source,count,n] of [['factory','S18','ST-02',50,14],['smt','E11','REEL-A',2,3]]){
    await open(id)
    await switchScene(scenario)
    await choose('fac-page','trace')
    await el('#fac-query').fill('UNKNOWN-LOT')
    await act('assembly')
    await wait('.empty:has-text("没有匹配此编号")')
    await click('.empty [data-act=fac-page]')
    await el('#fac-query').fill(source.toLowerCase())
    await act('assembly')
    await wait('.space-gpu canvas[data-glb]')
    await wait('#space-inspect:has-text("'+source+'")')
    // The scene's first frame is scheduled after the GLB becomes available.
    await wait('.space-tag')
    assert.equal(await el('.space-tag').count(),n)
    await el('#notice').waitFor({state:'hidden'})
    await shot(id+'-assembly')
    await click('#prior-slot')
    assert.equal(await el('#next-slot').isEnabled(),true)
    await click('#next-slot')
    await click('#assembly-mode')
    await wait('#impact-count:has-text("关联 '+count+' 个序列号")')
    await wait('.space-tag.hit')
    await shot(id+'-recall')
    await el('[data-sn]').first().click()
    await wait('#assembly-guide')
    if(id==='smt'){
      await click('.btn[data-act=fac-page][data-arg=trace]')
      await switchScene('E10')
      await act('assembly')
      await click('[data-slot="2"]')
      await wait('#space-inspect:has-text("WIRE-A → WIRE-B"):has-text("FCT-RMA")')
    }
    console.log(id,'P6 assembly, slots, origins, affected serials',count)
    await choose('fac-page','bom')
    await switchScene(id==='smt'?'E01':'S01')
  }
  if(check(7))for(const [id] of plants){
    const snapshot=async()=>{
      const {generation,source,scenario}=await read(id)
      return {generation,source,scenario,runs:await read(id,'/runs'),live:(await read(id,'/live',{query:'result'})).events}
    }
    await open(id)
    const before=await snapshot()
    await choose('mode','sim')
    await act('compare-plans')
    const field=k=>el('#modal-form [name="'+k+'"]')
    const add=async n=>{
      await submit()
      await wait('[data-plan="'+n+'"],#problem:not(:empty)')
      assert.equal(await el('#problem').innerText(),'')
    }
    await field('lane').selectOption('0')
    const x=+await field('x').inputValue()
    await field('x').fill('0')
    await submit()
    await wait('#problem:has-text("布局越界")')
    await field('x').fill(String(x))
    await add(1)
    const trips=id==='factory'?15:12
    const length=id==='factory'?7800:3900
    assert.equal(+await el('[data-plan="1"]').getAttribute('data-mm'),trips*length)
    assert.equal(await el('[data-plan="1"]').getAttribute('data-delta'),id==='factory'?'770000':'0')
    await field('x').fill(String(x-500))
    await add(2)
    assert.equal(+await el('[data-plan="2"]').getAttribute('data-mm'),trips*(length-500))
    await field('lane').selectOption('')
    await field('resource').selectOption('0')
    await add(3)
    await field('resource').selectOption('')
    await field('op').selectOption('0')
    const cycle=+await field('cycle').inputValue()
    await field('cycle').fill(String(cycle*3))
    await add(4)
    await click('[data-plan="4"] summary')
    await wait('[data-plan="4"] details:has-text("首个事件分歧")')
    const deltas=await el('[data-plan]').evaluateAll(rows=>rows.map(x=>+x.dataset.delta))
    assert.deepEqual(deltas,id==='factory'?[0,770000,770000,70000,200000]:[0,0,0,599000,44000])
    console.log(id,'P7 delivery deltas ms',deltas)
    await el('#plan-grid').evaluate(g=>g.parentElement.scrollTop=0)
    await shot(id+'-plans')
    await click('[data-remove="4"]')
    assert.equal(await el('[data-plan]').count(),4)
    await close()
    assert.deepEqual(await snapshot(),before)
  }
  // A freshly derived project has neither a known project ID nor geometry.
  // Verify that the same editor, GPU, playback and live projector still work.
  if(check(4)){
    const routes=await read('default','/routes')
    const route=routes.routes[0]
    const init=await page.request.post(origin+'/api/projects',{data:{
      name:'新建试制单元',derive:{project:'default',expected:routes.generation,route:route.id,
        material:'RAW',product:'AXLE',usage:2,quantity:2,inspection:'last',rework:route.steps[0].id,limit:1}
    }})
    const project=await init.json()
    assert.ok(project.ok,project.error)
    const id=project.id,run=await read(id)
    assert.equal(run.model.layouts.length,0)
    await open(id)
    await choose('fac-page','layout')
    await wait('.space-bar:has-text("自动排布")')
    const n=await el('g[data-node]').count()
    assert.ok(n>=4)
    await click('#space-toggle')
    await wait('.space-gpu canvas[data-glb="1"][data-instances]')
    // The scene's first frame is scheduled after the GLB becomes available.
    await wait('.space-tag')
    assert.equal(await el('.space-tag').count(),n)
    await click('#space-lanes')
    await click('#add-lane')
    await el('[name=key0]').fill('TRANSFER')
    await submit()
    await wait('#notice:has-text("草稿已保存"),#problem:not(:empty)')
    const saved=await read(id)
    assert.equal(saved.model.layouts[0]?.lanes[0]?.id,'TRANSFER')
    assert.ok(saved.events.some(e=>e.event[0]==='arrived'))
    await act('undo')
    await wait('button[data-act=undo]:disabled')
    assert.equal((await read(id)).source,run.source)
    await act('primary')
    await wait('#studio.sim')
    await act('end')
    await at(run.status.seq)
    assert.equal(await el('#factory-progress strong').first().innerText(),'2')
    const final=await el('.space-labels').innerText()
    await choose('mode','history')
    await act('open-run')
    await wait('#studio.history')
    await act('end')
    await at(run.status.seq)
    assert.equal(await el('.space-labels').innerText(),final)
    await choose('mode','live')
    await at(0)
    await read(id,'/live',{id:'in',revision:1,command:['receive','RAW-1','RAW',4]})
    const order=await read(id,'/live',{id:'go',revision:1,command:['order','WO-1','AXLE',2,10,4102444800000]})
    assert.ok(order.dispatches.length>0)
    await at(order.last)
    await click('#space-lots')
    assert.equal(await el('[data-lot]').count(),(await read(id,'/live',{query:'result'})).wip.length)
    console.log('P4 derived project from route, automatic layout',n,'objects, simulation, archive, live OK')
  }
  if(check(5)){
    const source=await readFile('examples/factory/transfer-cell.scm','utf8')
    const scenario=await readFile('examples/factory/transfer-shift.scm','utf8')
    const init=await page.request.post(origin+'/api/projects',{data:{name:'共享车辆试验',source,
      cases:[{id:'cell',title:'共享车辆',scenario}],selected:'cell'}})
    const {id,ok,error}=await init.json()
    assert.ok(ok,error)
    const run=await read(id)
    const t=run.events.find(e=>e.event[0]==='transfer-loaded').time_ms
    await page.goto(origin+'/?project='+id+'&view=scene')
    await wait('#studio.sim #factory-progress')
    await act('reset')
    await seek(t)
    await at(run.frames.findLast(f=>f.time_ms<=t).seq)
    await wait('.space-tag.running:has-text("搬运车1"):has-text("在途")')
    await click('.space-tag:has-text("搬运车1")')
    await wait('.space-details:has-text("测量站")')
    await act('scene-asset')
    await wait('dialog:has-text("搬运车1"):has-text("搬运 @")')
    await close()
    await click('#space-switch')
    await wait('.unit.working[data-machine="搬运车1"]:has-text("在途")')
    await act('end')
    assert.equal(await el('.unit.working').count(),0)
    const pause=await read(id,'/preview',{source,scenario:`(scenario
      (at 0 "order" (order "A-01" "A" 2 1 30000))
      (at 3000 "stop" (fault "搬运车1"))
      (at 3500 "reboot" (restart))
      (at 9000 "repair" (restore "搬运车1")))`})
    const motion=t=>pause.frames.findLast(f=>f.time_ms<=t).scene.lots.find(l=>l.state==='transit').move
    const paused=motion(3000),resumed=motion(9000)
    assert.equal(paused.paused_ms,4000)
    assert.equal(travelFraction(paused,3000),travelFraction(paused,8000))
    assert.equal(travelFraction(resumed,9000),travelFraction(paused,8000))
    assert.ok(travelFraction(resumed,11000)>travelFraction(resumed,9000))
    assert.equal(resumed.due,13000)
    console.log('P5 shared vehicle, asset details, freeze across outage and restart, resume, unload OK')
  }
  if(process.argv[2]==='perf'){
    const report=[]
    for(const [id] of plants){
      // Measure only a disposable copy with transport turned on.
      const {model,scenario}=await read(id)
      model.layouts[0].lanes[0].enabled='on'
      const {source}=await read(id,'/compile',{model})
      const created=await page.request.post(origin+'/api/projects',{data:{name:id+' 图形采样',source,
        cases:[{id:'moves',title:'搬运采样',scenario}],selected:'moves'}})
      const project=await created.json()
      assert.ok(project.ok,project.error)
      const run=await read(project.id)
      const moving=run.events.filter(e=>e.event[0]==='departed')
      assert.ok(moving.length)
      const times=new Set(run.frames.map(f=>f.time_ms))
      const distinct=[...times]
      const samples=new Set(Array.from({length:61},(_,i)=>distinct[Math.round((distinct.length-1)*i/60)]))
      for(const e of moving)for(const t of [e.time_ms,Math.floor((e.time_ms+e.event[7])/2),e.event[7]])samples.add(t)
      const points=[...samples].sort((a,b)=>a-b).map(t=>[t,run.frames.findLast(f=>f.time_ms<=t).seq])
      await page.goto(origin+'/?project='+project.id+'&view=scene')
      await wait('#studio.sim .space-gpu canvas[data-glb="1"][data-instances]')
      const readyMs=await page.evaluate(()=>Math.round(performance.now()))
      await act('reset')
      const perf=await page.evaluate(async points=>{
        const canvas=document.querySelector('.space-gpu canvas'),gl=canvas.getContext('webgl2')
        const scrub=document.querySelector('#scrub')
        const gpu=gl.getExtension('WEBGL_debug_renderer_info')
        const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
        const heap=()=>performance.memory?Math.round(performance.memory.usedJSHeapSize/1048576):null
        const renderer=gpu?gl.getParameter(gpu.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)
        const heapBefore=heap(),times=[]
        let changed=0
        await tick()
        for(const [ms,seq] of points){
          const t=performance.now()
          scrub.value=ms
          scrub.dispatchEvent(new Event('input'))
          await tick()
          if(+canvas.dataset.seq!==seq)throw Error(ms+'ms: expected #'+seq+', rendered #'+canvas.dataset.seq)
          const error=gl.getError()
          if(error!==gl.NO_ERROR)throw Error('WebGL '+error)
          times.push(performance.now()-t)
          if(document.querySelector('#space-traffic').textContent.includes('在途 1'))changed++
        }
        times.sort((a,b)=>a-b)
        return {renderer,heapBeforeMiB:heapBefore,heapAfterMiB:heap(),samples:times.length,
          transitSamples:changed,medianMs:Math.round(times[Math.floor(times.length/2)]),p95Ms:Math.round(times[Math.floor(times.length*.95)])}
      },points)
      assert.ok(perf.transitSamples>=moving.length)
      const stats={id,chrome:browser.version(),readyMs,peakWip:Math.max(...run.frames.map(f=>f.wip_count)),...perf}
      report.push(stats)
      console.log(JSON.stringify(stats))
    }
    await writeFile('test-results/scene-probe.json',JSON.stringify(report,null,2)+'\n')
  }
  assert.deepEqual(issues,[])
} catch(e){
  if(page)await page.screenshot({path:'test-results/space-error.png'}).catch(()=>{})
  console.error(issues)
  throw e
}finally{
  await browser?.close()
  if(proc.exitCode===null){proc.kill();await once(proc,'exit')}
  await rm(dir,{recursive:true,force:true})
}
