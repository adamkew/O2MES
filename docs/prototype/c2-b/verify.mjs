// Chrome file:// smoke and evidence guards. Optional output directory for review images.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const source=process.argv[2]?pathToFileURL(process.argv[2]):new URL('../o2mes-c2-b.html',import.meta.url)
const out=process.env.B_SHOTS
if(out)mkdirSync(out,{recursive:true})
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
try{
  const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',offline:true})
  p.setDefaultTimeout(5500)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())})
  const text=(selector='#app')=>p.locator(selector).innerText()
  const go=(k,id='')=>p.locator(`[data-go="${k}"][data-id="${id}"]`).first().click()
  const select=(k,v)=>p.selectOption(`[data-field="${k}"]`,v)
  const space=id=>go('workspace',id)
  const shot=async(name,fullPage=false)=>{if(out)await p.screenshot({path:join(out,name+'.png'),fullPage,timeout:20000})}
  const time=async t=>{await p.fill('#time input',String(t));await p.click('#time button')}
  const clean=async()=>{assert.deepEqual(errors,[]);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))}
  await p.goto(source.href)
  await clean();await shot('lydia')
  assert.equal(await p.locator('.drawing [role=button]').count(),10)
  await p.fill('[data-field=query]','无此工程对象');assert.match(await text('.tree'),/未匹配/);await p.fill('[data-field=query]','')
  await go('help');assert.match(await text('dialog'),/不发布/);await p.keyboard.press('Escape')
  await go('plus');assert.match(await text('.scale'),/125/);await go('fit')
  await go('doc','space');await go('plane','flat');await shot('space')
  assert.equal(await p.inputValue('[data-pos=x]'),'5200')
  const move=async x=>{await p.fill('[data-pos=x]',x);await p.click('#edit button')}
  await move('16000');assert.match(await text('#edit'),/重叠/);assert.equal(await p.inputValue('[data-pos=x]'),'16000')
  await move('5400');assert.match(await text('.inside'),/5400, 9400/)
  await go('doc','overview');assert.match(await text('.inside'),/5200, 9400/)
  await go('doc','space');assert.match(await text('.inside'),/5400, 9400/)
  await go('undo');assert.match(await text('.inside'),/5200, 9400/)
  await go('redo');assert.match(await text('.inside'),/5400, 9400/)
  p.once('dialog',d=>d.dismiss());await select('plant','factory');assert.equal(await p.inputValue('[data-field=plant]'),'lydia')
  await go('undo');await go('plane','iso');await go('doc','unit');await shot('unit')
  assert.equal(await p.locator('.assembly .slot').count(),3)
  await select('scenario','base');assert.match(await text('main'),/未配置/)
  await space('trial');await go('end');assert.match(await text('.stats'),/101/)
  await select('scenario','unit');await time(641);assert.match(await text('.run'),/尚未准入/)
  await time(642);assert.match(await text('.run'),/#62/)
  await time(944);assert.doesNotMatch(await text(),/RE-AIM|FG-001|CLOSE-EV/)
  await shot('trial');await space('roles');await shot('operations')
  assert.match(await text('.inside'),/16 mm/);assert.match(await text('.run'),/3 次关联/)
  assert.match(await text('.inside'),/待返工复核/)
  await time(950);assert.match(await text('.inside'),/#90/);assert.doesNotMatch(await text('.inside'),/16 mm/)
  await time(1000);assert.match(await text('.inside'),/#94/);assert.doesNotMatch(await text('.inside'),/4 mm|16 mm|判定合格/)
  await time(1050);assert.match(await text('.inside'),/4 mm/);assert.match(await text('.run'),/已出站/)
  assert.match(await text('.run'),/已入库 0 辆/)
  await go('flowBack');await p.waitForFunction(()=>document.querySelector('.strip').scrollLeft===0)
  await go('flowNext');await p.waitForFunction(()=>document.querySelector('.strip').scrollLeft>0)
  await go('filter','quality');await go('dispatch',79);await time(1050)
  assert.match(await text('.inside'),/16 mm/);await go('trace',79);await go('openDispatch',79)
  assert.match(await text('.operations .bar'),/2 次/);assert.match(await text('.inside'),/16 mm/)
  await space('history');await time(1060);assert.match(await text('.run'),/已入库 1 辆/);assert.match(await text('main'),/FG-001/);assert.doesNotMatch(await text(),/CLOSE-EV/)
  await go('end');assert.match(await text('main'),/CLOSE-EV/);await shot('history')
  await time(9999);assert.match(await text('.error'),/整数毫秒/)
  await space('engineering');await select('plant','factory');await go('doc','overview');await shot('precision')
  assert.equal(await p.locator('.drawing [role=button]').count(),16)
  assert.equal(await p.locator('[data-field=route] option').count(),5)
  assert.equal(await p.locator('.binding').count(),2)
  await p.fill('[data-field=query]','首件确认');assert.equal(await p.locator('.result').count(),2)
  await p.locator('.result').last().press('Enter');assert.match(await text('.inside'),/轴-B/)
  await go('actual');assert.match(await text('main'),/暂无派工/)
  await go('clear');assert.match(await text('.operations .bar'),/219/)
  await space('engineering');await go('doc','unit');assert.match(await text('main'),/10 件/)
  await go('doc','ppr');await select('route','总装-A');await shot('matrix');assert.match(await text('main'),/螺栓/)
  for(const r of ['轴-A','轴-B','套-A','法兰-A','总装-A']){
    await select('route',r)
    const n=await p.locator('.steps .step').count()
    for(let i=0;i<n;i++){await go('step',i);assert.match(await text('.inside'),new RegExp(r));assert.doesNotMatch(await text('.inside'),/undefined|NaN/)}
  }
  await space('trial');assert.match(await text('.run'),/已入库 100 套/);assert.match(await text('.stats'),/1916/);assert.match(await text('.stats'),/219/)
  await time(18240000);await space('monitor');await go('machine','HT-1');await shot('monitor');assert.match(await text('.inside'),/1196/)
  await select('scenario','p20');await space('roles');await time(193000);assert.match(await text('.inside'),/10026/);assert.doesNotMatch(await text('.inside'),/判定返工/)
  await time(194000);await go('dispatch',21);assert.match(await text('.inside'),/判定返工/)
  await time(348000);assert.match(await text('.inside'),/10008/);assert.doesNotMatch(await text('.inside'),/10006|CMM-20-3/)
  await time(349000);assert.match(await text('.inside'),/10006/);assert.doesNotMatch(await text('.inside'),/判定合格/)
  await time(350000);assert.match(await text('.inside'),/判定合格/);await shot('p20')
  await go('filter','quality');await go('dispatch',21);await time(350000);assert.match(await text('.inside'),/10026/)
  await go('trace',21);await go('openDispatch',21);assert.match(await text('.operations .bar'),/2 次/)
  await go('dispatch',39);await go('trace',39);assert.match(await text('.inside'),/事件 #39/);await go('openDispatch',39);assert.match(await text('.inside'),/派工 #39/)
  for(const width of [1280,390]){
    await p.setViewportSize({width,height:width===1280?800:844})
    for(const plant of ['lydia','factory']){
      await select('plant',plant)
      for(const w of ['trial','roles','monitor','history','engineering']){await space(w);await clean()}
      for(const doc of ['space','ppr','unit','overview']){await go('doc',doc);await clean()}
      if(plant==='lydia')await shot('lydia-'+width,true)
    }
  }
  console.log('PASS · offline / 2 plants / 4 runs / 5 workspaces / 5 precision routes / geometry & evidence')
}finally{await browser.close()}
