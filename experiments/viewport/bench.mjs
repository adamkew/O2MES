// Run from repository root after npm run build. Neither adapter enters Studio.
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'
import {buildTwins} from '../../scripts/twins.mjs'
import assert from 'node:assert/strict'
const rigs=(await buildTwins()).filter(r=>['bench-v1','cmm-v1'].includes(r.id))
assert.equal(rigs.length,2)
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
const results=[]
try{
  for(const engine of (process.env.REVERSE?['three','goeteia']:['goeteia','three'])){
    const bundle=await build({entryPoints:['experiments/viewport/probe.js'],bundle:true,minify:true,write:false,format:'esm',define:{__O2_RIGS__:JSON.stringify(rigs),__ENGINE__:JSON.stringify(engine)}})
    const page=await browser.newPage({viewport:{width:960,height:640},deviceScaleFactor:1})
    page.on('pageerror',e=>console.error(e))
    const cdp=await page.context().newCDPSession(page)
    const heap=async()=>{await cdp.send('HeapProfiler.collectGarbage');return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize/1024)}
    await page.route('http://127.0.0.1/**',async route=>{
      const url=new URL(route.request().url()).pathname
      if(url==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><body style="margin:0"><script type=module src="/probe.js"></script>'})
      if(url==='/probe.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text})
      if(!['/scene.wasm','/roller.glb',...rigs.map(r=>r.url)].includes(url))return route.abort()
      await route.fulfill({body:await readFile('web/dist'+url),contentType:url.endsWith('wasm')?'application/wasm':'model/gltf-binary'})
    })
    await page.goto('http://127.0.0.1/',{timeout:12000});const result=await page.evaluate(()=>window.ready)
    assert.equal(result?.engine,engine);result.samples=[]
    for(const n of [1,2,12,120,480]){
      const sample=await page.evaluate(n=>window.measure(n),n)
      assert.equal(sample.hits,n<=2?1:n);result.samples.push(sample)
      if(process.env.PROBE_SHOTS&&n<=12)await page.screenshot({path:`${process.env.PROBE_SHOTS}/${engine}-${n}.png`})
    }
    for(const n of [12,120,480]){
      const sample=await page.evaluate(n=>window.measure(n,36,true),n)
      assert.equal(sample.hits,n);result.samples.push(sample)
    }
    const switchViews=()=>page.evaluate(async()=>{for(let i=0;i<5;i++){await window.measure(12,1);await window.measure(1,1)}})
    result.heapKiB=[]
    for(let i=0;i<3;i++){await switchViews();result.heapKiB.push(await heap())}
    result.canvas=await page.locator('canvas').count();assert.equal(result.canvas,1)
    results.push(result);await page.close()
  }
  console.log(JSON.stringify({chrome:browser.version(),rigs:rigs.map(r=>r.url),results},null,2))
}finally{await browser.close()}
