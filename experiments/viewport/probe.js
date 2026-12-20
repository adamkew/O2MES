import {camera} from '../../web/viewport.js'
import {factoryGeometry} from '../../web/geometry.js'
import {profiles,detailSpec} from '../../web/twins.js'
const host=window.o2Scene,{canvas}=host,rigs=[...profiles.values()],frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
const engine=__ENGINE__,clock=()=>performance.now(),round=x=>Math.round(x*10)/10
const W=960,H=640
canvas.width=W;canvas.height=H;document.body.append(canvas)
const gl=canvas.getContext('webgl2',{antialias:true}),ext=gl.getExtension('WEBGL_debug_renderer_info')
async function native(){
  const {loadGoeteia}=await import('../../.runtime/goeteia/rt/web.mjs')
  await loadGoeteia('/scene.wasm')
  return {install(r,b){if(!host.install(r.index,b))throw Error(r.id)},prepare(){},draw(v,boxes,detail){if(!host.draw(v,boxes,[],detail))throw Error('draw')}}
}
window.ready=(async()=>{
  const start=clock(),renderer=await (engine==='three'?import('./three.js').then(m=>m.create(canvas,gl)):native())
  for(const r of rigs){
    const bytes=await (await fetch(r.url)).arrayBuffer()
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
    if(hash!==r.sha256)throw Error('invalid asset')
    await renderer.install(r,bytes)
  }
  window.measure=async(n,count=36,dynamic=false)=>{
    const close=n<=2,total=close?1:n,cols=close?1:Math.ceil(Math.sqrt(total*1.5)),rows=Math.ceil(total/cols)
    const layout={width:cols*4200,depth:rows*3800}
    const items=Array.from({length:total},(_,i)=>({id:i,x:4200*(i%cols+.5),z:3800*(Math.floor(i/cols)+.5),turn:0,width:2000,depth:1600,height:1800,rig:rigs[close?n-1:i%2]}))
    const {boxes,rollers}=close?{boxes:[],rollers:[]}:factoryGeometry({items,layout,lod:1})
    if(rollers.length)throw Error('Unsupported workload')
    renderer.prepare(boxes,close?items[0].rig:null)
    const view=t=>camera(W,H,layout.width,layout.depth,{yaw:.15+.35*t,pitch:.93,dx:0,dy:0,zoom:1})
    const draw=t=>{
      if(dynamic)for(let i=6;i<boxes.length;i+=9)boxes[i]=.5+.2*Math.sin(t*6+i)
      renderer.draw(view(t).vp,boxes,close?detailSpec(items[0],t):[],dynamic)
    }
    draw(0);const projection=view(0),hits=items.filter(o=>projection.pick(...projection.screen(o.x,900,o.z),items)===o).length
    const pixel=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
    if(gl.getError()!==gl.NO_ERROR||!pixel[3])throw Error('Invalid framebuffer')
    const ms=[],submit=[];let last=await frame()
    for(let i=0;i<count;i++){
      const t=clock();draw(i/count);submit.push(clock()-t)
      const now=await frame();ms.push(now-last);last=now
    }
    const stats=arr=>{arr.sort((a,b)=>a-b);return [.5,.95].map(q=>round(arr[Math.ceil(arr.length*q)-1]))}
    return {scene:close?items[0].rig.id:n,dynamic,hits,boxes:boxes.length/9,frame:stats(ms),submit:stats(submit)}
  }
  await window.measure(1,0)
  return {engine,renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown',firstMs:round(clock()-start)}
})()
