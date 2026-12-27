import {btn,ib,icon,esc,pick,search,empty} from '../c2-b/ui.js'
import {library} from './editor.js'
import {by,geo,parts,places,standards,routeOf,editablePool} from './model.js'

const contexts={overview:[0,1,2],space:[0],ppr:[1,2],unit:[2]}
const scopes=[['context','当前文档'],['all','全部组件'],['base','基础组件'],['standard','标准组合'],['project','本项目'],['shared','企业共享']]
export function palette(s){
  const {expanded,scope,size,term}=s.palette
  const toggle=btn('palette','',icon(expanded?'ChevronDown':'ChevronRight')+icon('Boxes')+'组件库','toggle',`aria-expanded="${expanded}"`)
  if(!expanded)return `<div class="shelf folded">${toggle}</div>`
  const includes=k=>scope===k||scope==='all'||scope==='context'&&(k==='base'||['ppr','unit'].includes(s.doc)&&k==='project'||s.doc==='ppr'&&k==='standard')
  const match=text=>text.toLowerCase().includes(term.trim().toLowerCase())
  const entries=(name,buttons)=>buttons?`<div class="shelf-group"><h3>${esc(name)}</h3><div>${buttons}</div></div>`:''
  const item=(go,id,i,label,describe)=>btn(go,id,icon(i)+`<span>${esc(label)}</span>`,'component',`draggable="true" title="${esc(describe)}"`)
  const basics=includes('base')?library.map(([name,items],i)=>{
    if(scope==='context'&&!contexts[s.doc].includes(i))return ''
    return entries(name,items.filter(([,t])=>match(name+t)).map(([k,t,i])=>item('create',k,i,t,'新建'+t+'，可点选或拖放')).join(''))
  }).join(''):''
  const standard=includes('standard')?entries('标准组合 · 插入工序与资源',standards.filter(t=>match(t.label)).map(t=>item('template',t.id,t.icon,t.label+' v'+t.version,'在已有工序之后插入 · 非制造单元')).join('')):''
  const local=includes('project')?entries('本项目 · 复用定义',s.model.unitDefinitions.filter(d=>match(d.id)).map(d=>item('reuse',d.id,'Component',`${d.id} v${d.revision}`,'核对槽位和端口，再部署与调用')).join('')):''
  const hint=scope==='shared'?'离线工程未连接企业资产库':scope==='project'&&!s.model.unitDefinitions.length?'尚无定义，可从工艺图选段创建':'未找到组件'
  return `<section class="shelf" style="--share:${size}%"><div class="split" role="separator" tabindex="0" aria-label="调整组件库高度" aria-orientation="horizontal" aria-valuemin="28" aria-valuemax="66" aria-valuenow="${size}"></div>
    <div class="shelf-tools">${toggle}${pick('scope','组件来源',scopes,scope)}${ib('enlarge',size===66?'恢复高度':'放大组件库',size===66?'RotateCcw':'Maximize')}</div>
    <div class="catalog" data-scroll="catalog-${scope}-${s.doc}">${scope!=='context'&&scope!=='shared'?search('term','搜索组件',term):''}${basics+standard+local||empty(hint)}</div></section>`
}
export function treeRow(s,n,label,fold='',result=false){
  const {key:k,type,obj:o}=n,active=k===s.key
  const canDrag=type==='asset'||type==='place'&&o.kind==='bin'||type==='part'||type==='definition'||type==='pool'&&o.kind==='machine'
  const leaf=btn('object',k,label,result?'result':'leaf',`title="${esc(pathLabel(n))}" ${active?'aria-current="true"':''} ${canDrag?'draggable="true"':''}`)
  const menu=btn('menu',k,icon('Plus'),'ib node-tools',`aria-label="${esc(n.label)} 的操作" aria-expanded="${s.menu===k}"`)
  return `<div class="node ${active?'current':''}">${fold}${leaf}${menu}</div>`+(s.menu===k?actions(s,n):'')
}
const pathLabel=n=>`${n.parent?n.parent.label+' / ':''}${n.label} · 打开操作可新建或编辑`
function actions(s,n){
  const {type,obj:o,key}=n,items=[]
  const push=(id,label)=>items.push(btn('context',id,esc(label),'leaf',`data-key="${esc(key)}"`))
  if(type==='place'){
    const next={shop:'line',line:'station',store:'bin'}[o.kind]
    if(next)push(next,'新增'+places[next])
  }
  if(type==='place'&&['shop','line','station'].includes(o.kind)||type==='pool'&&o.kind==='machine'||type==='shift')push('asset','登记设备')
  if(type==='asset'&&!by(s.source.model.assets,o.id)&&!s.model.unitInstances.some(i=>i.equipment.some(e=>e.asset===o.id)))push('editAsset','编辑设备')
  if((type==='place'&&o.kind==='bin'||type==='asset'&&by(s.model.pools,o.pool)?.kind==='machine')&&s.model.layouts.length)push(geo(s.model,o.id)?'move':'placeObject',geo(s.model,o.id)?'编辑位置':'放置到平面')
  if(type==='part'){
    push('editPart','编辑'+parts[o.kind]);if(o.kind!=='buy'){push('recipe','新增路线');push('bom','添加用料')}
    if(o.kind!=='finish'&&s.doc==='ppr')push('material','用作投入物料')
  }
  if(type==='pool'&&o.kind==='machine'&&s.doc==='ppr'&&routeOf(s)?.steps.some(step=>step===s.idx.nodes.get(s.key)?.obj&&editablePool(s,routeOf(s),step)))push('require','设为工序要求')
  if(type==='recipe')push('op','追加工序')
  if(type==='op'){push('editOp','编辑工序');push('range','从此选段')}
  if(type==='definition')push('deploy','部署与调用')
  if(type==='call')push('rebind','调整部署')
  push('pin','在新文档中打开')
  return `<div class="context-list">${items.join('')}</div>`
}
