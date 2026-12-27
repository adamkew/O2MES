import {btn,ib,icon,esc,empty,section,props,num,badge} from '../c2-b/ui.js'
import {spanOf,initialFields,checkSpan,candidates,commonPlaces,editCall,matchesPort,defineUnit} from '../../../web/unit-model.js'
import {allocations,canDose,timing} from '../../../web/coordination-model.js'
import {key,path,types,by,places,parents,parts,selected,routeOf,version,suggest,blank,checkText,change,position,unitChange,requireInput,editablePool,standards,selectedSpan} from './model.js'
const dialog=document.querySelector('dialog')
const field=(k,title,value='',extra='')=>`<label>${esc(title)}<input name="${k}" required maxlength="100" value="${esc(value)}" ${extra}></label>`
const number=(k,title,v,min=1,max=2147483647)=>field(k,title,v,`type="number" min="${min}" max="${max}" step="1"`)
// Keep the domain-specific form and source native integer bounds from Factory.
function integer(type,k,title,value){
  const {spec:[kind,min,max]}=types[type].fields.find(f=>f.key===k)
  if(kind!=='integer')throw Error(`${type}.${k} 不再是整数，请核对元模型。`)
  return number(k,title,value,+min,+max)
}
const options=(k,title,items,value='',placeholder='请选择',optional=false)=>`<label>${esc(title)}<select name="${k}" ${optional?'':'required'}><option value="">${placeholder}</option>${items.map(item=>{
  const [id,text]=Array.isArray(item)?item:[item.id,item.id]
  return `<option value="${esc(id)}" ${value===id?'selected':''}>${esc(text)}</option>`
}).join('')}</select></label>`
const row=(...fields)=>`<div class="pair">${fields.join('')}</div>`
const note=t=>`<small class="hint">${t}</small>`
const go=(kind,label,fill='')=>btn('supplement',kind,icon('Plus')+label,'link',`data-fill="${fill}"`)
function bindForm(form,submit){
  const target=form.querySelector('[role=alert]')
  form.onsubmit=e=>{e.preventDefault();if(!submit)return
    const values=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]))
    try{
      for(const el of form.elements)if(!el.matches(':disabled')&&el.required&&el.name&&!values[el.name])requireInput(false,'请填写有效内容。',el.name)
      submit(values)
    }catch(err){
      target.textContent=err.message
      const input=err.field&&form.elements.namedItem(err.field)
      if(input){input.setAttribute('aria-invalid','true');input.focus()}
      else target.scrollIntoView({block:'nearest'})
    }
  }
  form.oninput=e=>{e.target.removeAttribute('aria-invalid');target.textContent=''}
  return form
}
function side(host,title,content,primary,submit){
  host.innerHTML=`<h2>${icon('SlidersHorizontal')}${esc(title)}${badge('待配置','wait')}</h2>
    <form autocomplete="off"><div class="inside"><div class="fields">${content}</div></div>
    <div class="actions"><p role="alert" class="error"></p><div class="inline">${btn('cancel','', '取消','secondary')}<button class="primary">${primary}</button></div></div></form>`
  host.querySelector('h2').setAttribute('data-title',title)
  return bindForm(host.querySelector('form'),submit)
}
function show(title,content,submitLabel,submit,focus){
  dialog.innerHTML=`<div class="heading"><h2 id="dialog-title">${title}</h2>${ib('close','关闭','X')}</div>
  <form autocomplete="off"><div class="fields">${content}</div><p class="error" role="alert"></p>
  <div class="buttons">${btn('close','',submitLabel?'取消':'关闭','secondary')}${submitLabel?`<button class="primary">${submitLabel}</button>`:''}</div></form>`
  const form=bindForm(dialog.querySelector('form'),submit)
  if(!dialog.open)dialog.showModal()
  dialog.scrollTop=0
  ;(form.elements.namedItem(focus)||form.querySelector('input,select,button'))?.focus({preventScroll:true})
  return form
}
export const library=[['空间与设备',[['shop','车间','Factory'],['line','产线','Workflow'],['station','工位','SquareStack'],['store','仓库','Warehouse'],['bin','库位','Package'],['asset','设备','Cpu'],['pool','设备能力组','Layers'],['shift','周期班次','Clock']]],['产品与工艺',[['part','产品与物料','Box'],['bom','清单用料','Table2'],['recipe','工艺路线','Route'],['op','加工工序','GitBranch']]],['组合与部署',[['unit','制造单元','Component']]]]
const labels=Object.fromEntries(library.flatMap(g=>g[1]).map(([k,n])=>[k,n]))
const titles={batch:'批量编辑工序',editAsset:'编辑设备',template:'采用组合模板',new:'新建空白工程',editOp:'编辑工序',editPart:'编辑物料',allocate:'分配工序用料',quota:'调整单件定额',layout:'建立全厂布局',placeObject:'放置已有对象'}
const hall=()=>row(integer('layout','width','厂房宽度 / mm',24000),integer('layout','depth','厂房深度 / mm',14000))
function constraints(type){
  const t=types[type]
  return `<details><summary>${esc(t.label)} / ${esc(type)} · 类型约束</summary>${props(t.fields.map(f=>[esc(f.label),esc([f.spec].flat().join(' '))]))}${t.children.map(c=>`<p>${esc(c.key)} → ${esc(types[c.type].label)}　${c.min}…${c.max}</p>`).join('')}</details>`
}
function coords(l,point,asset,optional=true){
  if(!l)return note('当前无布局。先登记对象，之后可以建立厂房平面。')
  const width=asset?2400:1600,at=point||suggest(l,width,1200)
  return (optional?'<label class="inline"><input type="checkbox" name="defer">只登记，稍后放置</label>':'')+'<fieldset class="geometry"><legend>平面位置</legend>'+(asset?row(integer('footprint','width','占地宽 / mm',width),integer('footprint','depth','占地深 / mm',1200))+options('shape','设备外形',Object.entries({mill:'机床',bench:'工作台',oven:'热处理炉',line:'产线',probe:'检测台',pack:'包装台'}),'mill'):'')+
    row(integer(asset?'footprint':'rack','x','中心 X / mm',at.x),integer(asset?'footprint':'rack','z','中心 Z / mm',at.z))+note(`全厂坐标 ${l.width} × ${l.depth} mm；位置不会改变工位归属。`)+'</fieldset>'
}
function unitEditor(s,finish,mode,params){
  const m=s.model,sel=selected(s),call=mode==='rebind'?sel.obj:null
  const existing=mode==='deploy'?(by(m.unitDefinitions,params.definition)||sel.obj):null
  const make=call?editCall(m,call):null
  let r=routeOf(s),start=sel.type==='op'?r.steps.indexOf(sel.obj):null,end=start
  if(params.range){r=by(m.recipes,params.range.recipe);start=params.range.start;end=params.range.end}
  const getSpan=()=>{
    const span=spanOf(m,r?.id,start,end)
    if(existing)checkSpan(existing,span)
    return span
  }
  function choose(){
    const title=existing?`选段复用 · ${esc(existing.id)}`:'新建制造单元'
    const form=show(title,options('recipe','产品 / 工艺路线',m.recipes.map(a=>[a.id,`${by(m.parts,a.part).label} / ${a.id}`]),r?.id)+
      note('在原路线上依次点选起点和终点，或使用下方选择框。只链接已有工序，不复制路线。')+
      '<div class="band"></div>',existing?'核对部署':'定义槽位与端口',()=>{
        const span=getSpan(),draft={span,definition:existing?.id,fields:initialFields(span,existing)}
        if(existing)deploy(draft);else define(draft)
      })
    const band=form.querySelector('.band')
    function refresh(){
      if(!r){band.innerHTML=empty('请先选择工艺路线');return}
      const ops=r.steps.map((o,i)=>[String(i),`${num(i)} ${o.id}`])
      band.innerHTML=`<div class="range">${ops.map(([i,text])=>`<button type="button" data-range="${i}" aria-pressed="${start!=null&&+i>=start&&+i<=end}">${esc(text)}</button>`).join('')}</div>`+
        row(options('from','起点',ops,String(start)),options('to','终点',ops,String(end)))+
        `<p class="summary" role="status"></p>`
      const msg=band.querySelector('.summary')
      if(start!==null)try{const span=getSpan();msg.textContent=`已选 ${span.stages.length} 道工序，${span.inputs.length} 个输入端口。`}
      catch(err){msg.textContent=err.message;msg.classList.add('error')}
      band.querySelector('[name=from]').onchange=e=>{start=e.target.value===''?null:+e.target.value;if(start>end||end==null)end=start;refresh()}
      band.querySelector('[name=to]').onchange=e=>{end=e.target.value===''?null:+e.target.value;refresh()}
      form.querySelector('[role=alert]').textContent=''
    }
    let nextEnd=false
    form.elements.recipe.onchange=e=>{r=by(m.recipes,e.target.value);start=end=null;nextEnd=false;refresh()}
    band.onclick=e=>{const b=e.target.closest('[data-range]');if(!b)return
      const i=+b.dataset.range
      if(nextEnd&&i>=start){end=i;nextEnd=false}else{start=end=i;nextEnd=true}
      refresh();band.querySelector(`[data-range="${i}"]`).focus()
    }
    refresh()
  }
  function define(draft){
    const {span,fields:f}=draft
    const form=show('单元定义',note(`${span.recipe} / ${span.product.label}，${span.stages.length} 个槽位。仅创建定义不会部署设备。`)+
      row(field('definition','定义编号',f.definition),integer('unit-definition','revision','修订版次',f.revision))+
      span.stages.map(({op,checks},i)=>field('stage'+i,`${num(i)}  ${op.id} → 槽位`,f.stages[i])+(checks[0]?note(`${checks[0].standard} ${checks[0].lower}–${checks[0].upper} ${checks[0].unit}；返工目标 ${op.rework}，上限 ${op.limit} 次`):'')).join('')+
      span.inputs.map(({part},i)=>field('port'+i,`${part.label} → 输入端口`,f.ports[i])).join('')+field('output','在制输出端口',f.output)+
      '<label class="inline"><input name="only" type="checkbox" checked>仅加入定义，暂不部署</label>', '加入单元定义',v=>{
        checkText(v);const fields={...f,definition:v.definition,revision:v.revision,output:v.output,stages:span.stages.map((_,i)=>v['stage'+i]),ports:span.inputs.map((_,i)=>v['port'+i])}
        const next={...draft,fields};defineUnit(m,span,fields)
        if(v.only)finish(unitChange(s,next,true));else deploy(next)
      })
    form.elements.only.onchange=e=>form.querySelector('button.primary').textContent=e.target.checked?'加入单元定义':'下一步：部署与调用'
  }
  function deploy(draft){
    const {fields:f,span}=draft,d=by(m.unitDefinitions,draft.definition)||defineUnit(m,span,f)
    const available=span.stages.map(stage=>candidates(m,s.source.ir,span,stage))
    const common=commonPlaces(m,available)
    const form=show('部署实例与工艺调用',note(`${esc(d.id)} v${d.revision} / ${span.recipe}。逐项核对目标资源和物料，部署与调用一次加入。`)+
      row(field('instance','实例编号',f.instance,call?'readonly':''),field('call','调用编号',f.call,call?'readonly':''))+
      row(options('place','所属空间',common,f.place,common.length?'选择共同范围':'无共同安装范围'),number('limit','在制批位上限',f.limit,1,10000))+
      span.stages.map((stage,i)=>section(`${num(i)} ${esc(d.stages[i].id)} → ${stage.op.id}`,row(
        options('asset'+i,stage.gauge?`量具 ${stage.gauge}`:`设备 / ${stage.pool}`,available[i],f.assets[i]),
        stage.skill==='-'?note('无技能要求'):options('skill'+i,'技能核对',[[stage.skill,stage.skill]],f.skills[i])))).join('')+
      d.inputs.map((p,i)=>options('material'+i,'输入端口 / '+p.id,span.inputs.filter(a=>matchesPort(p,a,d.stages.map(x=>x.id))).map(a=>[a.part.id,a.part.label+' / '+a.part.id]),f.parts[i])).join('')+
      note(`输出 ${esc(d.outputs[0].id)} · 本地提案，不占用现场资源。`),'加入部署与调用',v=>{
        checkText(v)
        const fields={...f,place:v.place,instance:v.instance,call:v.call,limit:v.limit,assets:span.stages.map((_,i)=>v['asset'+i]),skills:span.stages.map((_,i)=>v['skill'+i]||'-'),parts:d.inputs.map((_,i)=>v['material'+i])}
        finish(unitChange(s,{...draft,fields},false))
      })
    form.elements.place.onchange=e=>{
      for(const [i,stage] of span.stages.entries()){
        const element=form.elements['asset'+i],allowed=candidates(m,s.source.ir,span,stage,e.target.value)
        for(const op of element.options)op.disabled=!!op.value&&!by(allowed,op.value)
        if(!by(allowed,element.value))element.value=''
      }
    }
  }
  if(make){
    if(params.asset){
      const i=call.links.findIndex(x=>x.stage===params.stage)
      requireInput(i>=0&&by(candidates(m,s.source.ir,make.span,make.span.stages[i],make.fields.place),params.asset),'设备与该槽位的能力、量具或部署范围不符。')
      make.fields.assets[i]=params.asset
    }
    deploy(make)
  }else if(params.direct){
    const span=getSpan(),draft={span,definition:existing?.id,fields:initialFields(span,existing)}
    if(existing)deploy(draft);else define(draft)
  }else choose()
}
export function openEditor(s,kind,finish,newProject,params={}){
  const m=s.model,n=selected(s),r=routeOf(s),l=m.layouts[0],obj=n.obj
  const items=kind=>m.places.filter(p=>p.kind===kind).map(p=>[p.id,path(s.idx.nodes.get(key('place',p.id)))])
  const products=m.parts.filter(p=>p.kind!=='buy'),machines=m.pools.filter(p=>p.kind==='machine')
  const product=()=>options('product','产品或自制件',products.map(p=>[p.id,p.label+' / '+p.id]),n.type==='part'?obj.id:r?.part)
  const id=(title='编号')=>field('id',title)
  const host=params.host
  const primary=kind==='new'?'开始设计':params.nested?'添加并返回':kind.startsWith('edit')?'应用变更':'加入本次设计'
  let content=''
  if(kind==='new')content=id('工程名称')+'<label class="inline"><input type="checkbox" name="day" checked>建立全天班次（24 小时）</label><label class="inline"><input type="checkbox" name="floor" checked>同时建立厂房平面</label>'+hall()+note('不生成工单、人员或运行记录。提案仅保留在本页，切换工程可回来继续，刷新后丢失。')
  else if(kind==='layout')content=hall()
  else if(kind==='placeObject')content=note(`放置 ${esc(obj.id)}，保留原编号与上级位置。`)+coords(l,params.point,n.type==='asset',false)
  else if(places[kind]){
    const parent=parents[kind]
    content=id('名称 / 编号')+(parent==='@factory'?note('上级：'+esc(m.name)):options('parent','上级'+places[parent],items(parent),n.type==='place'&&obj.kind===parent?obj.id:'')+go(parent,'新建'+places[parent],'parent'))+(kind==='bin'?coords(l,params.point,false):'')
  }else if(kind==='pool')content=id('设备能力组名称')+note('工序按能力提出要求，设备登记到对应能力组。能力关联不代表实际派工。')
  else if(kind==='shift')content=id('班次名称')+number('hours','从每日零时起 / 小时',8,1,24)
  else if(kind==='asset'||kind==='editAsset'){
    const locations=['station','line','shop'].flatMap(items),a=kind==='editAsset'?obj:null
    content=(a?note('设备 '+esc(a.id)):id('设备编号'))+options('place','安装位置',locations,a?.place||(n.type==='place'?obj.id:''))+
      (!locations.length?go('shop','新建车间','place'):'')+options('pool','设备能力组',machines,a?.pool||(n.type==='pool'?obj.id:''))+go('pool','新建能力组','pool')+
      options('shift','工作班次',m.shifts,a?.shift||(n.type==='shift'?obj.id:''))+(!m.shifts.length?go('shift','新建班次','shift'):'')+(a?'':coords(l,params.point,true))
  }else if(kind==='template'){
    const t=standards.find(x=>x.id===params.template),ex=m.executions[0]
    requireInput(t&&r?.steps.length,'请先选择一条已有工序的路线。')
    content=note(`${esc(t.label)} v${t.version} / ${esc(r.id)}。新增 ${t.cells.length} 套资源和对应工序；按空间余量建议位置。`)+
      `<input type="hidden" name="template" value="${t.id}">`+options('after','插入位置 · 在此之后',r.steps,n.type==='op'?n.obj.id:'')+
      options('parent','安装到'+places[t.parent],items(t.parent),params.parent)+go(t.parent,'新建'+places[t.parent],'parent')+
      field('prefix','资源前缀')+options('shift','班次',m.shifts)+(m.operations.length?field('serial','本站实物序号前缀'):'')+
      field('name','工序名称')+integer('op','cycle','单件周期 / ms',1000)+options('skill','技能要求',m.pools.filter(p=>p.kind==='skill'),'','无',true)+
      (ex?row(options('strategy','开工策略',ex.strategies),options('policy','恢复策略',ex.policies)):'')
  }else if(kind==='batch'){
    const {start,end}=selectedSpan(s)
    content=note(`${esc(r.id)} / ${num(start)}–${num(end)} · 仅修改所选 ${end-start+1} 道工序的准备时间。`)+integer('op','setup','统一准备时间 / ms','')
  }else if(kind==='part'||kind==='editPart'){
    const p=kind==='editPart'?obj:null
    content=(p?note(`${esc(p.id)} / ${parts[p.kind]} / 每批 ${p.lot} ${esc(p.unit)}`):row(id('物料编码'),options('kind','物料类别',Object.entries(parts),'finish')))+field('label','名称',p?.label)+
      (p?'':row(field('unit','计量单位','件'),integer('part','lot','转移批量',1)))+options('bin','库位',items('bin'),p?.bin,'稍后补充库位',true)+go('bin','新建库位','bin')
  }else if(kind==='bom'){
    content=product()+go('part','新建产品','product')+options('material','投入物料',m.parts.filter(p=>p.kind!=='finish').map(p=>[p.id,p.label+' / '+p.id]))+go('part','新建投入物料','material')+integer('need','qty','每件用量',1)+note('无显式分配的路线沿用首道默认投料。')
  }else if(kind==='recipe'){
    content=product()+go('part','新建产品','product')+id('路线编号')+note('同一产品可以有多条路线，每条路线独立维护工序。')
  }else if(kind==='op'||kind==='editOp'){
    const o=kind==='editOp'?obj:null,ex=m.executions[0],req=o?.requires.find(x=>by(m.pools,x.pool)?.kind==='machine')
    content=(o?note(`${r.id} / ${o.id}`):options('recipe','所属路线',m.recipes,r?.id)+go('recipe','新建路线','recipe')+id('工序名称'))+
      row(integer('op','cycle','单件周期 / ms',o?.cycle??1000),integer('op','setup','准备时间 / ms',o?.setup??0))+
      (!o||editablePool(s,r,o)?options('pool','设备能力要求',machines,req?.pool,'稍后关联能力',true)+go('pool','新建能力组','pool'):note('教学基线或已绑定的工序只调整工时，不在这里覆盖绑定。'))+
      (!o&&ex?row(options('strategy','开工策略',ex.strategies),options('policy','恢复策略',ex.policies)):'')
  }else if(['unit','deploy','rebind'].includes(kind)){
    if(!m.recipes.length)return show('请先建立工艺路线','单元须显式调用已有的连续工序。请先为产品添加路线和工序。')
    return unitEditor(s,finish,kind,params)
  }else if(kind==='allocate'||kind==='quota'){
    const a=allocations(m,r).find(x=>x.part.id===params.material)
    content=`<input type="hidden" name="material" value="${esc(a.part.id)}">`+number('quota',`${a.part.label} 单件定额 / ${a.part.unit}`,a.qty,1,1000000)
    if(kind==='quota')content+=note('改变本产品制造清单的定额，所有路线共用。首道默认投料，不创建实耗记录。')
    else content+=r.steps.map((o,i)=>{
      const old=o.doses.find(d=>d.part===a.part.id)
      return canDose(m,o)?row(number('amount'+i,`${num(i)} ${o.id}`,old?.qty||0,0,1000000),options('timing'+i,'实耗时点',Object.entries(timing).filter(([id])=>id!=='dispatch'),old?.timing||'begin')):''
    }).join('')+note('所有可分配工序合计必须等于定额，整行一起变更。')
  }else if(kind==='schema'){
    return show('Factory v'+version+' · 元模型与对象',note('查阅内置类型和关系。新建对象生成该类型的实例，不修改语言。')+
      Object.keys(types).map(constraints).join(''))
  }else if(kind==='model'){
    return show('当前工程定义',note('本地提案 · 未编译，不包含运行记录。')+btn('export','',icon('FileCode2')+'导出提案 JSON','secondary')+`<pre>${esc(JSON.stringify(m,null,2))}</pre>`)
  }else if(kind==='help'){
    return show('制造规划 / 制造工程',`<p>离线设计评审，仅开放制造工程。生产计划、真实验证、执行和分析另行评审。</p><p>从空白工程开始，或选择教学模型。工程树中点 ＋ 或用 Shift+F10 打开操作；双击对象可独立打开。组件库可拖动分隔条调整高度，点组件也可创建。</p><p>空间平面中，从组件库拖入会新建，从树中拖入会放置已有对象，图上拖动只改坐标。产品标题接收物料，工序接收能力组。选段后可批改准备时间或定义制造单元。</p><p>右侧确认后才加入提案。补建对象随外层一起确认，取消整组不写入；Esc 逐层返回。</p><p>本地检查仅覆盖部分结构、引用与几何。不连接现场，不编译、试制、保存或发布。不同教学工程的变更独立，刷新将丢失。可导出 JSON 留作核对，不能当作发布制品。</p>`)
  }else throw Error('没有此类编辑器')
  const entity=places[kind]?'place':({new:'factory',editAsset:'asset',batch:'op',editPart:'part',editOp:'op',placeObject:n.type==='asset'?'footprint':'rack',bom:'need',quota:'need',allocate:'dose'})[kind]||kind
  if(types[entity])content+=constraints(entity)
  const title=titles[kind]||'新增'+labels[kind]
  const submit=v=>kind==='new'?newProject(blank(v)):finish(change(s,kind,v))
  const form=host?side(host,title,content,primary,submit):show(title,content,primary,submit,params.focus)
  for(const [k,v] of Object.entries(params.values||{})){
    const field=form.elements.namedItem(k);if(!field)continue
    if(field.type==='checkbox')field.checked=v;else field.value=v
  }
  if(form.elements.defer)form.querySelector('.geometry').disabled=form.elements.defer.checked
  if(form.elements.defer)form.elements.defer.onchange=e=>{form.querySelector('.geometry').disabled=e.target.checked}
  if(kind==='new')form.elements.floor.onchange=e=>{for(const k of ['width','depth'])form.elements[k].disabled=!e.target.checked}
  return form
}
export function move(s,form,finish){
  const values=Object.fromEntries(new FormData(form))
  try{finish(position(s,values))}catch(err){form.querySelector('[role=alert]').textContent=err.message;form.elements.x.focus()}
}
