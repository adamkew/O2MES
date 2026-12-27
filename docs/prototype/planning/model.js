import {engineeringIndex,objectKey as key,ancestry} from '../../../web/workbench-model.js'
import {conflict,withGeometry} from '../../../web/layout-model.js'
import {compose,templates} from '../../../web/composition-model.js'
export const standards=templates.filter(t=>t.cells)
import {allocate,allocations} from '../../../web/coordination-model.js'
import {proposeUnit,spanOf,checkSpan,callsFor,matchesPort} from '../../../web/unit-model.js'
export {ancestry,key}
export const {types,version,examples}=JSON.parse(document.querySelector('#engineering').textContent)
export const by=(items,id)=>items.find(x=>x.id===id)
export const opKey=(route,op)=>key('op',op,route)
export const places={shop:'车间',line:'产线',station:'工位',store:'仓库',bin:'库位'}
export const parents={shop:'@factory',line:'shop',station:'line',store:'@factory',bin:'store'}
export const parts={finish:'成品',make:'自制件',buy:'外购物料'}
export const opKinds={run:'加工',first:'首件',test:'测试',inspect:'检验',heat:'热处理',pack:'包装'}
export const pools={machine:'设备',skill:'技能',fixture:'工装',tool:'工具'}
export const physical=l=>l?[...l.machines,...l.racks]:[]
export const geo=(m,id)=>physical(m.layouts[0]).find(b=>(b.asset||b.bin)===id)
export const path=n=>ancestry(n).map(a=>a.label).join(' / ')
export const native=(type,fields)=>({...Object.fromEntries(types[type].children.map(c=>[c.key,[]])),...fields})
export const locationKey=(m,id)=>key(by(m.assets,id)?'asset':'place',id)
export function unplaced(s){
  const {obj,type}=selected(s),m=s.model
  return !!m.layouts.length&&!geo(m,obj.id)&&(type==='place'&&obj.kind==='bin'||type==='asset'&&by(m.pools,obj.pool)?.kind==='machine')
}
export function editablePool(s,r,o){
  // A newly authored step has no baseline qualifications. Lock only the actual bound span.
  return !callsFor(s.model,r.id,o.id)&&!o.bindings.length&&!s.source.ir.some(x=>x.recipe===r.id&&x.op===o.id)
}
// Structural guard, not a compiler. Incomplete roots, recipes, resource requirements
// and material locations are intentionally allowed and addressed by issues().
function checkShape(type,obj){
  const t=types[type]
  for(const {key,label,spec} of t.fields){
    const value=obj[key]
    requireInput(value!=null,`${t.label}缺少${label}。`,key)
    if(spec[0]==='integer')requireInput(Number.isInteger(value)&&value>=+spec[1]&&value<=+spec[2],`${label}须为 ${spec[1]} 至 ${spec[2]} 的整数。`,key)
  }
  for(const {key,type:child,min,max} of t.children){
    const items=obj[key],partial=type==='factory'||type==='recipe'&&key==='steps'||type==='op'&&key==='requires'
    requireInput(Array.isArray(items)&&(partial||items.length>=min)&&(max==='*'||items.length<=+max),`${t.label}中的${types[child].label}数量应为 ${min}…${max}。`)
    for(const item of items)checkShape(child,item)
  }
}
export const requireInput=(ok,message,field)=>{if(!ok)throw Object.assign(Error(message),{field})}
const fresh=(xs,id)=>requireInput(!by(xs,id),`「${id}」已存在，请换一个编号。`,'id')
const valid=value=>value&&value!=='-'&&!/^@|[<>"'&\p{Cc}]/u.test(value)&&value.length<=100
export function checkText(values){
  for(const [k,v] of Object.entries(values))if(typeof v==='string'&&v&&v!=='-'&&!valid(v))
    throw Object.assign(Error('名称或编号请用 1–100 字，不以 @ 开头，不使用引号、尖括号或 &。'),{field:k})
}
export function blank(f){
  checkText(f);requireInput(valid(f.id),'请输入工程名称。','id')
  const model=native('factory',{name:f.id,version:1})
  if(f.day)model.shifts.push({id:'全天',period:86400000,start:0,duration:86400000})
  if(f.floor)model.layouts.push(native('layout',{width:+f.width,depth:+f.depth}))
  checkShape('factory',model)
  return {model,name:f.id,label:'空白起草',ir:[],local:true}
}
export function index(m){
  const idx=engineeringIndex(m)
  for(const [t,items] of [['pool',m.pools],['shift',m.shifts]])for(const obj of items){
    const k=key(t,obj.id)
    idx.nodes.set(k,{type:t,key:k,label:obj.id,obj,kind:t==='pool'?'能力组':'班次',children:[],links:new Set()})
  }
  return idx
}
export function project(source){
  const model=source.model,idx=index(model),firstCall=model.unitCalls.length===1?model.unitCalls[0]:null
  const start=firstCall?opKey(firstCall.recipe,firstCall.links[0].step):idx.products.find(n=>n.obj.kind==='finish')?.key||idx.initial.key
  const state={source,model,idx,open:new Set(['products','space']),history:[],future:[],coords:new Map(),
    doc:'overview',dock:'route',mobile:'document',right:true,query:'',route:'',unit:'',
    palette:{expanded:true,scope:'context',term:'',size:42},menu:'',edit:null,segment:null,tabs:[],tab:'',
    cameras:{overview:{plane:'iso',zoom:1,labels:true},space:{plane:'flat',zoom:1,labels:true}},original:false,scroll:new Map(),key:start}
  select(state,start,'overview');return state
}
export const cameraOf=s=>s.tabs.find(t=>t.key===s.tab)?.camera||s.cameras[s.doc]
export const selected=s=>s.idx.nodes.get(s.key)
export const routeOf=s=>by(s.model.recipes,s.route)
export function select(s,k,doc){
  const n=s.idx.nodes.get(k);if(!n)return
  s.key=k;s.menu='';s.segment=null;s.query='';s.mobile='document';s.original=false
  s.tab=''
  const chain=ancestry(n),root=chain[0],{obj,type}=n
  for(const a of chain)s.open.add(a.key)
  s.open.add(root.type==='part'?(root.obj.kind==='buy'?'parts':'products'):root.type==='factory'?'space':root.type==='definition'?'units':'resources')
  if(type==='op'||type==='recipe'){
    s.route=type==='op'?n.parent.obj.id:obj.id
    const call=s.model.unitCalls.find(c=>c.recipe===s.route&&(type==='op'&&c.links.some(l=>l.step===obj.id)))
    s.unit=call?key('call',call.id):''
    if(s.doc==='unit'&&!call)s.doc='ppr'
  }else if(type==='part'){
    s.route=n.children.length===1?n.children[0].obj.id:'';s.unit='';s.doc='ppr'
  }else if(root.type==='definition'){
    s.doc='unit';s.unit=k;s.route=type==='call'?obj.recipe:''
  }else{
    s.unit=''
    if(!['space','overview'].includes(s.doc))s.doc='overview'
  }
  if(doc)s.doc=doc
}
export const focus=s=>({key:s.key,doc:s.doc,route:s.route,unit:s.unit,tab:s.tab})
function restore(s,m,f){
  s.model=m;s.idx=index(m);select(s,f.key,f.doc);Object.assign(s,f);s.original=false
  s.tabs=s.tabs.filter(t=>s.idx.nodes.has(t.key));if(!s.tabs.some(t=>t.key===s.tab))s.tab=''
  for(const t of s.tabs){
    const seg=t.segment,steps=seg&&by(m.recipes,seg.recipe)?.steps
    if(seg&&(!steps||!by(steps,seg.anchor)||!by(steps,seg.end)))t.segment=null
  }
}
// Only immutable in-memory proposals participate in history. Navigation is not an edit.
export function apply(s,result){
  const {model,k,doc,summary}=result,prior=s.model,before=focus(s)
  requireInput(JSON.stringify(model)!==JSON.stringify(prior),'没有变更，原提案保持不变。')
  checkShape('factory',model)
  const idx=index(model);requireInput(idx.nodes.has(k),'对象引用已失效，请重新选择。')
  s.model=model;s.idx=idx;select(s,k,doc);s.dock='changes';s.future=[]
  s.history.push({prior,model,before,after:focus(s),summary})
}
export function undo(s,redo){
  const row=(redo?s.future:s.history).pop();if(!row)return
  ;(redo?s.history:s.future).push(row)
  const prev=s.model
  restore(s,redo?row.model:row.prior,redo?row.after:row.before);s.dock='changes'
  for(const k of s.coords.keys()){
    const id=s.idx.nodes.get(k)?.obj.id
    if(!id||JSON.stringify(geo(prev,id))!==JSON.stringify(geo(s.model,id)))s.coords.delete(k)
  }
}
function shapeCheck(l,b){
  const items=physical(l).map(x=>({...x,id:x.asset||x.bin}))
  const message=conflict(l,items,[{...b,id:b.asset||b.bin}])
  requireInput(!message,message,'x')
}
export function position(s,f){
  const n=selected(s),id=n.obj.id,prev=geo(s.model,id),l=s.model.layouts[0]
  requireInput(prev&&l,'请先选择有几何信息的对象。')
  const b={...prev,x:+f.x,z:+f.z};shapeCheck(l,b)
  return {model:{...s.model,layouts:[withGeometry(l,[b])]},k:n.key,doc:'space',summary:`${id} 中心 (${prev.x}, ${prev.z}) → (${b.x}, ${b.z}) mm`}
}
export function suggest(l,w,d){
  for(let z=d/2;z<=l.depth-d/2;z+=d+500)for(let x=w/2;x<=l.width-w/2;x+=w+500){
    if(!conflict(l,physical(l),[{id:'',asset:'',x,z,width:w,depth:d,turn:0}]))return {x,z}
  }
  return {x:w/2,z:d/2}
}
export function unitChange(s,draft,only){
  const change=proposeUnit(s.model,s.source.ir,draft,only)
  return {model:change.model,summary:change.summary,k:only?key('definition',change.definition):key('call',change.call),doc:'unit'}
}
function placeOnPlan(l,id,asset,f){
  const center={x:+f.x,z:+f.z,height:1800,turn:0}
  const b=asset?native('footprint',{asset:id,width:+f.width,depth:+f.depth,shape:f.shape,...center}):native('rack',{bin:id,width:1600,depth:1200,...center})
  l[asset?'machines':'racks'].push(b);shapeCheck(l,b)
}
export function selectedSpan(s){
  const r=routeOf(s),seg=s.segment
  requireInput(seg&&r&&r.id===seg.recipe,'请先在当前路线选取连续工序。')
  const a=r.steps.findIndex(o=>o.id===seg.anchor),b=r.steps.findIndex(o=>o.id===seg.end)
  requireInput(a>=0&&b>=0,'工序已变化，请重新选段。')
  return {recipe:r.id,start:Math.min(a,b),end:Math.max(a,b)}
}
export function change(s,kind,f){
  checkText(f)
  const m=structuredClone(s.model),id=f.id,k0=selected(s),l=m.layouts[0]
  if(id!==undefined)requireInput(valid(id),'请填写有效编号。','id')
  const done=(k,summary,doc)=>({model:m,k,summary,doc})
  if(kind==='layout'){
    requireInput(!l,'已有全厂布局。')
    m.layouts.push(native('layout',{width:+f.width,depth:+f.depth}));return done(s.key,`定义厂区 ${f.width} × ${f.depth} mm`,'space')
  }
  if(kind==='placeObject'){
    requireInput(unplaced(s),'请重新选择还未放置的设备或库位。')
    placeOnPlan(l,k0.obj.id,k0.type==='asset',f)
    return done(k0.key,`放置 ${k0.obj.id} / (${f.x}, ${f.z}) mm`,'space')
  }
  if(places[kind]){
    fresh([...m.places,...m.assets],id)
    const parent=parents[kind]==='@factory'?'@factory':f.parent
    requireInput(parent==='@factory'||by(m.places,parent)?.kind===parents[kind],'请选择上级位置。','parent')
    m.places.push({id,parent,kind})
    if(kind==='bin'&&l&&!f.defer)placeOnPlan(l,id,false,f)
    return done(key('place',id),`新增${places[kind]} ${id} / ${parent==='@factory'?m.name:parent}`,'space')
  }
  if(kind==='pool'){
    fresh(m.pools,id);m.pools.push({id,kind:'machine'});return done(key('pool',id),`新增设备能力组 ${id}`)
  }
  if(kind==='shift'){
    fresh(m.shifts,id);m.shifts.push({id,period:86400000,start:0,duration:+f.hours*3600000});return done(key('shift',id),`新增班次 ${id}`)
  }
  if(kind==='template'){
    const r=routeOf(s),t=standards.find(x=>x.id===f.template)
    requireInput(t&&r&&by(r.steps,f.after),'请先选择模板和目标工序。')
    const schema={entities:Object.entries(types).map(([id,value])=>({id,...value}))}
    const result=compose(m,schema,r.id,f.after,{...f,action:t.id,position:'after',shape:t.cells[0].shape})
    for(const a of result.model.assets.slice(m.assets.length))requireInput(!by(result.model.places,a.id),'生成的设备编号已用于位置，请更换前缀。','prefix')
    for(const p of result.model.places.slice(m.places.length))requireInput(!by(m.assets,p.id),'生成的位置与设备重名，请更换前缀。','prefix')
    const steps=by(result.model.recipes,r.id).steps
    for(const call of m.unitCalls.filter(c=>c.recipe===r.id)){
      const start=steps.findIndex(o=>o.id===call.links[0].step)
      requireInput(call.links.every((link,i)=>steps[start+i]?.id===link.step),'不能拆开已调用的连续段，请改选插入点。','after')
    }
    return {model:result.model,k:opKey(r.id,result.focus),doc:'ppr',summary:result.summary}
  }
  if(kind==='batch'){
    const {recipe,start,end}=selectedSpan(s),steps=by(m.recipes,recipe).steps.slice(start,end+1)
    for(const step of steps)step.setup=+f.setup
    return done(opKey(recipe,steps[0].id),`${recipe} / ${steps.length} 道工序准备时间改为 ${f.setup} ms`,'ppr')
  }
  if(kind==='asset'||kind==='editAsset'){
    const create=kind==='asset',code=create?id:k0.obj.id
    requireInput(['shop','line','station'].includes(by(m.places,f.place)?.kind),'请选择安装位置。','place')
    requireInput(by(m.pools,f.pool)?.kind==='machine'&&by(m.shifts,f.shift),'请核对设备能力组与班次。')
    if(create){
      fresh([...m.places,...m.assets],id)
      m.assets.push(native('asset',{id,place:f.place,pool:f.pool,shift:f.shift}))
      if(l&&!f.defer)placeOnPlan(l,id,true,f)
    }else{
      requireInput(!by(s.source.model.assets,code)&&!m.unitInstances.some(i=>i.equipment.some(a=>a.asset===code)),'不可覆盖教学基线或已绑定设备。')
      Object.assign(by(m.assets,code),{place:f.place,pool:f.pool,shift:f.shift})
    }
    return done(key('asset',code),`${create?'登记':'更新'}设备 ${code} / ${f.place} / ${f.pool}`,'space')
  }
  if(kind==='part'||kind==='editPart'){
    const freshPart=kind==='part'
    if(freshPart)fresh(m.parts,id)
    const p=freshPart?native('part',{id,kind:f.kind,lot:+f.lot,unit:f.unit}):by(m.parts,k0.obj.id)
    Object.assign(p,{label:f.label,bin:f.bin});if(freshPart)m.parts.push(p)
    return done(key('part',p.id),`${freshPart?'新建':'更新'}${parts[p.kind]} ${p.label} / ${p.id}`,'ppr')
  }
  if(kind==='bom'){
    const p=by(m.parts,f.product),child=by(m.parts,f.material)
    requireInput(p&&child&&p.kind!=='buy'&&child.kind!=='finish','请选择产品和有效的投入物料。','material')
    const reaches=a=>a===p||a.bom.some(b=>reaches(by(m.parts,b.part)))
    requireInput(!reaches(child),'用料关系会形成循环。','material')
    requireInput(!p.bom.some(a=>a.part===child.id),'物料已在清单中。','material')
    const routes=m.recipes.filter(r=>r.part===p.id)
    requireInput(routes.every(r=>!r.steps.some(o=>o.feeds.length||o.doses.length)),'已有显式投料，须在正式协同工具中同时核对全部路线。')
    requireInput(!m.unitCalls.some(c=>routes.some(r=>r.id===c.recipe)),'已绑定单元的路线需同步检查端口。')
    p.bom.push({part:child.id,qty:+f.qty});return done(key('part',p.id),`${p.id} 增加 ${child.id} × ${f.qty}`,'ppr')
  }
  if(kind==='quota'){
    const r=routeOf(s),p=by(m.parts,r.part),item=p.bom.find(b=>b.part===f.material)
    requireInput(item&&m.recipes.filter(a=>a.part===p.id).every(a=>!a.steps.some(o=>o.feeds.length||o.doses.length)),'有路线已显式投料，请先同时核对全部路线的用料。')
    item.qty=+f.quota
    return done(s.key,`${p.id} / ${item.part} 单件定额改为 ${item.qty}`,'ppr')
  }
  if(kind==='recipe'){
    fresh(m.recipes,id);m.recipes.push(native('recipe',{id,part:f.product}));return done(key('recipe',id),`新建工艺 ${f.product} / ${id}`,'ppr')
  }
  if(kind==='op'||kind==='editOp'){
    const r=by(m.recipes,kind==='op'?f.recipe:k0.parent.obj.id),create=kind==='op'
    if(create)fresh(r.steps,id)
    const o=create?native('op',{id,kind:'run',capacity:1,rework:'-',limit:0}):by(r.steps,k0.obj.id)
    o.cycle=+f.cycle;o.setup=+f.setup
    if(f.pool!==undefined){
      requireInput(create||editablePool(s,r,o),'既有约束或单元绑定不可在这里覆盖。')
      o.requires=o.requires.filter(x=>by(m.pools,x.pool)?.kind!=='machine')
      if(f.pool)o.requires.unshift({pool:f.pool})
    }
    if(create){
      if(m.executions.length)o.controls.push({strategy:f.strategy,standard:'-',policy:f.policy})
      r.steps.push(o)
    }
    return done(opKey(r.id,o.id),`${create?'追加':'编辑'} ${r.id} / ${o.id} · ${o.cycle} ms`,'ppr')
  }
  if(kind==='allocate'){
    const r=by(m.recipes,s.route),summary=allocate(m,r,f)
    for(const c of m.unitCalls.filter(c=>c.recipe===r.id)){
      const first=r.steps.findIndex(o=>o.id===c.links[0].step)
      const d=by(m.unitDefinitions,by(m.unitInstances,c.instance).definition)
      const span=spanOf(m,r.id,first,first+c.links.length-1,c.id)
      checkSpan(d,span)
      for(const {port,part} of c.materials){
        const input=span.inputs.find(x=>x.part.id===part)
        requireInput(input&&matchesPort(by(d.inputs,port),input,d.stages.map(x=>x.id)),`调用 ${c.id} 的端口 ${port} 与 ${part} 不再匹配。`)
      }
    }
    return done(s.key,summary,'ppr')
  }
  throw Error('未知的工程操作。')
}
export function issues(s){
  const m=s.model,rows=[],push=(k,message,action,field)=>rows.push({k,message,action,field})
  const root=s.idx.initial.key
  for(const c of types.factory.children)if(c.min>m[c.key].length)push(root,`工厂 / 至少需要 ${c.min} 项${types[c.type].label}`,c.type==='place'?'shop':c.type)
  for(const p of m.parts){
    if(!p.bin)push(key('part',p.id),`${p.id} / 未选库位`,'editPart','bin')
    if(p.kind!=='buy'&&!m.recipes.some(r=>r.part===p.id))push(key('part',p.id),`${p.label} / 缺少自制路线`,'recipe','id')
  }
  for(const r of m.recipes){
    if(!r.steps.length)push(key('recipe',r.id),`${r.id} / 还没有工序`,'op','id')
    for(const o of r.steps){
      const k=opKey(r.id,o.id)
      if(!o.requires.length)push(k,`${r.id} / ${o.id} / 未关联能力`,'editOp','pool')
      for(const a of o.requires)if(by(m.pools,a.pool)?.kind==='machine'&&!m.assets.some(x=>x.pool===a.pool))push(k,`${o.id} / ${a.pool} 缺少设备`,'asset','pool')
    }
    if(r.steps.length)for(const a of allocations(m,r))if(a.qty!==a.total)push(key('recipe',r.id),`${r.id} / ${a.part.id} 定额未配平`)
  }
  for(const p of m.places)if(m.operations.length&&p.parent==='@factory'&&!m.operations[0].areas.some(a=>a.root===p.id))push(key('place',p.id),`${p.id} / 需在正式工具补充运营区域`)
  return rows
}
