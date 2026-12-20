import {esc,svg} from './ui.js'
import {workspace} from './projects.js'
import {viewport} from './viewport.js'
import {factoryGeometry} from './geometry.js'
import {engineeringIndex,objectKey,searchNodes} from './workbench-model.js'
import {geometryKey,conflict,withGeometry,transform,targets,spacing} from './layout-model.js'
import {blueprint,canvasController,annotate} from './layout-canvas.js'
import {relations} from './layout-relations.js'
import './layout-editor.css'

const tools=[['rotate','旋转 90°',1],['alignZ','水平对齐',2],['alignX','垂直对齐',2],['spaceX','横向等距',3],['spaceZ','纵向等距',3]]
const instruction='拖动空白平移，滚轮缩放，Shift 点选或拖框多选。松开后校验并保存草稿。'
const names={mill:'加工单元',bench:'工作台',line:'输送单元',oven:'封闭单元',probe:'检测台',pack:'包装单元',rack:'库位'}
const button=(key,text)=>`<button type="button" data-tool="${key}">${text}</button>`

export function mountLayout(el,inspector,model,plan,state,{lanes,edit,editTwin,saveLayout}){
  const {layout,items}=plan,index=engineeringIndex(model)
  const byKey=new Map(items.map(b=>[geometryKey(b),b]))
  state.snap??=100
  const initial=state.target===index.initial.key?null:state.target
  delete state.target
  let group=initial?targets(index,items,initial):(state.selection||[]).map(k=>byKey.get(k)).filter(Boolean)
  if(!initial&&!state.selection&&items.length)group=[items[0]]
  let mode='plan',gpu,graph,treeRoot
  const find=s=>el.querySelector(s)
  el.innerHTML=`<div class="space-editor plan-editor">
    <div class="space-bar"><div class="plan-panels">${button('tree','空间树')}${button('properties','属性')}</div><div class="plan-modes" role="group" aria-label="布局视图">
      ${button('plan','平面编辑')}${button('links','工艺关联')}<button id="space-toggle" type="button">三维预览</button></div>
      <span>${layout.width/1000} × ${layout.depth/1000} m${plan.provisional?' · 自动排布':''}</span>
      ${workspace().production?'':'<button type="button" data-act="space-studio">多级空间设计</button><button type="button" data-act="composition">制造组合设计器</button>'}
      <button id="space-lanes" type="button">搬运与缓冲</button><button id="space-bounds" type="button">厂房尺寸</button></div>
    <div class="plan-tools" role="group" aria-label="平面操作">
      <div>${button('out','−')}<output data-zoom></output>${button('in','＋')}${button('fit','全图')}${button('focus','定位')}</div>
      <label>吸附<select aria-label="吸附间距">${[1,10,100,500,1000].map(n=>`<option value="${n}" ${state.snap===n?'selected':''}>${n} mm</option>`).join('')}</select></label>
      <div>${button('grid','网格')}${button('labels','标注')}${button('lanes','通道')}</div>
      ${button('export','导出 SVG')}</div>
    <div class="space-stage">${blueprint(plan)}<div class="space-preview" hidden></div><div class="plan-links" hidden></div></div>
    <div class="space-note"><b></b><span role="status"></span></div></div>`
  const editor=find('.plan-editor'),drawing=find('.blueprint'),preview=find('.space-preview'),links=find('.plan-links')
  const tool=id=>find(`[data-tool="${id}"]`)
  function note(text,bad=false){
    const message=find('.space-note span')
    message.textContent=text
    message.classList.toggle('plan-error',bad)
  }
  function change(proposed){
    if(mode!=='plan'||!proposed.length)return
    const error=conflict(layout,items,proposed)
    if(error)return note(error,true)
    if(!proposed.some(b=>{const o=byKey.get(geometryKey(b));return o.x!==b.x||o.z!==b.z||o.turn!==b.turn}))return note('位置未改变。')
    saveLayout(withGeometry(layout,proposed))
  }
  const canvas=canvasController(drawing,plan,state,{selected:()=>group,choose,change,note})
  function panel(name=''){
    editor.dataset.panel=editor.dataset.panel===name?'':name
    for(const pane of ['tree','properties'])tool(pane).setAttribute('aria-pressed',String(editor.dataset.panel===pane))
  }
  for(const pane of ['tree','properties'])tool(pane).onclick=()=>panel(pane)
  panel()
  function markTree(){
    const keys=new Set(group.map(geometryKey))
    for(const row of treeRoot?.querySelectorAll('[data-plan-key]')||[]){
      const active=keys.has(row.dataset.planKey)
      row.setAttribute('aria-pressed',String(active))
      if(active&&keys.size===1)for(let p=row.closest('details');p;p=p.parentElement.closest('details'))p.open=true
    }
  }
  function choose(next,toggle=false){
    if(toggle){
      const set=new Set(group)
      for(const b of next)if(set.has(b))set.delete(b);else set.add(b)
      group=[...set]
    }else group=next
    if(mode!=='links')state.selection=group.map(geometryKey)
    canvas.mark();markTree()
    if(gpu){
      const selected=new Set(group)
      gpu.update({layout,items:items.map(o=>selected.has(o)?{...o,state:'focus'}:o),seq:0})
    }
    const b=group[0],multi=group.length>1
    tool('focus').disabled=!b
    find('.space-note b').textContent=`${mode==='links'?'关联轮廓':'已选'} ${group.length} / ${items.length}`
    note(mode==='plan'?instruction:mode==='links'?'能力关联不代表已派工。':'正交视口 · 拖动旋转，Shift 平移。模型预览不执行生产动作。')
    if(!b){
      inspector.innerHTML='<div class="plan-properties"><h3>尚未选择布局对象</h3><p>从左侧选择设备、库位或所属位置，也可在平面图中框选。</p></div>'
      return
    }
    const ops=[...new Set(group.flatMap(o=>[...index.nodes.get(geometryKey(o)).links]))]
    const location=index.nodes.get(geometryKey(b))
    const path=[]
    for(let n=b.asset?location.parent:location;n&&n.type!=='factory';n=n.parent)path.unshift(n.label)
    inspector.innerHTML=`<div class="plan-properties">
      <h3>${multi?'已选 '+group.length+' 个对象':esc(b.id+' · '+b.label)}</h3>
      <p>${multi?group.map(o=>esc(o.id)).join('、'):path.map(esc).join(' › ')}</p>
      ${group.length===2?`<h4>轮廓净距　${+spacing(...group).mm.toFixed(2)} mm</h4><p>平面最短距离，不代表安全净空。</p>`:''}
      <h4>${multi?'对齐基准 · '+esc(b.id):'位置与外形'}</h4>
      <p>中心　${b.x}, ${b.z} mm</p><p>宽深高　${b.width} × ${b.depth} × ${b.height} mm</p>
      <p>方向　${90*b.turn}° · ${names[b.shape]}</p>
      ${multi||mode==='links'?'':'<button class="btn" id="space-edit" type="button">调整位置与尺寸</button>'}
      ${mode==='plan'?`<div class="plan-transform">${tools.map(([id,label,min])=>`<button type="button" data-transform="${id}" ${group.length<min?'disabled':''}>${label}</button>`).join('')}</div>`:''}
      <h4>关联工序</h4>${ops.length?ops.map(op=>`<button type="button" class="plan-op" data-op-key="${esc(op.key)}">${esc(op.parent.label+' / '+op.label)}${svg('ChevronRight')}</button>`).join(''):'<p>没有设备能力关联。</p>'}
      ${ops.length?'<p>按能力组匹配，不代表已派工。</p>':''}
      ${b.asset&&!multi&&mode!=='links'?`<h4>三维模型与联动</h4><p>${esc(b.rig?.label??'通用外形')} · ${b.clip?esc(b.clip.title)+' · '+b.twins[0].motions[0].period+' ms':'静态'}</p>
      <button class="btn" id="space-rig" type="button">配置模型与动作</button>`:''}</div>`
    const controls=inspector.firstElementChild
    controls.onclick=e=>{
      const target=e.target.closest('button')
      if(!target)return
      if(target.id==='space-edit')return edit(b)
      if(target.id==='space-rig')return editTwin(b)
      if(target.dataset.opKey){panel();return switchMode('links',target.dataset.opKey)}
      if(target.dataset.transform){
        try{change(transform(group,target.dataset.transform))}catch(error){note(error.message,true)}
      }
    }
    if(gpu)gpu.select(b)
  }
  function locateKey(key,toggle=false){
    const node=index.nodes.get(key),matches=targets(index,items,key)
    if(!node)return false
    panel()
    if(mode!=='plan')switchMode('plan')
    choose(matches,toggle)
    if(group.length)canvas.fit(group)
    if(!matches.length)note(node.label+' 没有对应的设备或库位轮廓。',true)
    return true
  }
  function switchMode(next,key){
    if(gpu){state.pose=gpu.pose;gpu.dispose();gpu=null}
    graph?.dispose();graph=null
    if(mode==='links')group=state.selection.map(k=>byKey.get(k)).filter(Boolean)
    mode=next
    editor.dataset.mode=mode
    for(const id of ['plan','links'])tool(id).setAttribute('aria-pressed',String(id===mode))
    find('#space-toggle').setAttribute('aria-pressed',String(mode==='gpu'))
    drawing.toggleAttribute('hidden',mode!=='plan')
    preview.hidden=mode!=='gpu';links.hidden=mode!=='links'
    find('.plan-tools').hidden=mode!=='plan'
    if(mode==='gpu'){
      const pick=o=>{if(o)choose([items[o.index]])}
      gpu=viewport(preview,plan,factoryGeometry,pick,state.pose,pick)
    }else if(mode==='links'){
      const node=group[0]&&index.nodes.get(geometryKey(group[0]))
      const activeOp=key||node?.links.values().next().value?.key
      graph=relations(links,index,model,activeOp,k=>choose(targets(index,items,k)),locateKey)
    }else canvas.view()
    choose(group)
  }
  find('#space-lanes').onclick=lanes
  find('#space-bounds').onclick=()=>edit()
  find('#space-toggle').onclick=()=>switchMode(mode==='gpu'?'plan':'gpu')
  tool('plan').onclick=()=>switchMode('plan')
  tool('links').onclick=()=>switchMode('links')
  tool('out').setAttribute('aria-label','缩小');tool('in').setAttribute('aria-label','放大')
  tool('out').onclick=()=>canvas.zoom(.8);tool('in').onclick=()=>canvas.zoom(1.25)
  tool('fit').onclick=()=>canvas.fit();tool('focus').onclick=()=>canvas.fit(group)
  find('.plan-tools select').onchange=e=>{state.snap=Number(e.target.value)}
  for(const name of ['grid','labels','lanes']){
    const update=()=>{
      drawing.classList.toggle('no-'+name,state[name]===false)
      tool(name).setAttribute('aria-pressed',String(state[name]!==false))
    }
    tool(name).onclick=()=>{state[name]=state[name]===false;update()}
    update()
  }
  tool('lanes').disabled=!layout.lanes?.length
  tool('export').onclick=()=>downloadDrawing(editor,model,plan)
  switchMode('plan')
  if(initial)locateKey(initial)
  const listeners=new AbortController()
  el.closest('#studio').addEventListener('click',e=>{
    if(!e.target.closest('[data-act^="collapse-"]')||!tool('tree').offsetWidth)return
    e.stopPropagation();panel()
  },{capture:true,signal:listeners.signal})
  function tree(root,q){
    treeRoot=root
    const visible=searchNodes(index.nodes,q),open=new Set([...root.querySelectorAll('[data-branch][open]')].map(d=>d.dataset.branch))
    const render=n=>{
      if(visible&&!visible.has(n.key))return ''
      const kids=n.children.map(render).join('')
      const row=`<button type="button" data-plan-key="${esc(n.key)}">${esc(n.label)}<small>${esc(n.kind)}</small></button>`
      if(!kids)return row
      return `<details data-branch="${esc(n.key)}" ${q||open.has(n.key)||n===index.initial?'open':''}><summary>${svg('ChevronDown')}${row}</summary>${kids}</details>`
    }
    root.innerHTML=`<div class="plan-tree">${render(index.initial)||'<p>无匹配的空间对象。</p>'}</div>`
    root.firstElementChild.onclick=e=>{
      const key=e.target.closest('[data-plan-key]')?.dataset.planKey
      if(!key)return
      e.preventDefault();locateKey(key,e.shiftKey)
    }
    markTree()
  }
  return {tree,locate:(type,id)=>locateKey(objectKey(type,id)),dispose(){listeners.abort();canvas.dispose();graph?.dispose();gpu?.dispose()}}
}

function downloadDrawing(editor,model,plan){
  // Always project the model again at a fixed scale. Never serialize the live
  // viewport: it may be cropped, filtered, highlighted or mid-gesture.
  const {layout,provisional}=plan
  const stage=document.createElement('div')
  stage.hidden=true;stage.innerHTML=blueprint(plan)
  const drawing=stage.firstElementChild,unit=Math.max(layout.width,layout.depth)/1200,pad=48*unit
  annotate(drawing,layout,unit)
  drawing.setAttribute('viewBox',`${-pad} ${-pad} ${layout.width+2*pad} ${layout.depth+2*pad}`)
  drawing.setAttribute('width',Math.ceil(layout.width/unit)+96)
  drawing.setAttribute('height',Math.ceil(layout.depth/unit)+96)
  const clone=drawing.cloneNode(true),all=drawing.querySelectorAll('*')
  editor.append(stage)
  try{
    clone.querySelectorAll('*').forEach((node,i)=>{
      const style=getComputedStyle(all[i])
      for(const key of ['fill','stroke','stroke-width','stroke-dasharray','font-family','font-size','font-weight','display','vector-effect'])node.style.setProperty(key,style.getPropertyValue(key))
      for(const key of ['tabindex','data-node','role'])node.removeAttribute(key)
    })
  }finally{stage.remove()}
  clone.querySelector('.plan-box').remove()
  clone.querySelector('.plan-grid').style.fill='url(#mm)'
  clone.querySelectorAll('.plan-lane').forEach(n=>n.style.markerEnd='url(#lane-head)')
  const title=document.createElementNS(drawing.namespaceURI,'title')
  title.textContent=`${model.name} v${model.version} · ${layout.width} × ${layout.depth} mm${provisional?' · 自动排布，非实测':''}`
  clone.prepend(title)
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)],{type:'image/svg+xml'}))
  link.download=`${model.name}-v${model.version}-布局.svg`;link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
