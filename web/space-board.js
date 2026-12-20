import {esc} from './ui.js'
import {glyphs} from './layout-canvas.js'
import {dimensions,bounds,intersects} from './layout-model.js'

// An orthographic drafting window. The parent's coordinates are never
// rounded through screen pixels. Off-scope objects are context only.
export function spaceBoard(scope,layout,selected,stage){
  const {width:w,depth:d,x,z}=scope
  const u=Math.max(w/Math.max(180,stage.clientWidth-88),d/Math.max(120,stage.clientHeight-88)),pad=44*u
  const label=(x,z,s,anchor='start')=>`<text x="${x}" y="${z}" text-anchor="${anchor}">${esc(s)}</text>`
  const ticks=[],step=Math.ceil(u*78/1000)*1000
  for(let i=0;i<=w;i+=step)ticks.push(label(i,-22*u,i/1000,'middle'))
  for(let j=step;j<=d;j+=step)ticks.push(label(-12*u,j,j/1000,'end'))
  const items=new Set(scope.machines),view={left:x,top:z,right:x+w,bottom:z+d}
  const machine=b=>{
    const [a,c]=dimensions(b),local=items.has(b),id=b.asset??b.bin
    if(!local&&!intersects(view,bounds(b)))return ''
    const tag=local?`data-device="${esc(id)}"`:'',focus=local&&selected?.device===id
    const characters=Math.floor((a/u-8)/14),caption=characters<id.length?'…'+id.slice(1-characters):id
    return `<g class="su-device${local?'':' su-other'}${focus?' su-selected':''}" ${tag} transform="translate(${b.x-x} ${b.z-z})">
      <title>${esc(id)}</title><rect x="${-a/2}" y="${-c/2}" width="${a}" height="${c}"/>
      <path transform="rotate(${b.turn*90}) scale(${b.width/100} ${b.depth/100}) translate(-50 -50)" d="${glyphs[b.shape||'rack']}"/>
      ${local&&characters>3&&c/u>58?label(0,c*.41,caption,'middle'):''}</g>`
  }
  const units=scope.children.map(a=>{
    if(a.empty)return ''
    const len=Math.floor(a.width/u/15),id=len>2&&a.id.length>len?a.id.slice(0,len-1)+'…':a.id
    return `<g data-region="${esc(a.id)}" class="su-region${selected?.region===a.id?' su-selected':''}" transform="translate(${a.x-x} ${a.z-z})">
      <title>${esc(a.id)}</title><rect width="${a.width}" height="${a.depth}"/>${len>2?label(0,-5*u,id):''}</g>`
  }).join('')
  return `<svg class="su-board" role="img" aria-label="局部图纸，标尺单位米" viewBox="${-pad} ${-pad} ${w+2*pad} ${d+2*pad}" style="--su-type:${u*14}px">
    <defs><pattern id="su-grid" patternUnits="userSpaceOnUse" width="1000" height="1000"><path d="M0 1000V0H1000"/></pattern>
    <clipPath id="su-bounds"><rect width="${w}" height="${d}"/></clipPath></defs>
    <rect class="su-sheet" width="${w}" height="${d}"/><rect width="${w}" height="${d}" fill="url(#su-grid)"/>
    ${label(-12*u,-22*u,'m','end')}${ticks.join('')}
    <g clip-path="url(#su-bounds)">${[...layout.machines,...layout.racks].map(machine).join('')}</g>${units}
    <path class="su-origin" d="M0 ${u*14}V0H${u*14}"/><g class="su-ghost"></g></svg>`
}

export function showPlacement(board,t,box,values,bad){
  const ghost=board.querySelector('.su-ghost'),x=+values.x,z=+values.z
  const width=+(values.width??box.width),depth=+(values.depth??box.depth)
  ghost.classList.toggle('su-conflict',bad)
  if(![x,z,width,depth].every(Number.isSafeInteger)||width<=0||depth<=0)return ghost.replaceChildren()
  ghost.innerHTML=`<rect x="${x}" y="${z}" width="${width}" height="${depth}"/>`+t.machines.map(b=>{
    const r=bounds(b),[w,d]=dimensions(b)
    return `<rect x="${x+r.left-box.x}" y="${z+r.top-box.z}" width="${w}" height="${d}"/>`
  }).join('')
}

export function bindBoard(board,scope,{select,move,enter,drop,notify}){
  let drag
  const ghost=board.querySelector('.su-ghost')
  const point=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(board.getScreenCTM().inverse())
  const snap=x=>Math.round(x/100)*100
  const get=e=>e.target.closest('[data-region],[data-device]')?.dataset
  board.ondragover=e=>{if(e.dataTransfer.types.includes('application/o2mes-space'))e.preventDefault()}
  board.ondrop=e=>{
    const key=e.dataTransfer.getData('application/o2mes-space')
    if(!key)return
    e.preventDefault();const p=point(e);drop(key,{x:snap(p.x),z:snap(p.y)})
  }
  board.onpointerdown=e=>{
    const k=get(e)
    if(!k||e.button||drag)return
    const a=k.region?scope.children.find(c=>c.id===k.region):scope.machines.find(b=>b.asset===k.device)
    drag={start:point(e),id:e.pointerId,a,key:{...k},x:e.clientX,z:e.clientY}
    board.setPointerCapture(drag.id)
  }
  board.onpointermove=e=>{
    if(!drag||e.pointerId!==drag.id)return
    const {a,start,key}=drag,p=point(e)
    if(!drag.next&&Math.hypot(drag.x-e.clientX,drag.z-e.clientY)<5)return
    const x=snap(a.x-scope.x+p.x-start.x),z=snap(a.z-scope.z+p.y-start.y)
    const [w,d]=key.region?[a.width,a.depth]:dimensions(a)
    drag.next={x,z}
    ghost.innerHTML=`<rect x="${key.region?x:x-w/2}" y="${key.region?z:z-d/2}" width="${w}" height="${d}"/>`
    notify(`${a.id??a.asset}　X ${x}　Z ${z} mm，松开检查全厂占地。`)
  }
  board.onpointerup=e=>{
    if(!drag||e.pointerId!==drag.id)return
    const {key,next}=drag;drag=null;ghost.replaceChildren()
    if(next)move(key,next)
    else select(key)
  }
  board.onpointercancel=board.onlostpointercapture=()=>{if(drag){drag=null;ghost.replaceChildren();notify('已取消拖动。')}}
  board.ondblclick=e=>{const k=get(e);if(k?.region)enter(k.region)}
  return ()=>{if(!drag)return false;board.onpointercancel();return true}
}
