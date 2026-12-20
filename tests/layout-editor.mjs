// Actual pointer coordinates are derived from the SVG matrix, not the viewport.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
const dir=await mkdtemp(join(tmpdir(),'o2mes-layout-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
let browser,page
try{
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(25000)})
  const root=`http://127.0.0.1:${JSON.parse(line).port}`
  browser=await chromium.launch({...(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'}),args:['--enable-unsafe-swiftshader']})
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(8000)
  const errors=[],writes=[]
  page.on('pageerror',e=>{errors.push(e);console.error(e)})
  page.on('request',r=>{if(r.url().endsWith('/draft'))writes.push(r.url())})
  const el=s=>page.locator(s),click=s=>el(s).click(),wait=s=>el(s).first().waitFor()
  const tool=id=>click(`[data-tool="${id}"]`)
  const api=async path=>(await page.request.get(root+'/api/projects/lydia/'+path)).json()
  const snap=async name=>{if(process.env.LAYOUT_SHOTS)await page.screenshot({path:join(process.env.LAYOUT_SHOTS,name+'.png')})}
  const pt=(x,z)=>el('.blueprint').evaluate((s,[x,z])=>{
    const p=new DOMPoint(x,z).matrixTransform(s.getScreenCTM());return [p.x,p.y]
  },[x,z])
  const drag=async(from,to,cancel=false)=>{
    await page.mouse.move(...await pt(...from));await page.mouse.down()
    await page.mouse.move(...await pt(...to),{steps:6})
    if(cancel)await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  await page.goto(root+'/?project=lydia&product=studio')
  await el('[data-search]').fill('GA-01')
  await el('.wb-tree [data-object]').filter({hasText:'GA-01'}).click()
  await click('.wb [data-task=locate-layout]')
  await wait('#space-inspect h3:has-text("GA-01")')
  assert.equal(await el('.plan-item.chosen').getAttribute('aria-label'),'GA-01')
  await click('.plan-op');await wait('.plan-graph .x6-node')
  assert.match(await el('.plan-graph').innerText(),/GA-01/)
  await el('.plan-route select').selectOption({label:'EV-R1 / 下线终检'})
  await wait('#space-inspect h3:has-text("EOL-01")')
  assert.match(await el('.plan-related').innerText(),/前照灯调整/)
  await snap('relation')
  await click('.plan-route [data-act=factory-op]');await wait('#modal-form')
  assert.match(await el('#modal-form').innerText(),/下线终检/)
  await page.keyboard.press('Escape')
  await el('.plan-graph .x6-node').filter({hasText:'EOL-01'}).click()
  await wait('.plan-item.chosen[aria-label="EOL-01"]')
  await tool('fit');await el('#search').fill('GA-OP')
  await el('[data-plan-key]').filter({hasText:'GA-OP'}).click()
  await wait('.plan-error');assert.equal(await el('.plan-item.chosen').count(),0)
  await el('#search').fill('')
  await page.goto(root+'/?project=lydia&view=layout');await wait('.blueprint')
  const baseline=await api('workspace')
  assert.equal(baseline.model.layouts[0].racks.length,4)
  await snap('plan')
  if(process.env.LAYOUT_PROBE){
    // Local interaction baseline, not GPU completion time or a CI timing gate.
    const samples=await page.evaluate(async()=>{
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      const button=key=>document.querySelector(`[data-tool="${key}"]`)
      const toggle=document.querySelector('#space-toggle'),times=[],switches=[]
      await tick()
      for(let i=0;i<60;i++){
        const start=performance.now()
        button(i%2?'out':'in').click();await tick();times.push(performance.now()-start)
      }
      button('fit').click();await tick()
      for(let i=0;i<6;i++){
        const start=performance.now();toggle.click()
        while(document.querySelectorAll('.space-tag').length!==10){
          if(performance.now()-start>8000)throw Error('No complete preview')
          await tick()
        }
        switches.push(performance.now()-start)
        toggle.click();await tick()
        if(document.querySelector('.space-gpu canvas'))throw Error('Canvas not detached')
      }
      times.sort((a,b)=>a-b)
      return {zoomSamples:times.length,zoomMedianMs:times[30],zoomP95Ms:times[56],previewMs:switches}
    })
    console.log(JSON.stringify({browser:browser.version(),...samples},(k,v)=>typeof v==='number'?+v.toFixed(1):v))
  }
  const exportPlan=async()=>{
    const dl=page.waitForEvent('download');await tool('export')
    return readFile(await (await dl).path(),'utf8')
  }
  const initialSVG=await exportPlan()
  await page.keyboard.down('Shift');await drag([900,800],[20000,5600]);await page.keyboard.up('Shift')
  assert.equal(await el('.chosen').count(),2)
  assert.match(await el('#space-inspect').innerText(),/轮廓净距\s*4350 mm/)
  await tool('links');await wait('.plan-graph .x6-node')
  await el('.plan-route select').selectOption({label:'EV-R1 / 下线终检'})
  await tool('plan');assert.deepEqual(await el('.chosen').evaluateAll(ns=>ns.map(n=>n.dataset.node)),['0','1'])
  await tool('in');await wait('[data-zoom]:has-text("125%")')
  await tool('grid');await tool('labels');assert.equal(await exportPlan(),initialSVG)
  await tool('grid');await tool('labels')
  await drag([5200,3200],[5200,9400]);await wait('.plan-error:has-text("重叠")')
  await drag([5200,3200],[700,3200]);await wait('.plan-error:has-text("越界")')
  await drag([5200,3200],[5500,3200],true)
  assert.equal(writes.length,0)
  await drag([5200,3200],[5700,3500]);await wait('[data-node="0"][transform="translate(5700 3500)"]')
  assert.equal(writes.length,1)
  const current=await api('workspace')
  assert.equal(current.model.layouts[0].machines[1].x,16500)
  assert.equal(current.model.layouts[0].machines[1].z,3500)
  assert.equal(await el('.plan-item.chosen').count(),2)
  await click('[data-act=undo]');await wait('[data-act=undo]:disabled')
  assert.equal((await api('workspace')).source,baseline.source)
  await click('[data-act=redo]');await wait('[data-node="0"][transform="translate(5700 3500)"]')
  await click('[data-act=undo]');await wait('[data-act=undo]:disabled')
  await tool('fit');await click('#space-toggle');await wait('.space-gpu canvas[data-instances]')
  await wait('.space-tag.focus');assert.equal(await el('.space-tag.focus').count(),2)
  if(process.env.LAYOUT_SHOTS)await el('#notice').waitFor({state:'hidden'})
  await snap('projection');await click('#space-toggle');assert.equal(await el('.plan-item.chosen').count(),2)
  assert.equal(await el('.space-gpu canvas').count(),0)
  await click('#space-toggle');await wait('.space-tag[data-pick="3"]');await click('.space-tag[data-pick="3"]');await click('#space-toggle')
  assert.equal(await el('.plan-item.chosen').getAttribute('aria-label'),'GA-01')
  await el('[data-node="0"]').click({modifiers:['Shift']})
  await click('[data-transform=alignZ]');await wait('.plan-error:has-text("重叠")')
  const svg=await exportPlan()
  assert.equal(svg,initialSVG)
  assert.match(svg,/32000 × 18000 mm/);assert.match(svg,/EOL-01/);assert.doesNotMatch(svg,/script>|onclick=|http:\/\/127.0.0.1/)
  await click('[data-node="3"]');await page.keyboard.press('ArrowRight')
  await wait('[data-node="3"][transform="translate(5300 9400)"]:focus')
  await click('[data-act=undo]');await wait('[data-act=undo]:disabled')
  await page.setViewportSize({width:390,height:844});await tool('tree');await wait('#sidebar')
  await click('#sidebar [data-act=collapse-left]');await tool('properties');await wait('#inspector')
  await click('#inspector [data-act=collapse-right]');await wait('.blueprint')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.equal((await api('workspace')).source,baseline.source)
  assert.equal((await api('active')).revision,1)
  assert.deepEqual(errors,[])
  console.log('Layout: typed focus, X6, group drag, atomic rejection/undo, WebGL, export, mobile and release isolation OK')
}finally{
  await browser?.close();proc.kill();await rm(dir,{force:true,recursive:true})
}
