import {esc} from './ui.js'
import {bounds,intersects,envelope,dimensions,moved,conflict,spacing,geometryKey} from './layout-model.js'

// Decorative strokes in local, normalized coordinates. The envelope alone is
// authoritative. Symbols use the schema shape, never a project or resource ID.
export const glyphs={
  mill:'M10 16H90V77H10Z M23 16V77M77 16V77 M40 27H60V48H40Z M50 48V58 M31 62H69',
  bench:'M8 20H92V74H8Z M8 34H92 M16 34V74M84 34V74 M31 45H69V63H31Z',
  oven:'M7 13H93V79H7Z M16 23H84V69H16Z M35 32L29 47L35 60M52 32L46 47L52 60M69 32L63 47L69 60',
  line:'M6 20H94V72H6Z M15 20V72 M25 20V72 M35 20V72 M45 20V72 M55 20V72 M65 20V72 M75 20V72 M85 20V72',
  probe:'M12 14H88V76H12Z M22 14V76 M78 14V76 M22 31H78 M50 31V50 M45 51H55M33 62H67',
  pack:'M13 18H87V74H13Z M13 18L34 35H66L87 18 M34 35V57H66V35 M13 74L34 57 M66 57L87 74',
  rack:'M6 16H94V78H6Z M28 16V78M50 16V78M72 16V78M6 47H94'
}
const clamp=(n,lo,hi)=>Math.min(Math.max(n,lo),hi)
function symbol(b){
  const [w,d]=dimensions(b)
  return `<g class="plan-item ${b.shape}" tabindex="0" role="button" aria-label="${esc(b.id)}" data-node="${b.index}" transform="translate(${b.x} ${b.z})">
    <title>${esc(b.id+' / '+b.label+' / '+b.place)}</title>
    <rect x="${-w/2}" y="${-d/2}" width="${w}" height="${d}" rx="${Math.min(130,d/10)}"/>
    <path class="plan-symbol" transform="rotate(${90*b.turn}) scale(${b.width/100} ${b.depth/100}) translate(-50 -50)" d="${glyphs[b.shape]}"/>
    <path class="plan-front" d="M-5 48h10l-5 -10z" transform="rotate(${90*b.turn}) scale(${Math.min(b.width,b.depth)/100} ${b.depth/100})"/>
    <text text-anchor="middle" y="${d/2}" dy="1.3em">${esc(b.id)}</text>
    <text class="sub" text-anchor="middle" y="${d/2}" dy="2.85em">${esc(b.label)}</text></g>`
}
function lanePaths({layout,items}){
  const machines=new Map(items.filter(x=>x.asset).map(x=>[x.asset,x]))
  return (layout.lanes||[]).map(l=>{
    const a=machines.get(l.origin),b=machines.get(l.destination)
    if(!a||!b)return ''
    const [w,d]=dimensions(b),horizontal=a.z===b.z
    const end=horizontal?`H${b.x-Math.sign(b.x-a.x)*w/2}`:`H${b.x}V${b.z-Math.sign(b.z-a.z)*d/2}`
    return `<path class="plan-lane${l.enabled==='on'?'':' inactive'}" marker-end="url(#lane-head)" d="M${a.x} ${a.z}${end}"><title>${esc(l.id)} · ${Math.abs(a.x-b.x)+Math.abs(a.z-b.z)} mm</title></path>`
  }).join('')
}
export function blueprint(plan){
  const {layout,items}=plan
  return `<svg class="blueprint" role="group" aria-label="制造空间平面图，单位毫米" xmlns="http://www.w3.org/2000/svg">
    <defs><pattern id="mm" width="1000" height="1000" patternUnits="userSpaceOnUse"><path d="M0 1000V0H1000"/></pattern>
    <marker id="lane-head" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z"/></marker></defs>
    <rect class="plan-boundary" width="${layout.width}" height="${layout.depth}"/>
    <path class="plan-grid" d="M0 0H${layout.width}V${layout.depth}H0Z" fill="url(#mm)"/>
    <g class="plan-ruler"></g><g class="plan-lanes">${lanePaths(plan)}</g>
    ${items.map(symbol).join('')}<rect class="plan-box" width="0" height="0"/></svg>`
}

export function annotate(svg,layout,unit,area={left:0,top:0,right:layout.width,bottom:layout.depth}){
  const ticks=[`<text x="${-12*unit}" y="${-12*unit}" text-anchor="end">m</text>`]
  const step=Math.max(1,Math.ceil(64*unit/1000))*1000
  for(let x=Math.max(0,Math.floor(area.left/step))*step;x<=Math.min(layout.width,area.right);x+=step)
    ticks.push(`<text x="${x}" y="${-12*unit}" text-anchor="middle">${x/1000}</text>`)
  for(let z=Math.max(1,Math.floor(area.top/step))*step;z<=Math.min(layout.depth,area.bottom);z+=step)
    ticks.push(`<text x="${-10*unit}" y="${z}" text-anchor="end">${z/1000}</text>`)
  svg.querySelector('.plan-ruler').innerHTML=ticks.join('')
  svg.style.setProperty('--plan-type',`${12*unit}px`)
  svg.style.setProperty('--plan-rule',`${unit}px`)
}

export function canvasController(svg,plan,state,{selected,choose,change,note}){
  const {width,depth}=plan.layout,items=plan.items
  const nodes=[...svg.querySelectorAll('[data-node]')],stage=svg.parentElement
  const marquee=svg.querySelector('.plan-box')
  const measure=document.createElementNS(svg.namespaceURI,'path')
  measure.setAttribute('class','plan-measure');svg.append(measure)
  const camera=state.camera??={x:width/2,z:depth/2,zoom:1}
  let scale=1,base=1,gesture=null
  const coord=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse())
  const view=()=>{
    const w=stage.clientWidth,h=stage.clientHeight
    if(!w||!h)return
    base=Math.min(Math.max(1,w-100)/width,Math.max(1,h-100)/depth)
    scale=base*camera.zoom
    svg.setAttribute('viewBox',`${camera.x-w/scale/2} ${camera.z-h/scale/2} ${w/scale} ${h/scale}`)
    annotate(svg,plan.layout,1/scale,{left:camera.x-w/scale/2,right:camera.x+w/scale/2,top:camera.z-h/scale/2,bottom:camera.z+h/scale/2})
    for(const b of items){
      const [bw]=dimensions(b),node=nodes[b.index]
      node.classList.toggle('compact',bw*scale<74)
      node.classList.toggle('tiny',bw*scale<36)
    }
    stage.parentElement.querySelector('[data-zoom]').textContent=Math.round(camera.zoom*100)+'%'
  }
  function zoom(factor,point=camera){
    const next=clamp(camera.zoom*factor,.4,12),ratio=camera.zoom/next
    camera.x=point.x+(camera.x-point.x)*ratio
    camera.z=point.z+(camera.z-point.z)*ratio
    camera.zoom=next;view()
  }
  function fit(group){
    if(group?.length){
      const b=envelope(group)
      camera.x=(b.left+b.right)/2;camera.z=(b.top+b.bottom)/2
      camera.zoom=clamp(Math.min((stage.clientWidth-120)/(b.right-b.left),(stage.clientHeight-120)/(b.bottom-b.top))/base,.4,5)
    }else Object.assign(camera,{x:width/2,z:depth/2,zoom:1})
    view()
  }
  function mark(){
    const group=selected(),keys=new Set(group.map(b=>b.index))
    if(group.length===2){
      const {x1,x2,z1,z2}=spacing(...group)
      measure.setAttribute('d',`M${x1} ${z1}L${x2} ${z2}`)
    }else measure.removeAttribute('d')
    nodes.forEach((node,i)=>{
      node.classList.toggle('chosen',keys.has(i));node.setAttribute('aria-pressed',String(keys.has(i)))
    })
  }
  svg.onwheel=e=>{
    e.preventDefault();if(gesture)return
    const p=coord(e);zoom(Math.exp(-e.deltaY/600),{x:p.x,z:p.y})
  }
  const cancel=e=>{if(e.key==='Escape'&&gesture)end(false)}
  window.addEventListener('keydown',cancel)
  svg.onkeydown=e=>{
    const node=e.target.closest('[data-node]')
    if(!node||gesture)return
    const b=items[+node.dataset.node]
    if(['Enter',' '].includes(e.key)){e.preventDefault();choose([b],e.shiftKey);return}
    const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
    if(dir){
      e.preventDefault();if(e.repeat)return
      if(!selected().includes(b))choose([b])
      state.keyboard=geometryKey(b)
      change(moved(selected(),dir[0]*state.snap,dir[1]*state.snap,state.snap))
    }
  }
  svg.onpointerdown=e=>{
    if(gesture||e.button>1)return
    const n=e.target.closest('[data-node]'),b=n&&items[+n.dataset.node]
    const pan=e.button===1||(!b&&!e.shiftKey)||e.altKey
    if(b&&!pan){
      n.focus({preventScroll:true})
      if(e.shiftKey||e.metaKey||e.ctrlKey){choose([b],true);return}
      if(!selected().includes(b))choose([b])
    }
    delete state.keyboard
    gesture={pointer:e.pointerId,b,pan,start:coord(e),x:e.clientX,y:e.clientY,origin:{...camera}}
    svg.setPointerCapture(e.pointerId)
  }
  svg.onpointermove=e=>{
    if(!gesture||gesture.pointer!==e.pointerId)return
    const {x,y,origin,start,b,pan}=gesture
    if(!gesture.drag&&Math.hypot(e.clientX-x,e.clientY-y)<4)return
    gesture.drag=true
    if(pan){camera.x=origin.x-(e.clientX-x)/scale;camera.z=origin.z-(e.clientY-y)/scale;view();return}
    const p=coord(e)
    if(!b){
      const r=gesture.box={left:Math.min(start.x,p.x),right:Math.max(start.x,p.x),top:Math.min(start.y,p.y),bottom:Math.max(start.y,p.y)}
      for(const [k,v] of Object.entries({x:r.left,y:r.top,width:r.right-r.left,height:r.bottom-r.top}))marquee.setAttribute(k,v)
      return
    }
    const group=gesture.proposal=moved(selected(),p.x-start.x,p.y-start.y,state.snap)
    measure.removeAttribute('d')
    const error=conflict(plan.layout,items,group)
    for(const item of group){
      nodes[item.index].setAttribute('transform',`translate(${item.x} ${item.z})`)
      nodes[item.index].classList.toggle('invalid',!!error)
    }
    note(error||`X ${group[0].x}　Z ${group[0].z} mm · 松开校验并保存`,!!error)
  }
  function end(commit){
    if(!gesture)return
    const {pointer,box,proposal,b,drag,pan,origin}=gesture
    gesture=null
    if(svg.hasPointerCapture(pointer))svg.releasePointerCapture(pointer)
    marquee.setAttribute('width',0)
    if(!commit&&pan){Object.assign(camera,origin);view()}
    for(const item of proposal||[]){
      const old=items[item.index]
      nodes[item.index].setAttribute('transform',`translate(${old.x} ${old.z})`)
      nodes[item.index].classList.remove('invalid')
    }
    if(proposal)mark()
    if(!commit){note('已取消本次操作');return}
    if(box)choose(items.filter(item=>intersects(bounds(item),box)))
    else if(proposal)change(proposal)
    else if(!drag&&!pan&&b)choose([b])
  }
  svg.onpointerup=e=>{if(e.pointerId===gesture?.pointer)end(true)}
  svg.onpointercancel=svg.onlostpointercapture=e=>{if(e.pointerId===gesture?.pointer)end(false)}
  const observer=new ResizeObserver(view)
  observer.observe(stage);view()
  if(state.keyboard!==undefined){
    const target=selected().find(item=>geometryKey(item)===state.keyboard)
    if(target)nodes[target.index].focus({preventScroll:true})
    delete state.keyboard
  }
  return {view,zoom,fit,mark,dispose(){observer.disconnect();window.removeEventListener('keydown',cancel);end(false)}}
}
