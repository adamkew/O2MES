import {esc,svg} from './ui.js'
import {workspace} from './projects.js'
import {hierarchy} from './hierarchy.js'
import {floorPlan} from './space.js'
import {drawing,figures} from './workspaces/drawing.js'
import {head,icon,switches,btn,choice} from './workspaces/shared.js'
import {ancestry,searchNodes,objectKey} from './workbench-model.js'

const jump=(n,body,selected=false)=>`<button type="button" data-object="${esc(n.key)}" aria-pressed="${selected}">${body}</button>`
const path=n=>ancestry(n).map(x=>x.label).join(' / ')
function tree(index,selected,query,folded){
  const visible=searchNodes(index.nodes,query)
  const draw=n=>{
    if(visible&&!visible.has(n.key))return ''
    const label=jump(n,`<span>${esc(n.label)}</span><small>${esc(n.kind)}</small>`,n===selected)
    if(!n.children.length||visible)return `<li>${label}${visible&&n.children.length?`<ul>${n.children.map(draw).join('')}</ul>`:''}</li>`
    const open=!folded.has(n.key)
    return `<li><div><button type="button" aria-label="${open?'收起':'展开'}${esc(n.label)}" aria-expanded="${!!open}" data-fold="${esc(n.key)}">${svg(open?'ChevronDown':'ChevronRight')}</button>${label}</div>
      ${open?`<ul>${n.children.map(draw).join('')}</ul>`:''}</li>`
  }
  const group=(title,items)=>{
    const list=items.map(draw).join('')
    return list?`<h3>${title}</h3><ul>${list}</ul>`:''
  }
  return group('制造空间',index.spaces)+group('产品与工艺',index.products)+group('制造单元',index.definitions)||'<p role="status">未找到对象，请更换名称或编号。</p>'
}
const pair=(label,value)=>`<dt>${label}</dt><dd>${esc(value??'未记录')}</dd>`
function properties(n,model){
  const x=n.obj,org=model.operations[0]
  switch(n.type){
    case 'factory':return pair('企业',org?.enterprise)+pair('模型版次','v'+x.version)+pair('位置',x.places.length)+pair('资源',x.assets.length)+pair('工艺版本',x.recipes.length)
    case 'place':return pair('位置类型',n.kind)+pair('所属区域',ancestry(n)[1].area)+pair('上级位置',n.parent?.label||org?.id||model.name)
    case 'asset':{
      const asset=org?.physicalAssets.find(a=>a.equipment===x.id),person=org?.people.find(p=>p.resource===x.id)
      return pair('主要能力',x.pool)+pair('工作日历',x.shift)+pair('所在位置',x.place)+
        (person?pair('人员',person.name+' / '+person.id):pair('实物序列号',asset?.serial))
    }
    case 'part':return pair('物料编码',x.id)+pair('计量单位',x.unit)+pair('库位',x.bin)+pair('单位用量',x.bom.map(b=>b.part+' × '+b.qty).join('，')||'未配置子件')
    case 'definition':return pair('定义版次',x.revision)+pair('槽位',x.stages.map(s=>s.id).join(' → '))+pair('输入',x.inputs.map(p=>p.id).join('、')||'无')+pair('输出',x.outputs[0].id)
    case 'instance':return pair('定义',x.definition)+pair('空间',hierarchy(model).place(x.place))+pair('在制上限',x.wipLimit+' 批')+pair('槽位设备',x.equipment.map(a=>a.stage+' / '+a.asset).join('、'))
    case 'call':return pair('实例',x.instance)+pair('工艺',hierarchy(model).recipe(x.recipe))+pair('物料',x.materials.map(a=>a.port+' / '+a.part).join('、')||'无')
    case 'recipe':return pair('产品',n.parent.label)+pair('工序数',x.steps.length)+pair('模型版本','v'+model.version)
    case 'op':return pair('工艺版本',n.parent.label)+pair('周期',x.cycle+' ms')+pair('需要能力',x.requires.map(r=>r.pool).join('、'))+
      pair('用料',[...x.doses,...x.feeds].map(d=>d.qty==null?d.part+'（按 BOM）':d.part+' × '+d.qty).join('、')||'未配置')+
      pair('返工目标',x.rework==='-'?'未设置':x.rework)+pair('控制标准',x.controls.map(c=>c.standard).filter(k=>k!=='-').join('、')||'未指定')
  }
}
function associations(n,index){
  if(n.type==='definition'||n.type==='instance')return `<h3>${n.type==='definition'?'部署实例':'工艺调用'}</h3>${n.children.map(c=>jump(c,esc(c.label))).join('')||'<p>尚未配置</p>'}`
  if(n.type==='part'){
    // BOM is a DAG. Follow each occurrence back to the canonical part;
    // expand one level at a time, without copying parts under routes.
    const used=index.products.filter(p=>p.obj.bom.some(b=>b.part===n.obj.id))
    const item=(p,meta)=>jump(p,`<b>${esc(p.label)}</b><small>${esc(meta)}</small>`)
    return `<h3>工艺版本</h3>${n.children.map(c=>item(c,c.obj.steps.length+' 道工序')).join('')||'<p>没有自制工艺</p>'}
      <h3>制造清单 / ${esc(n.obj.id)}</h3>${n.obj.bom.map(b=>{const c=index.nodes.get(objectKey('part',b.part));return item(c,`${b.part} × ${b.qty} ${c.obj.unit} / ${c.obj.bom.length} 个下级件`)}).join('')||'<p>无下级件</p>'}
      ${used.length?'<h3>上级装配</h3>'+used.map(p=>item(p,p.obj.id)).join(''):''}`
  }
  if(n.type==='factory')return `<h3>车间与仓储</h3><div class="wb-line">${n.children.map((x,i)=>{
    const locations=x.children.filter(c=>c.type==='place')
    return jump(x,`<b>${String(i+1).padStart(2,'0')}</b><span>${esc(x.label)}<small>${esc(locations.map(c=>c.label).join('、')||x.kind)}</small></span><span>${x.links.size?'关联 '+x.links.size+' 道工序':'查看位置'}</span>`)
  }).join('')}</div><p>按空间归属展开。工艺路线在产品下维护，可跨车间使用。</p>`
  if(n.type==='recipe')return `<h3>工序定义顺序</h3><div class="wb-line">${n.children.map((op,i)=>
    jump(op,`<b>${String(i+1).padStart(2,'0')}</b><span>${esc(op.label)}<small>${esc(op.obj.requires.map(x=>x.pool).join('、'))}</small></span><span>${esc([...new Set([...op.links].map(x=>x.obj.place))].join('、')||'无匹配位置')}</span>`)).join('')}</div><p>位置按能力组列出；实际派工、分支和返工请查试制记录。</p>`
  const children=n.children.length?`<h3>下级位置与资源</h3>${n.children.map(x=>jump(x,`${esc(x.label)}<small>${esc(x.kind)}</small>`)).join('')}`:''
  return `${children}<h3>${n.type==='op'?'相关资源及位置':'关联工序'}</h3>
    ${[...n.links].map(x=>jump(x,`${esc(x.label)}<small>${esc(path(x.parent))}</small>`)).join('')||'<p>没有匹配的能力引用。</p>'}
    <p>按能力组和登记技能关联，未核验在岗、资格有效期或占用情况。</p>`
}
// All three views point to canonical objects, not predicted production visits.
function processDocument(route,n,tab){
  if(!route)return ''
  const tabs=['工艺路线','工序用料','关联资源'].map((title,i)=>choice('route-panel',i,title,tab)).join('')
  const steps=route.children.map((op,i)=>{
    let detail=esc(op.obj.cycle)+' ms'
    if(tab===1){
      const inputs=[...op.obj.doses,...op.obj.feeds]
      detail=inputs.map(x=>esc(x.part+' × '+(x.qty??'按 BOM'))).join('、')||'无直接用料'
    }else if(tab===2)detail=[...op.links].map(a=>esc(a.label)).join('、')||'无匹配资源'
    return jump(op,`<b>${String(i+1).padStart(2,'0')}</b><span>${esc(op.label)}</span><small>${detail}</small>`,n===op)
  }).join('')
  return `<div class="process-doc"><div class="tabs">${tabs}<small>${esc(route.parent.label)}　/　${esc(route.label)}</small></div><div class="process-line" data-scroll="process">${steps}</div></div>`
}
export function engineering(state,model,task){
  const {index,query,folded}=state,n=index.nodes.get(state.key)
  const edit=(action,label)=>task('master-data',label,'@'+JSON.stringify([action,n.key]))
  const related=n.type==='part'?n.children:[...n.links].filter(x=>x.type==='op')
  const op=n.type==='op'?n:related.length===1&&related[0].type==='op'?related[0]:null
  const route=op?.parent||(n.type==='recipe'?n:n.type==='part'&&related.length===1?related[0]:null)
  const choose=related.length>1&&!route?`<label>选择目标工艺<select data-pick="route"><option value="">请选择产品、工艺或工序</option>${related.map(x=>`<option value="${esc(x.key)}">${esc(path(x))}</option>`).join('')}</select></label>`:''
  const context=JSON.stringify([route?.obj.id,op?.obj.id])
  const composition=workspace().production?'':(route?task('composition','制造组合设计器',context):'')+task('unit-studio','制造单元设计器',context)
  const coordination=workspace().production||!route?'':task('coordination','用料与资源',JSON.stringify([route.obj.id,op?.obj.id,'matrix']))
  const space=workspace().production?'':task('space-studio','多级空间设计',n.type==='place'?n.obj.id:n.type==='asset'?n.obj.place:'')
  const next={shop:'产线',line:'工位',store:'库位'}[n.obj.kind]
  let canvas='',library=''
  if(state.professional){
    const {layout,provisional,items}=floorPlan(model)
    const selected=n.type==='op'?[...n.links].map(a=>a.key):[n.key]
    const plan={...layout,machines:items.filter(i=>i.asset),racks:items.filter(i=>i.bin)}
    const options={flat:!!state.flat,zoom:state.zoom,selected,active:[]}
    canvas=`<div class="documents">${icon('LayoutGrid')}工程总图${space}${coordination}${composition}</div>
      <div class="ide-view">${head('全厂布局',`<div class="actions">${switches('flat',['轴测','平面'],state.flat)}${btn('zoom','out',icon('Minus'),'ib','aria-label="缩小"')}${btn('zoom','reset',Math.round(state.zoom*100)+'%')}${btn('zoom','in',icon('Plus'),'ib','aria-label="放大"')}</div>`,2)}
      ${figures(plan)}${drawing(plan,options)}<small>${n.type==='op'?`能力关联 ${items.filter(i=>selected.includes(objectKey(i.asset?'asset':'place',i.asset??i.bin))).length} 个图上对象 · 非派工　`:''}${provisional?'自动排布 · 非实测':'模型布局'}　${items.length} 个对象　${layout.width/1000} × ${layout.depth/1000} m</small></div>${processDocument(route,n,state.routePanel??0)}`
    library=`<details class="library" open><summary>组件库</summary><div>${[['place','位置与组织'],['asset','设备与工位'],['part','产品与物料'],['op','工艺与投料'],['pool','能力组'],['person','人员与资格']].map(([id,title])=>task('master-data',title,id)).join('')}</div></details>`
  }
  return `<div class="wb-grid"><div class="wb-tree"><label>工程对象<input type="search" data-search aria-label="搜索工程对象" placeholder="搜索对象、能力或编号" value="${esc(query)}"></label>
    <div class="wb-scroll">${tree(index,n,query,folded)}</div>${library}</div>
    <section data-scroll="main">${canvas}<p>${esc(n.type==='factory'?model.operations[0]?.enterprise||'工厂模型':path(n))}</p><h2>${esc(n.type==='recipe'?n.parent.label:n.label)}</h2>
      <div class="wb-relations">${associations(n,index)}</div>
      <div class="readiness"><div><strong>正在核对版本…</strong><span></span></div>${task('releases','核对发布条件')}</div>
      <h3>工程配置</h3><div class="wb-actions wb-tools">${task('schema','元模型与对象')}${task('behavior','工序规则')}${task('standard-work','标准库与作业设计')}${task('compose-action','组合制造动作')}${task('case-board','质量审理应用')}${task('enterprise-governance','企业标准与工程变更')}${task('validation','验证实验')}${task('study','增配对比')}${task('scenario','编辑场景')}${task('desk','核对草稿事件','draft')}</div></section>
    <section data-scroll="side"><h3>对象属性</h3><strong>${esc(n.label)}</strong><dl>${properties(n,model)}</dl>
      <div class="wb-actions">${['definition','instance','call'].includes(n.type)?'':edit('edit','编辑对象')}${n.type==='factory'?edit('shop','新增车间')+edit('store','新增仓库'):''}${n.type==='place'?(next?edit('place','新增'+next):'')+edit('asset','登记资源'):''}
      ${state.professional?task('language',n.type==='op'?'引用与变更':n.type==='recipe'?'调整工序顺序':'工程核对',n.key):''}
      ${n.type==='recipe'?edit('op','新增工序'):n.type==='part'&&n.obj.kind!=='buy'?edit('recipe','新增工艺'):''}</div>
      ${n.type==='factory'&&model.operations.length?'<p>新增车间或仓库后，需在同一草稿中补充运营区域。</p>':''}
      <h3>工程工具</h3>${choose}<div class="wb-actions wb-tools">${state.professional?'':task('new-factory','自主建厂')+task('master-data','位置与组织','place')+task('master-data','能力组','pool')+task('master-data','产品与物料','part')}${task('locate-layout','制造空间布局',n.key,true)}${state.professional?'':space+composition+coordination}${task('business-designer','业务应用')}${task('master-data','业务流程','workflow')}${[['op','工艺与投料'],['program','设备程序'],['asset','设备与工位'],['person','人员与资格'],['standard','检验标准'],['stock','期初库存'],['service-plan','维修计划'],['job','期初工单']].filter(([k])=>!state.professional||!['op','asset','person'].includes(k)).map(([k,l])=>task('master-data',l,k)).join('')}</div>
    </section></div>`
}
