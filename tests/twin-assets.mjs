// Exercise the actual Goeteia loader and shaders, including clip changes,
// without a production connection or trusted credentials.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {mkdir,readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {buildTwins} from '../scripts/twins.mjs'
import {factoryGeometry} from '../web/geometry.js'
await mkdir('test-results',{recursive:true})
const rigs=await buildTwins()
for(const rig of rigs)for(const clip of rig.clips){
  // Exercise the identical token at both resolutions, including optional
  // clips that neither reference model happens to choose by default.
  const item={rig,clip,asset:'A',turn:0,x:500,z:500,width:850,depth:700,height:600,
    state:'running',token:9,drive:{token:9,machine:'A',working_ms:0,active:true},
    twins:[{motions:[{period:1000,repeat:'loop'}]}]}
  const frame={layout:{width:1000,depth:1000},items:[item],at:100}
  const work=ms=>factoryGeometry({...frame,ms,lod:1})
  const rest=work(100),moving=work(470)
  const fine=factoryGeometry({...frame,ms:470,lod:2})
  assert.deepEqual(moving.motion,fine.motion)
  assert.equal(fine.detail[2],.37)
  assert.ok(rest.boxes.some((n,i)=>n!==moving.boxes[i]),rig.id+' '+clip.name+' missing station motion')
  const lap=work(1100)
  assert.deepEqual(rest.boxes,lap.boxes)
  assert.deepEqual(rest.rollers,lap.rollers)
  assert.equal(lap.motion.elapsed-rest.motion.elapsed,1000)
}
const bridge=await build({entryPoints:['.runtime/goeteia/rt/web.mjs'],bundle:true,format:'esm',write:false})
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:1140,height:900}})
  p.on('console',msg=>console.log(msg.text().slice(0,140)))
  p.on('requestfailed',r=>console.warn(r.url(),r.failure()))
  const deadline=setTimeout(()=>browser.close(),50000)
  deadline.unref()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',async r=>{
    const url=new URL(r.request().url())
    if(process.env.TRACE)console.log(url.pathname)
    if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<canvas width="360" height="300"></canvas>'})
    if(url.pathname==='/rt.js')return r.fulfill({contentType:'text/javascript',body:bridge.outputFiles[0].text})
    if(!/^\/[a-z0-9.-]+\.(glb|wasm)$/.test(url.pathname))return r.abort()
    return r.fulfill({body:await readFile('web/dist'+url.pathname),contentType:url.pathname.endsWith('.glb')?'model/gltf-binary':'application/wasm'})
  })
  await p.goto('http://127.0.0.1/')
  console.log('checking GLB')
  const checks=await p.evaluate(async models=>{
    const canvas=document.querySelector('canvas')
    const gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true,antialias:true})
    const host=window.o2Scene={canvas,ready(){}}
    const {loadGoeteia}=await import('/rt.js')
    await loadGoeteia('/scene.wasm')
    canvas.hidden=true
    const checked=[]
    for(const r of models){
      const bytes=await (await fetch(r.url)).arrayBuffer()
      if(!host.install(r.index,bytes))throw Error('Empty '+r.id)
      const scale=r.max.map((v,i)=>1/(v-r.min[i]))
      const center=r.max.map((v,i)=>-(v+r.min[i])/2)
      for(const clip of r.clips){
        function render(t){
          host.draw([1.18,-.16,-.11,0,0,1.31,-.12,0,-.46,-.42,-.32,0,0,0,0,1],
                    [],[],[r.index,clip.index,t,0,0,0,...scale,...center])
          if(gl.getError())throw Error('GPU '+r.id)
          return canvas.toDataURL()
        }
        const start=render(0)
        const next=render(.37)
        const thumb=new Image()
        thumb.src=next;thumb.width=270;document.body.append(thumb)
        if(start.length<6000||start===next||start!==render(0)){
          console.error('Unchanged or irreversible '+r.id+' '+clip.name)
          continue
        }
        checked.push(r.id+' '+clip.name)
      }
    }
    return checked
  },rigs)
  await p.screenshot({path:'test-results/twin-assets.png',fullPage:true})
  assert.deepEqual(errors,[])
  assert.equal(checks.length,rigs.reduce((sum,r)=>sum+r.clips.length,0))
  console.log('Verified GLB renders and reversible poses',rigs.length,'profiles',checks.length,'clips')
}finally{await browser.close()}
