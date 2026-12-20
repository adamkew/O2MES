import {loadGoeteia} from '../.runtime/goeteia/rt/web.mjs'
import {esc} from './ui.js'

// One active 3-D surface. Detach and reuse its GPU buffers across page and
// mode switches. No animation clock, polling or production commands here.
const canvas=document.createElement('canvas')
let ready,refresh
const host=window.o2Scene={canvas,ready(n){canvas.dataset.glb=n;refresh?.()}}
async function start(){
  if(!canvas.getContext('webgl2',{antialias:true}))throw Error('此浏览器未启用 WebGL 2')
  await loadGoeteia('/scene.wasm')
  if(!host.draw)throw Error('Goeteia 图形模块未就绪')
}
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi))
const ratio=(x,y)=>Math.min(x,y)
// Orthographic transform shared by Scheme/WebGL, picking and HTML labels.
export function camera(width,height,w,d,{yaw,pitch,zoom,dx,dy},high=3100,center=1200){
  const c=Math.cos(yaw),s=Math.sin(yaw),a=Math.cos(pitch),b=Math.sin(pitch)
  const r=ratio((width-36)/(Math.abs(c)*w+Math.abs(s)*d),(height-52)/(b*(Math.abs(s)*w+Math.abs(c)*d)+a*high))*zoom
  const h=2*r/width,v=2*r/height,k=1/(w+d+100000)
  const vp=[c*h,-s*b*v,-s*a*k,0,0,a*v,-b*k,0,-s*h,-c*b*v,-c*a*k,0,
    dx*2/width-(c*w-s*d)*h/2,-dy*2/height+((s*w+c*d)*b/2-a*center)*v,(s*w+c*d)*a*k/2,1]
  function screen(x,y,z){
    return [(1+vp[0]*x+vp[8]*z+vp[12])*width/2,(1-vp[1]*x-vp[5]*y-vp[9]*z-vp[13])*height/2]
  }
  // Cast an orthographic ray through the pointer and intersect each
  // axis-aligned envelope. Quarter turns exchange width and depth.
  function pick(px,py,items){
    const [u,t]=screen(0,0,0),x=(px-u)/r,z=(py-t)/(r*b)
    const origin=[c*x+s*z,0,-s*x+c*z],delta=[s*a,b,c*a]
    let near=-Infinity,hit
    for(const o of items){
      const [w,d]=o.turn%2?[o.depth,o.width]:[o.width,o.depth]
      const base=o.y??0
      const low=[o.x-w/2,base,o.z-d/2],high=[o.x+w/2,base+o.height,o.z+d/2]
      let enter=-Infinity,exit=Infinity
      for(let i=0;i<3;i++){
        if(Math.abs(delta[i])<1e-8){
          if(origin[i]<low[i]||origin[i]>high[i])exit=-Infinity
        }else{
          const p=(low[i]-origin[i])/delta[i],q=(high[i]-origin[i])/delta[i]
          enter=Math.max(enter,Math.min(p,q));exit=Math.min(exit,Math.max(p,q))
        }
      }
      if(enter<=exit&&exit>near){hit=o;near=exit}
    }
    return hit
  }
  return {vp,screen,pick}
}
const iso=()=>({yaw:.39,pitch:.79,zoom:1,dx:0,dy:0})
const cache=new Map()
function loadDetail(r){
  if(cache.has(r.id))return cache.get(r.id)
  const entry={status:'loading'}
  cache.set(r.id,entry)
  ;(async()=>{
    const response=await fetch(r.url)
    if(!response.ok)throw Error('HTTP '+response.status)
    const bytes=await response.arrayBuffer()
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==r.sha256)
      throw Error('GLB 校验失败')
    if(!host.install(r.index,bytes))throw Error('GLB 无几何')
    entry.status='ready'
  })().catch(e=>{
    entry.status='failed'
    console.warn('Goeteia GLB',r.id,e.message)
  }).finally(()=>refresh?.())
  return entry
}
function scopeFrame(frame,area){
  if(!area)return frame
  const group=frame.items.filter(o=>o.areas?.includes(area))
  if(!group.length)return frame
  const x=o=>(o.turn%2?o.depth:o.width)/2,z=o=>(o.turn%2?o.width:o.depth)/2
  const left=Math.min(...group.map(o=>o.x-x(o)))-800,top=Math.min(...group.map(o=>o.z-z(o)))-850
  const width=Math.max(...group.map(o=>o.x+x(o)))+800-left
  const depth=Math.max(...group.map(o=>o.z+z(o)))+850-top
  const items=group.map(o=>({...o,x:o.x-left,z:o.z-top}))
  const present=id=>items.some(o=>o.asset===id)
  const lanes=(frame.layout.lanes??[]).filter(l=>present(l.origin)&&present(l.destination))
  return {...frame,layout:{width,depth,lanes},items}
}
const front=()=>({yaw:.44,pitch:.29,zoom:1,dx:0,dy:0})
export function viewport(el,plan,build,pick,pose=iso(),onLevel=()=>{}){
  const devices=plan.items?.filter(o=>o.rig)??[]
  const areas=new Set(devices.flatMap(o=>o.areas))
  const levels=devices.length>0
  if(!levels||![0,1,2].includes(pose.level))pose.level=1
  if(!areas.has(pose.area))pose.area=''
  if(!devices.some(o=>o.id===pose.subject))pose.subject=undefined
  const controls=levels?`<div class="lod-picker">
    ${['全厂','产线','设备'].map((label,i)=>`<button data-lod="${i}" title="LOD ${i}">${label}</button>`).join('')}
    <select id="lod-area" aria-label="车间或产线"><option value="">全部区域</option>
      ${Array.from(areas,x=>`<option>${esc(x)}</option>`).join('')}</select>
    <select id="lod-machine" aria-label="精细设备">${devices.map(o=>`<option value="${esc(o.id)}">${esc(o.id)} · ${esc(o.rig.label)}</option>`).join('')}</select>
    </div><div class="rig-status" hidden></div>`:''
  el.innerHTML=`<div class="space-gpu"></div><div class="space-labels"></div>${controls}
    <div class="space-tools"><button data-view="iso">等轴测</button><button data-view="top">俯视</button>
    <button data-view="out" title="缩小">−</button><button data-view="in" title="放大">＋</button>
    <button data-view="labels">标注</button>${el.closest('.floor')?'<button data-view="wide" title="保留播放条，收起侧栏">专注</button>':''}</div><small class="gpu-info">加载三维视图…</small>`
  // This surface may be embedded inside the Studio draft form.
  for(const button of el.querySelectorAll('button'))button.type='button'
  const stage=el.querySelector('.space-gpu'),labels=el.querySelector('.space-labels'),info=el.querySelector('.gpu-info')
  const area=el.querySelector('#lod-area'),machine=el.querySelector('#lod-machine'),status=el.querySelector('.rig-status')
  const wide=el.querySelector('[data-view=wide]')
  function setWide(value){
    if(!wide)return
    pose.wide=!!value
    el.classList.toggle('wide-scene',pose.wide)
    wide.textContent=pose.wide?'还原工作区':'专注观察'
    wide.setAttribute('aria-pressed',String(pose.wide))
    wide.title=pose.wide?'还原工作区，保留设备和观察角度':'放大三维现场，保留播放条'
  }
  setWide(pose.wide)
  const previous=canvas.parentNode,resume=refresh
  stage.append(canvas)
  let frame,shown,projector,drag,lastLabels,disposed=false,failed=false,raf=0
  const cameraPose=()=>pose.level===2?(pose.closeup??=front()):pose
  const fail=e=>{failed=true;console.warn('Goeteia 3D',e.message);info.textContent=e.message+' · 可切换至二维视图';info.classList.add('space-error')}
  function select(o){
    if(!o?.rig)return
    pose.subject=o.id
    if(machine)machine.value=o.id
    if(pose.level===2)schedule()
  }
  function switchLevel(level,o){
    if(!levels)return
    pose.level=level
    if(level===2){
      const scope=frame&&scopeFrame(frame,pose.area)
      const target=o??scope?.items.find(x=>x.rig&&x.id===pose.subject)??
        scope?.items.find(x=>x.rig&&x.drive?.active)??scope?.items.find(x=>x.rig)??devices[0]
      select(target)
    }
    area.value=pose.area
    area.hidden=level!==1;machine.hidden=level!==2;status.hidden=level!==2
    for(const button of el.querySelectorAll('button[data-lod]'))button.setAttribute('aria-pressed',String(+button.dataset.lod===level))
    el.querySelector('[data-view=labels]').disabled=level===2
    if(frame)onLevel(level===2?devices.find(x=>x.id===pose.subject):null)
    schedule()
  }
  if(levels){
    area.onchange=()=>{
      pose.area=area.value
      Object.assign(pose,iso(),pose.area?{pitch:.56,yaw:-.26}:{})
      onLevel();schedule()
    }
    machine.onchange=()=>{
      const target=devices.find(x=>x.id===machine.value)
      select(target)
      onLevel(target)
    }
    for(const button of el.querySelectorAll('button[data-lod]'))button.onclick=()=>switchLevel(+button.dataset.lod)
    switchLevel(pose.level,devices.find(x=>x.id===pose.subject))
  }
  function render(){
    raf=0
    if(disposed||failed||!host.draw||!stage.isConnected||canvas.parentNode!==stage||!frame)return
    const width=stage.clientWidth,height=stage.clientHeight
    if(width<60||height<80)return
    const scale=Math.min(2,devicePixelRatio||1)
    if(canvas.width!==Math.round(width*scale))canvas.width=Math.round(width*scale)
    if(canvas.height!==Math.round(height*scale))canvas.height=Math.round(height*scale)
    try{
      const selected=pose.level===2&&frame.items.find(o=>o.rig&&o.asset===pose.subject)
      const state=selected?loadDetail(selected.rig).status:''
      const angle=cameraPose()
      if(selected){
        const o={...selected,turn:0,x:selected.width/2,z:selected.depth/2}
        const layout={width:o.width,depth:o.depth}
        shown={...frame,layout,items:[o],lod:state==='ready'?2:1,moves:[]}
        const margin=Math.min(width*.26,216)
        projector=camera(width,height,layout.width,layout.depth,{...angle,
          zoom:angle.zoom*Math.min(.84,1-margin/width),dx:angle.dx-(width>=630?margin*.36:0),dy:angle.dy+10},o.height*1.19,o.height*.48)
      }else{
        shown={layout:plan.layout,...(pose.level===1?scopeFrame(frame,pose.area):frame),lod:pose.level}
        projector=camera(width,height,shown.layout.width,shown.layout.depth,angle)
      }
      const {boxes,rollers,detail=[],motion}=build(shown)
      if(!host.draw(projector.vp,boxes,rollers,detail))throw Error('三维绘制失败')
      const data=canvas.dataset
      data.instances=boxes.length/9
      data.seq=frame.seq
      data.lod=shown.lod
      // Two machines can share a cached profile. Identify the actual
      // rendered subject and pose together, only after the draw completed.
      data.subject=selected?.asset??''
      data.profile=selected?.rig?.id??''
      data.asset=state
      data.token=selected?.token||''
      data.phase=motion?.phase??0
      data.worked=motion?.elapsed??0
      data.active=!!motion?.active&&!frame.stale
      if(selected){
        const o=selected,m=o.twins[0].motions[0],l=o.lots?.[0]
        const progress=motion?Math.round(motion.phase*100):0
        const key=[o.id,o.badge,l?.id,o.token,state,o.drive?.equipment,o.clip?.title,m?.period,o.watch,!!motion?.active,frame.stale].join('|')
        if(status.dataset.current!==key){
          status.dataset.current=key
          status.innerHTML=`<strong>${esc(o.rig.label)}</strong>
            <span class="${o.state||''}"><i></i>${esc(o.badge||'空闲')}${o.token?' · #'+o.token:''}</span>
            ${l?`<span>${esc(l.step)} · ${esc(l.id)}${o.lots.length>1?' 等 '+o.lots.length+' 批':''}</span>
              <small>${esc(l.order)} · ${esc(l.sku)} × ${l.qty}</small>`:''}
            <b>${esc(o.clip?.title??'静态模型')}${m?' · '+m.period/1000+' s':''}</b>
            <progress aria-label="动作相位" max="100" value="0" ${m?'':'hidden'}></progress>
            ${o.drive&&m?'<small class="rig-clock">本次加工累计 <output></output></small>':''}
            <small>${frame.stale?'连接超时 · 姿态冻结':state==='failed'?'精细模型不可用 · 显示工位':state==='loading'?'正在载入精细模型…':
              !motion.active&&o.drive?.equipment==='Unknown'?'失联 · 最后已知姿态':
              (motion.active?'按事件推算':'静止')+' · 动作示意'}</small>
            ${o.clip&&Number.isFinite(o.watch)?`<button type="button" class="btn" data-act="watch" data-arg="${o.watch}" title="定位开工并按 1× 播放">原速观察　1×</button>`:''}
            ${state==='failed'?'<button type="button" class="btn" data-retry>重新加载模型</button>':''}`
          const retry=status.querySelector('[data-retry]')
          if(retry)retry.onclick=()=>{cache.delete(o.rig.id);schedule()}
        }
        status.querySelector('progress').value=progress
        const elapsed=status.querySelector('output')
        if(elapsed)elapsed.textContent=(motion.elapsed/1000).toFixed(2)+' s'
      }
      info.textContent=(levels?'LOD '+shown.lod+' · ':'')+Math.round(angle.zoom*100)+'% · 拖动旋转 / Shift 平移 / 滚轮缩放'
      const tags=selected?'':shown.items.map((o,i)=>{
        const [x,y]=projector.screen(o.x,(o.y??0)+o.height,o.z)
        return `<button type="button" data-pick="${i}" class="space-tag ${o.state||''}" style="left:${x}px;top:${y-(o.offset??0)}px" title="${esc(o.description||o.label)}">
          <i></i>${esc(o.id)}${o.badge?`<em>${esc(o.badge)}</em>`:''}</button>`
      }).join('')
      if(tags!==lastLabels){labels.innerHTML=tags;lastLabels=tags}
    }catch(e){fail(e)}
  }
  function schedule(){if(!disposed&&!raf)raf=requestAnimationFrame(render)}
  refresh=schedule
  ;(ready??=start()).then(schedule,fail)
  const observer=new ResizeObserver(schedule)
  observer.observe(stage)
  stage.onpointerdown=e=>{
    stage.setPointerCapture(e.pointerId)
    drag={x:e.clientX,y:e.clientY,pan:e.shiftKey,origin:{...cameraPose()},moved:false}
  }
  stage.onpointermove=e=>{
    if(!drag)return
    const x=e.clientX-drag.x,y=e.clientY-drag.y,angle=cameraPose()
    if(Math.hypot(x,y)<4&&!drag.moved)return
    drag.moved=true
    if(drag.pan){angle.dx=drag.origin.dx+x;angle.dy=drag.origin.dy+y}
    else{angle.yaw=drag.origin.yaw-x/155;angle.pitch=clamp(drag.origin.pitch+y/160,.06,Math.PI/2)}
    schedule()
  }
  stage.onpointercancel=()=>{drag=null}
  function hit(o){if(o){select(o);pick(o)}}
  stage.onpointerup=e=>{
    const r=stage.getBoundingClientRect(),o=drag&&!drag.moved&&projector?.pick(e.clientX-r.left,e.clientY-r.top,shown.items)
    drag=null
    hit(o)
  }
  const zoom=f=>{const view=cameraPose();view.zoom=clamp(view.zoom*f,.45,5);schedule()}
  stage.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY/650))}
  labels.onclick=e=>{const b=e.target.closest('[data-pick]');if(b)hit(shown.items[+b.dataset.pick])}
  el.querySelector('.space-tools').onclick=e=>{
    const v=e.target.dataset.view
    if(v==='labels')labels.hidden=!labels.hidden
    if(v==='wide'){setWide(!pose.wide);wide.focus({preventScroll:true})}
    if(v==='in'||v==='out')zoom(v==='in'?1.2:1/1.2)
    if(v==='top'||v==='iso')Object.assign(cameraPose(),iso(),v==='top'?{yaw:0,pitch:Math.PI/2}:{})
    schedule()
  }
  return {pose,select,focus(o,wide=false){if(wide)setWide(true);switchLevel(2,o)},update(data){frame=data;schedule()},dispose(){
    disposed=true;observer.disconnect();cancelAnimationFrame(raf);el.classList.remove('wide-scene')
    if(refresh===schedule)refresh=null
    if(canvas.parentNode===stage){
      canvas.remove()
      if(previous?.isConnected){previous.append(canvas);refresh=resume;resume?.()}
    }
  }}
}
