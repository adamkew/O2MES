// Local file verification; no server, installation, network access or production data.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {join} from 'node:path'
const artifact=process.env.O2MES_CAPTURE_DIR
const browser=await chromium.launch(process.env.O2MES_CHROME?{executablePath:process.env.O2MES_CHROME}:{channel:'chrome'})
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
 const errors=[],outside=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('request',r=>{if(!r.url().startsWith('file:'))outside.push(r.url())})
 const url=new URL('index.html',import.meta.url).href, button=name=>page.getByRole('button',{name,exact:true}), main=page.locator('main')
 const save=id=>artifact?page.screenshot({path:join(artifact,id+'.png')}):null
 await page.goto(url)
 assert.match(await main.innerText(),/制造定义与验证/)
 await page.keyboard.press('Tab'); assert.equal(await page.evaluate(()=>document.activeElement.matches(':focus-visible')),true)
 await save('plan-1440')
 await button('生产需求').click();assert.match(await main.innerText(),/工序排程.*未提供/s)
 await button('制造执行').click(); assert.match(await main.innerText(),/返工用料待复核/); assert.doesNotMatch(await main.innerText(),/#94|已在 950/)
 await save('work-1440')
 await button('查看本事项依据').click(); await button('在分析中核对证据').click()
 assert.match(await main.innerText(),/原始记录 #83/);assert.match(await main.innerText(),/16 mm/)
 await button('核对当时工艺定义').click(); assert.equal(await button('06　下线终检').getAttribute('aria-pressed'),'true')
 await button('返回原证据').click();assert.match(await main.innerText(),/原始记录 #83/)
 await page.locator('#time').selectOption('1050'); await button('返回原执行事项').click()
 assert.equal(await page.locator('#time').inputValue(),'944');assert.equal(await button('查看本事项依据').getAttribute('aria-pressed'),'true')
 await page.locator('#time').selectOption('950');assert.match(await main.innerText(),/已在 950 ms/)
 await page.locator('#time').selectOption('1000'); await button('复检 #94').click();assert.doesNotMatch(await main.innerText(),/4 mm/)
 await page.locator('#time').selectOption('1050');assert.match(await main.innerText(),/4 mm/)
 await page.locator('#plant').selectOption('p20');assert.doesNotMatch(await main.innerText(),/EV-001|返回原执行事项/)
 await button('制造规划').click();await button('轴-A').click();await button('轴-B').click();assert.equal(await button('轴-B').getAttribute('aria-pressed'),'true')
 await button('制造分析').click()
 assert.match(await main.innerText(),/3 条记录 \/ 2 次访问/)
 await button('#42 已被替代').click();assert.match(await main.innerText(),/原始记录 #42/);assert.match(await main.innerText(),/10008 µm/)
 await save('analysis-1440')
 await page.locator('#time').selectOption('348000');assert.doesNotMatch(await main.innerText(),/10006|已被替代/)
 await page.locator('#time').selectOption('350000');await button('#43 有效更正').click();assert.match(await main.innerText(),/原始记录 #43/)
 for(const width of [1280,390]){
  await page.setViewportSize({width,height:width===390?844:800})
  for(const [name,id] of [['制造规划','plan'],['制造执行','work'],['制造分析','analysis']]){
   await button(name).click();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${id} ${width}: page overflow`);await save(`${id}-${width}`)
   if(id==='analysis'&&width===390){const proof=await button('#43 有效更正').boundingBox();assert(proof.x+proof.width<=width,'mobile evidence button is clipped')}
  }
 }
 assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
 console.log('PASS: two teaching runs, three views, cutoff, exact evidence/return, correction, keyboard focus, 1280/390 overflow; no outside requests')
}finally{await browser.close()}
