import {by,locationKey,routeOf,geo,editablePool,selectedSpan,selected,physical} from './model.js'
import {dimensions,conflict} from '../../../web/layout-model.js'

export function pointAt(svg,e){
  const {x,y}=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse())
  return {x:Math.round(x*100),z:Math.round(y*100)}
}
function intent(s,source,e){
  const target=e.target,m=s.model,r=routeOf(s),{go,id}=source
  const node=go==='object'&&s.idx.nodes.get(id)
  const product=target.closest('[data-product]'),step=target.closest('[data-step]'),slot=target.closest('[data-stage]')
  const plan=target.closest('svg.plan'),tree=target.closest('.tree [data-go=object]')
  const dest=tree&&s.idx.nodes.get(tree.dataset.id)
  if(s.original||s.edit)return {error:'请先返回提案并结束待配置的操作。'}
  if(go==='create'&&dest){
    const valid=dest.type==='place'?({shop:['line','asset'],line:['station','asset'],station:['asset'],store:['bin']})[dest.obj.kind]:
      dest.type==='recipe'?['op']:dest.type==='part'&&dest.obj.kind!=='buy'?['recipe','bom']:[]
    if(valid?.includes(id))return {kind:id,k:dest.key,el:tree,label:'在 '+dest.label+' 下新建'}
  }
  if(plan&&s.doc==='space'){
    const point=pointAt(plan,e),l=m.layouts[0]
    if(point.x<0||point.z<0||point.x>l.width||point.z>l.depth)return {error:'请放在厂房平面内。'}
    const here={point,el:plan,label:`中心 ${point.x}, ${point.z} mm`}
    if(go==='create'&&['asset','bin'].includes(id))return {...here,kind:id,label:`新建${id==='asset'?'设备':'库位'} · ${here.label}`}
    if(node&&(node.type==='asset'&&by(m.pools,node.obj.pool)?.kind==='machine'||node.type==='place'&&node.obj.kind==='bin')){
      const geometry=geo(m,node.obj.id)
      return {...here,k:id,geometry,bin:node.type==='place',kind:geometry?'move':'placeObject',label:`${geometry?'移动':'放置'} ${node.label} · ${here.label}`}
    }
  }
  if(product&&node?.type==='part'&&node.obj.kind!=='finish'&&node.obj.id!==product.dataset.product){
    return {kind:'bom',el:product,values:{product:product.dataset.product,material:node.obj.id},label:`加入清单 · ${node.label}`}
  }
  if(step&&node?.type==='pool'&&node.obj.kind==='machine'){
    if(!editablePool(s,r,r.steps[+step.dataset.step]))return {error:'教学基线或已绑定工序不能在这里改写能力。'}
    return {kind:'editOp',k:step.dataset.id,el:step,values:{pool:node.obj.id},label:`设为能力要求 · ${node.label}`}
  }
  if(slot&&node?.type==='asset')return {kind:'rebind',k:s.unit,el:slot,stage:slot.dataset.stage,asset:node.obj.id,label:`核对槽位绑定 · ${node.label}`}
  const sheet=target.closest('.sheet'),area=sheet||target.closest('.board')
  if(area&&go==='create'){
    if((s.doc==='ppr'&&['part','recipe','op','bom'].includes(id)||id==='unit'&&['ppr','unit'].includes(s.doc))){
      if(id==='unit'&&s.segment)return {kind:id,el:area,direct:true,range:selectedSpan(s),label:'用所选工序定义制造单元'}
      return {kind:id,el:product||area,label:id==='op'?'追加工序至路线末尾':'新建 · '+source.text}
    }
    if(['space','overview'].includes(s.doc)&&['shop','line','station','pool','shift','store'].includes(id))return {kind:id,el:area,label:'新建 · '+source.text+'（不改变几何）'}
  }
  if(step&&go==='template')return {kind:'template',template:id,el:step,values:{after:r.steps[+step.dataset.step].id},label:'在此后插入 · '+source.text}
  if(sheet&&['ppr','unit'].includes(s.doc)&&(go==='reuse'||node?.type==='definition')){
    const definition=node?node.obj.id:id
    return {kind:'deploy',definition,el:sheet,label:'核对定义 · '+definition,...(s.segment?{range:selectedSpan(s),direct:true}:{})}
  }
  return {error:'此处不能放置。请选空间平面、产品标题、工序或部署槽位，或直接点选组件。'}
}
function outline(svg,{kind,geometry,point,bin},pending=false){
  const rect=document.createElementNS(svg.namespaceURI,'rect')
  const [w,d]=geometry?dimensions(geometry):[kind==='bin'||bin?1600:2400,1200]
  for(const [k,v] of Object.entries({x:point.x-w/2,y:point.z-d/2,width:w,height:d}))rect.setAttribute(k,v/100)
  rect.classList.add(pending?'pending-shape':'ghost');svg.append(rect);return rect
}
// Keep the unconfirmed footprint visible while editing millimetres. The real
// drawing and the exported model still come from the last confirmed proposal.
export function showPlacement(app,s){
  const svg=app.querySelector('.plan')
  if(!svg||s.doc!=='space'||s.original)return
  svg.querySelector('.pending-shape')?.remove()
  const form=app.querySelector('.configuring form:has(.geometry:not(:disabled)),#move')
  const old=app.querySelector('.position-note');if(old)old.remove()
  if(!form||form.id==='move'&&!s.coords.has(s.key))return
  const {x,z,width,depth}=form.elements
  if(!x.value||!z.value)return
  const point={x:+x.value,z:+z.value},prev=form.id==='move'?geo(s.model,selected(s).obj.id):null
  const geometry=prev||{asset:'',width:width?+width.value:1600,depth:depth?+depth.value:1200,turn:0}
  if(!geometry.width||!geometry.depth)return
  const shape=outline(svg,{point,geometry},true)
  const message=conflict(s.model.layouts[0],physical(s.model.layouts[0]).map(o=>({...o,id:o.asset||o.bin})),[{...geometry,...point,id:prev?.asset||prev?.bin||'待放置对象'}])
  const note=document.createElement('span');note.className='position-note';note.textContent=message||`待确认 · ${point.x}, ${point.z} mm`
  if(message){shape.classList.add('invalid');note.classList.add('invalid')}
  app.querySelector('.board').append(note)
}
export function gestures(app,current,accept,report){
  let source,drag,pointer
  const clean=()=>{app.querySelectorAll('.landing').forEach(x=>x.classList.remove('landing'));app.querySelector('.ghost')?.remove();app.querySelector('.drag-tip')?.remove()}
  const end=()=>{source=null;drag=null;pointer=null;clean()}
  function preview(e){
    clean();const next=intent(current(),source,e)
    next.el?.classList.add('landing')
    if(next.point)outline(next.el,next)
    const tip=document.createElement('div');tip.className='drag-tip'+(next.error?' invalid':'');tip.textContent=next.error||next.label
    app.append(tip);return next
  }
  function drop(e){
    const next=intent(current(),source,e);end()
    if(next.error)return report(next.error)
    accept(next)
  }
  app.addEventListener('dragstart',e=>{
    const el=e.target.closest('[draggable=true]');if(!el)return
    source={...el.dataset,text:el.textContent};e.dataTransfer.setData('text/plain',el.textContent);e.dataTransfer.effectAllowed='copyMove'
  })
  app.addEventListener('dragover',e=>{
    if(!source)return
    e.preventDefault();const next=preview(e);e.dataTransfer.dropEffect=next.kind==='move'?'move':'copy'
  })
  app.addEventListener('drop',e=>{e.preventDefault();if(source)drop(e)})
  app.addEventListener('dragend',end)
  // SVG elements do not have a native HTML draggable attribute. A short click
  // still selects. Only a deliberate drag proposes new centre coordinates.
  app.addEventListener('pointerdown',e=>{
    const el=e.target.closest('.plan [data-go=machine]'),s=current()
    if(el&&s.doc==='space'&&!s.original&&e.button===0&&e.pointerType==='mouse')pointer={id:locationKey(s.model,el.dataset.id),x:e.clientX,y:e.clientY}
    if(e.target.matches('.split')){
      e.target.setPointerCapture(e.pointerId);const shelf=e.target.parentElement
      const {bottom}=shelf.getBoundingClientRect(),height=shelf.parentElement.clientHeight
      e.target.onpointermove=ev=>resize(s,shelf,Math.round(100*(bottom-ev.clientY)/height))
      e.target.onlostpointercapture=()=>{e.target.onpointermove=null}
    }
  })
  app.addEventListener('pointermove',e=>{
    if(!pointer||!e.buttons)return
    if(!drag&&Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y)<6)return
    drag=true;source={go:'object',id:pointer.id};preview(e)
  })
  document.addEventListener('pointerup',e=>{if(!drag){pointer=null;return}
    const stop=event=>event.stopImmediatePropagation()
    app.addEventListener('click',stop,{once:true,capture:true});setTimeout(()=>app.removeEventListener('click',stop,true),0)
    drop(e)
  })
  // Starting a native HTML drag cancels the corresponding pointer stream.
  document.addEventListener('pointercancel',()=>{if(pointer)end()})
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&(pointer||source))end()})
  app.addEventListener('keydown',e=>{
    if(!e.target.matches('.split')||!['ArrowUp','ArrowDown'].includes(e.key))return
    e.preventDefault();resize(current(),e.target.parentElement,current().palette.size+(e.key==='ArrowUp'?4:-4))
  })
  function resize(s,el,value){
    s.palette.size=Math.max(28,Math.min(66,value));el.style.setProperty('--share',s.palette.size+'%')
    el.querySelector('.split').setAttribute('aria-valuenow',s.palette.size)
  }
}
