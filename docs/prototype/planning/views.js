import {btn,ib,icon,esc,tab,pick,search,badge,panel,section,props,empty,num,ms,val,table,tr,mapTools} from '../c2-b/ui.js'
import {drawing,figures,portrait} from '../c2-b/drawing.js'
import {allocations,timing,canDose} from '../../../web/coordination-model.js'
import {callsFor} from '../../../web/unit-model.js'
import {by,key,opKey,locationKey,path,ancestry,selected,routeOf,places,parts,opKinds,pools,version,geo,physical,issues,unplaced,selectedSpan,cameraOf} from './model.js'
import {palette,treeRow} from './palette.js'
const logo='<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 1 34 10 18 19 2 10Z M2 13.5 16.5 22v13L2 26.6Z M19.5 22 34 13.5v13L19.5 35Z"/><path class="cut" d="m11.4 10 6.6-3.7 6.6 3.7-6.6 3.7Z"/></svg>'
const docs=[['overview','工程总图','LayoutDashboard'],['space','空间布局','Map'],['ppr','产品与工艺','Workflow'],['unit','单元装配','Component']]
const plus=(kind,label,cls='secondary')=>btn('create',kind,icon('Plus')+label,cls)
const jump=(k,t,cls='more')=>btn('object',k,esc(t)+(cls==='more'?icon('ChevronRight'):''),cls)
const rowButtons=items=>items.map(n=>jump(n.key,n.type==='op'?`${n.parent.label} / ${n.label}`:n.label)).join('')
const routeTitle=(m,r)=>`${by(m.parts,r.part).label} / ${r.id}`
const hasUnit=(m,r,o)=>callsFor(m,r.id,o.id)
function equipment(s,r,o){
  const m=s.model,call=hasUnit(m,r,o)
  if(call){
    const i=by(m.unitInstances,call.instance),stage=call.links.find(l=>l.step===o.id).stage
    return [i.equipment.find(x=>x.stage===stage).asset]
  }
  const base=s.source.ir.find(a=>a.recipe===r.id&&a.op===o.id)?.semantic
  if(base)return base.candidates.filter(x=>x.accepted&&x.role==='machine').map(x=>x.asset)
  return m.assets.filter(a=>by(m.pools,a.pool)?.kind==='machine'&&o.requires.some(x=>x.pool===a.pool)).map(a=>a.id)
}
function tree(s){
  const {idx,model:m}=s
  const nodes=[...idx.nodes.values()],q=s.query.trim().toLowerCase()
  if(q)return nodes.filter(n=>[n.obj.id,n.label,n.kind].join(' ').toLowerCase().includes(q)).map(n=>treeRow(s,n,`<b>${esc(n.label)}</b><small>${esc(path(n))}</small>`,'',true)).join('')||empty('未找到对象')
  const folded=(id,name)=>btn('fold',id,icon(s.open.has(id)?'ChevronDown':'ChevronRight'),'arrow',`aria-expanded="${s.open.has(id)}" aria-label="展开或收起${esc(name)}"`)
  function node(n){
    const {obj,type,children,key:k}=n
    const mark=type==='op'?`<span class="ord">${num(n.parent.children.indexOf(n))}</span>`:icon(({part:'Box',asset:'Cpu',recipe:'Route',place:obj.kind==='bin'?'Package':'Folder',definition:'Component',instance:'Boxes',call:'GitBranch',pool:'Layers',shift:'Clock'})[type])
    return `<div class="twig">${treeRow(s,n,mark+`<span>${esc(n.label)}</span>`,children.length?folded(k,n.label):'')}${s.open.has(k)?children.map(node).join(''):''}</div>`
  }
  const group=(id,title,i,list,add)=>`<div class="branch"><div class="row">${btn('fold',id,icon(s.open.has(id)?'ChevronDown':'ChevronRight')+icon(i)+title,'tree-head',`aria-expanded="${s.open.has(id)}"`)}${btn('create',add,icon('Plus'),'ib',`title="${title} · 新增" aria-label="${title} · 新增"`)}</div>${s.open.has(id)?list.map(node).join('')||plus(add,'开始创建','leaf'):''}</div>`
  return group('products','产品与工艺','Boxes',idx.products.filter(n=>n.obj.kind!=='buy'),'part')+
    group('space','制造空间','Factory',idx.initial.children,'shop')+group('units','制造单元','Component',idx.definitions,'unit')+
    group('parts','采购物料','Package',idx.products.filter(n=>n.obj.kind==='buy'),'part')+group('resources','能力与班次','Layers',nodes.filter(n=>['pool','shift'].includes(n.type)),'pool')
}
function explorer(s){
  return `<aside class="explorer"><h2>${icon('FolderOpen')}工程对象${ib('collapse','收起全部分组','ChevronsRight')}</h2>${search('query','搜索工序、物料或设备',s.query)}<div class="tree" data-scroll="rail-tree">${tree(s)}</div>${palette(s)}<div class="rail-foot">${btn('create','schema',icon('FileCode2')+'元模型 v'+version,'link')}${btn('create','model','工程数据','link')}</div></aside>`
}
function moveForm(s,n,b){
  const pos=s.coords.get(n.key)||b
  return `<form id="move"><div class="coords">${['x','z'].map(k=>`<label>${k.toUpperCase()} / mm<input name="${k}" required type="number" step="1" min="0" max="1000000" value="${esc(pos[k])}"></label>`).join('')}</div><p class="error" role="alert"></p><button class="primary">应用位置提案</button>${btn('reset-position','','取消试排','quiet')}</form><small>平面图点选空地可填入坐标。应用后才加入本次设计。</small>`
}
function inspector(s){
  const n=selected(s),{obj:o,type}=n,m=s.model,r=routeOf(s),l=m.layouts[0],id=o.id
  const intro=(tag,label,mark='')=>`<div class="intro"><small>${esc(tag)}</small><h1>${mark}${esc(label)}</h1></div>`
  const top=intro(ancestry(n).slice(0,-1).map(a=>a.label).join(' / ')||n.kind,n.label)
  const related=[...n.links].filter(a=>a?.type==='op')
  if(s.segment&&s.doc==='ppr'){
    const {start,end}=selectedSpan(s),steps=r.steps.slice(start,end+1)
    const common=k=>steps.every(o=>o[k]===steps[0][k])?ms(steps[0][k]):'各不相同'
    return panel('选段属性',intro(routeTitle(m,r),`${num(start)} – ${num(end)} · ${steps.length} 道工序`)+
      section('所选工序',steps.map((o,i)=>jump(opKey(r.id,o.id),num(start+i)+'　'+o.id)).join(''))+
      section('共同参数',props([['准备时间',common('setup')],['加工周期',common('cycle')]]))+
      section('选段说明','继续点选工序可改变终点。批改仅作用于所选工序，定义单元不复制路线。'),btn('clear-range','','取消选段','secondary'))
  }
  if(type==='op'){
    const c=hasUnit(m,r,o),p=by(m.parts,r.part),assets=equipment(s,r,o),e=m.executions[0],control=o.controls[0]
    const standard=by(e?.standards||[],control?.standard),mode=by(e?.strategies||[],control?.strategy)?.mode
    const extra=o.requires.filter(a=>by(m.pools,a.pool)?.kind!=='machine').map(a=>a.pool),req=o.requires.filter(a=>!extra.includes(a.pool)).map(a=>a.pool)
    const material=allocations(m,r).flatMap(a=>a.lines.filter(x=>x.op===id).map(x=>[esc(a.part.label),val(x.qty,a.part.unit)]))
    return panel('工序属性',intro(routeTitle(m,r),id,`<span class="index">${num(r.steps.indexOf(o))}</span>`)+
      section('工艺参数',props([['类型',opKinds[o.kind]],['准备时间',ms(o.setup)],['加工周期',ms(o.cycle)],['转移批量',val(p.lot,p.unit)],mode&&['开工方式',mode==='confirmed'?'确认开工':'直接开工'],o.rework!=='-'&&['返工至',`${o.rework} · ≤ ${o.limit} 次`]]))+
      section(c?'单元绑定设备':s.source.ir.some(x=>x.recipe===r.id&&x.op===id&&x.semantic)?'候选设备 · 基线编译结果':'候选设备 · 按能力组',assets.map(a=>{
        const k=key('asset',a),node=s.idx.nodes.get(k)
        return btn('machine',a,portrait(geo(m,a))+`<span><b>${esc(a)}　${esc(node.obj.pool)}</b><small>${esc(ancestry(node).slice(1,-1).map(n=>n.label).join(' / '))}</small></span>`+icon('ChevronRight'),'binding')
      }).join('')+(!assets.length?`<p>${req.length?esc(req.join('、'))+' 暂无候选':'尚未指定设备能力'}</p>`:'')+props([extra.length&&['技能与工装',extra.join('、')]]))+
      (material.length?section('单件用料',props(material)):'')+
      (standard?section('检验规范',props([[standard.id,val(`${standard.lower}–${standard.upper}`,standard.unit)],['量具',standard.gauge]])):'')+
      o.bindings.map(b=>section('加工要求',props([['材料',b.material],['直径',val(b.diameter,b.unit)],['公差',val(b.tolerance,b.unit)]]))).join('')+
      (c?section('制造单元',jump(key('call',c.id),c.instance)):'')+section('所属路线',jump(key('recipe',r.id),r.id)),btn('create','editOp',icon('Settings2')+'编辑工序','primary'))
  }
  if(type==='place'||type==='asset'){
    const b=geo(m,id),parent=ancestry(n).at(-2),next={shop:'line',line:'station',store:'bin'}[o.kind]
    const orig=geo(s.source.model,id),position=b=>b?`${b.x}, ${b.z} mm`:'未放置'
    const actions=s.original?btn('compare','','返回提案','secondary'):[type==='asset'&&!by(s.source.model.assets,id)&&!m.unitInstances.some(i=>i.equipment.some(a=>a.asset===id))&&btn('create','editAsset','编辑设备','secondary'),next&&plus(next,'新增'+places[next],'primary'),['shop','line','station'].includes(o.kind)&&plus('asset','登记设备'),b&&s.doc!=='space'&&btn('doc','space',icon('Map')+'编辑空间位置','primary'),unplaced(s)&&plus('placeObject','放置到平面','primary')].filter(Boolean).join('')
    return panel('对象属性',top+section('工程归属',props([['类别',type==='asset'?pools[by(m.pools,o.pool).kind]:places[o.kind]],['上级位置',jump(parent.key,parent.label,'link')],o.pool&&['能力',jump(key('pool',o.pool),o.pool,'link')],o.shift&&['工作班次',esc(o.shift)],b&&['占地尺寸',`${b.width} × ${b.depth} mm`],b&&!s.original&&['中心坐标',position(b)],b&&s.original&&['原版中心',position(orig)],b&&s.original&&['提案中心',position(b)]]))+
      (s.doc==='space'&&b&&!s.original?section('位置提案',moveForm(s,n,b)):'')+
      (related.length?section('关联工序 · 按能力',rowButtons(related)):'')+(n.children.length?section('下属对象',rowButtons(n.children)):'')+
      (!l?plus('layout','建立全厂布局'):'')+(type==='place'&&o.kind==='bin'?section('关联物料',m.parts.filter(p=>p.bin===id).map(p=>jump(key('part',p.id),p.label)).join('')||'无物料'):'') ,actions)
  }
  if(type==='part'||type==='recipe'){
    const p=type==='part'?o:by(m.parts,o.part),parents=m.parts.filter(a=>a.bom.some(b=>b.part===p.id))
    return panel('产品与工艺',top+section('物料主数据',props([['编码',esc(p.id)],['类别',parts[p.kind]],['转移批量',val(p.lot,p.unit)],['库位',p.bin?jump(key('place',p.bin),p.bin,'link'):'待补充']]))+
      section('直接用料',p.bom.map(b=>jump(key('part',b.part),`${by(m.parts,b.part).label} × ${b.qty}`)).join('')||'无下级物料')+
      (parents.length?section('上级装配',parents.map(a=>jump(key('part',a.id),a.label)).join('')):'')+
      (type==='part'?section('工艺路线',rowButtons(n.children)||(p.kind==='buy'?'外购物料，无自制工艺':'未定义')):section('路线工序',rowButtons(n.children)||'尚未添加工序')),
      type==='part'?btn('create','editPart','编辑物料','secondary')+(p.kind!=='buy'?plus('recipe','新增路线','primary'):''):plus('op','追加工序','primary'))
  }
  if(type==='definition'||type==='instance'||type==='call'){
    const fields=type==='definition'?[['定义版次',`v${o.revision}`],['工序槽位',o.stages.length],['在制输出',o.outputs[0].id]]:type==='instance'?[['所属空间',jump(key('place',o.place),o.place,'link')],['在制上限',o.wipLimit+' 批'],['锁定版次',`v${o.revision}`]]:[['调用路线',o.recipe],['工序数',o.links.length]]
    return panel('制造单元',top+section('装配属性',props(fields))+section(({definition:'部署实例',instance:'工艺调用',call:'关联工序'})[type],rowButtons(type==='call'?related:n.children)||'暂未配置')+(n.parent?section('上级对象',jump(n.parent.key,n.parent.label)):''),
      type==='definition'?btn('create','deploy','部署与调用','primary'):type==='call'?btn('create','rebind','调整部署','primary'):jump(n.parent.key,'查看单元定义'))
  }
  if(type==='pool'||type==='shift'){
    const assets=m.assets.filter(a=>a[type]===id),routes=m.recipes.flatMap(r=>r.steps.filter(o=>o.requires.some(a=>a.pool===id)).map(o=>jump(opKey(r.id,o.id),`${r.id} / ${o.id}`)))
    return panel('资源属性',top+section(type==='pool'?'能力类型':'每天时长',type==='pool'?pools[o.kind]:ms(o.duration))+section('登记资源',assets.map(a=>jump(key('asset',a.id),a.id)).join('')||'尚未登记')+(routes.length?section('工序要求',routes.join('')):''),plus('asset','登记设备','primary'))
  }
  return panel('工程属性',top+section('工程定义',props([['模型版本',m.version],['位置',m.places.length],['资源',m.assets.length],['产品与物料',m.parts.length],['工艺路线',m.recipes.length],['单元定义',m.unitDefinitions.length]]))+section('添加对象',plus('shop','车间')+plus('store','仓库')+plus('part','产品与物料')+plus('pool','能力组'))+section('提案边界','不依赖工单或运行记录。可先起草，再补齐引用。'),btn('create','model',icon('FileCode2')+'查看工程数据','secondary'))
}
function start(s){
  const m=s.model
  return `<div class="start"><h1>${esc(m.name)}</h1><p>从空间或产品开始。所有对象进入同一份工程提案。</p>
    ${[['制造空间',[['shop','车间'],['line','产线'],['station','工位'],['asset','设备']]],['资源条件',[['pool','设备能力'],['shift','工作班次']]],['仓储位置',[['store','仓库'],['bin','库位']]],['产品与工艺',[['part','产品与物料'],['recipe','工艺路线'],['op','加工工序']]]].map(([t,items])=>section(t,`<div class="hops">${items.map(([k,label])=>plus(k,label)).join('')}</div>`)).join('')}</div>`
}
function board(s){
  const m=s.model,n=selected(s),r=routeOf(s),l=s.original?s.source.model.layouts[0]:m.layouts[0],space=s.doc==='space'
  const ids=n.type==='op'?equipment(s,r,n.obj):n.type==='pool'?m.assets.filter(a=>a.pool===n.obj.id).map(a=>a.id):physical(l).filter(b=>ancestry(s.idx.nodes.get(locationKey(m,b.asset||b.bin))).includes(n)).map(b=>b.asset||b.bin)
  const names=Object.fromEntries(m.assets.map(a=>[a.id,`${a.id} ${a.pool}`]))
  const camera=cameraOf(s),showPlan=l&&(space||physical(l).length),canCompare=s.source.model.layouts.length&&JSON.stringify(m.layouts)!==JSON.stringify(s.source.model.layouts)
  return `<div class="board"><div class="map-head"><h2>${space?'空间布局':'全厂布局'}${s.original?badge('基线只读'):''}</h2>${showPlan?mapTools(camera):''}</div>
    ${space&&!s.original?`<div class="buildbar">${plus('shop','车间')}${plus('line','产线')}${plus('station','工位')}${plus('asset','设备')}${!l?plus('layout','建立平面'):unplaced(s)?plus('placeObject','放置到平面','primary'):''}</div>`:''}
    ${showPlan?drawing(l,{flat:camera.plane==='flat',zoom:camera.zoom,labels:camera.labels,selected:ids,names}):start(s)}
    <div class="legend"><span>${icon('Focus')}${s.original?'仅对照原始位置':space&&unplaced(s)?`${esc(n.label)} · 待放置`:n.type==='op'?ids.length+' 台关联设备':esc(n.label)}</span>${l?`<span>${l.machines.length} 台设备　${l.racks.length} 个库位</span>`:''}${canCompare?btn('compare','',s.original?'返回提案':'对照原位置','link'):''}<span>${l?`${l.width/1000} × ${l.depth/1000} m`:'未设平面'}</span></div></div>`
}
function product(s){
  const m=s.model,n=selected(s),r=routeOf(s),p=n.type==='part'?n.obj:r&&by(m.parts,r.part)
  const title=`<div class="heading" ${p&&p.kind!=='buy'?`data-product="${esc(p.id)}"`:''}><h1>${esc(p?.label||'产品与工艺')}</h1><div class="hops">${plus('part','产品与物料')}${p&&p.kind!=='buy'?plus('bom','用料')+plus('recipe','路线'):''}</div></div>`
  if(!p)return title+section('选择产品',rowButtons(s.idx.products)||empty('先创建产品或自制件'))
  const routes=m.recipes.filter(a=>a.part===p.id)
  const choices=`<div class="hops routes"><b>${esc(p.id)}</b>${routes.map(a=>tab('object',key('recipe',a.id),esc(a.id),r&&key('recipe',r.id),'Route')).join('')}${r?plus('op','追加工序','primary'):''}</div>`
  const bom=section('制造清单 · 单件定额',p.bom.map(b=>{const part=by(m.parts,b.part);return jump(key('part',part.id),`${part.label} / ${part.id}　${b.qty} ${part.unit}　${parts[part.kind]}`)}).join('')||'无下级用料')
  if(!r)return title+choices+(routes.length>1?'<p>请选择一条工艺路线，不同版本分别维护。</p>':'')+bom
  const step=(o,t)=>jump(opKey(r.id,o.id),t,'link')
  if(!r.steps.length)return title+choices+'<p>本路线尚无工序。点「追加工序」定义第一步。</p>'+bom
  const span=s.segment&&selectedSpan(s)
  const tools=`<div class="segment">${span?`<b>${num(span.start)} – ${num(span.end)}　${span.end-span.start+1} 道</b>${btn('create','batch','批改准备时间','secondary')}${btn('extract','','定义制造单元','primary')}${btn('clear-range','','取消选段','quiet')}`:btn('range','',icon('Waypoints')+(s.picking?'取消选段':'选取工艺段'),s.picking?'primary':'secondary')+(s.picking?'<small>请在工艺图中点选起点，再点终点</small>':'<small>也可选中工序后，按住 Shift 选终点</small>')}</div>`
  const graph=tools+`<div class="routegraph">${r.steps.map((o,i)=>btn('object',opKey(r.id,o.id),`<small>${num(i)}　${ms(o.cycle)}</small><b>${esc(o.id)}</b><small>${esc(o.requires.map(x=>x.pool).join(' / ')||'未关联能力')}</small>${o.rework!=='-'?`<small>返工至 ${esc(o.rework)}</small>`:''}`,'block'+(span&&i>=span.start&&i<=span.end?' in-range':''),`data-step="${i}" aria-pressed="${span?i>=span.start&&i<=span.end:n.obj===o}"`)).join(icon('MoveRight'))}</div>`
  const implicit=m.recipes.filter(a=>a.part===p.id).every(a=>!a.steps.some(o=>o.feeds.length||o.doses.length))
  const rows=allocations(m,r).map(a=>{
    const action=implicit?btn('quota',a.part.id,'改定额','link'):!a.locked&&r.steps.some(o=>canDose(m,o))?btn('allocate',a.part.id,'调整','link'):a.locked?'沿用定义':'只读'
    const cells=r.steps.map((o,i)=>{
      const x=a.lines.find(b=>b.op===o.id)
      const label=x?`${x.qty} / ${timing[x.timing]}`:'—'
      return `<td${x?'':' class="unused"'}${n.obj===o?' aria-current="true"':''}>${x?step(o,label):label}${x?`<span class="assignment">${num(i)} ${esc(o.id)}</span>`:''}</td>`
    }).join('')
    return `<tr><td>${jump(key('part',a.part.id),a.part.label,'link')}</td><td>${val(a.qty,a.part.unit)}</td>${cells}<td>${action}</td></tr>`
  }).join('')
  const matrix=`<div class="table matrix"><table><thead><tr><th>投入物料</th><th>定额</th>${r.steps.map((o,i)=>`<th${n.obj===o?' aria-current="true"':''}>${step(o,num(i))}</th>`).join('')}<th>分配</th></tr></thead><tbody>${rows}</tbody></table></div>`
  return title+choices+graph+`<h2>工序用料矩阵</h2>${p.bom.length?matrix:'<p>没有直接用料。</p>'}<small>点击自制件可展开下级路线。序号对应工序，显示单位用量与实耗时点。</small><h2>工序与资源要求</h2>`+
    table(['工序','能力要求','设备候选或单元绑定','周期'],r.steps.map((o,i)=>tr([step(o,`${num(i)} ${o.id}`),esc(o.requires.map(a=>a.pool).join(' / ')||'待关联'),(hasUnit(m,r,o)?'绑定 ':'候选 ')+equipment(s,r,o).map(a=>jump(key('asset',a),a,'link')).join(' '),ms(o.cycle)],o===n.obj)))
}
function unit(s){
  const m=s.model,node=s.idx.nodes.get(s.unit),chain=node?ancestry(node):[],[def,ins,ref]=chain.map(n=>n.obj)
  const head=`<div class="heading"><h1>制造单元</h1>${plus('unit','新建单元','primary')}</div>`
  const chooser=`<div class="hops">${s.idx.definitions.map(d=>jump(d.key,d.label,'link')).join('')}</div>`
  if(!def)return head+chooser+empty(m.unitDefinitions.length?'请选择定义，再查看对应的部署与调用。':'未配置原生制造单元')+'<p>从一段已有工艺开始，定义连续槽位和端口，再部署到空间。没有单元的工厂可直接使用普通工艺。</p>'+btn('doc','ppr','核对产品与工艺','secondary')
  const stage=(st,i)=>{
    const binding=ins?.equipment.find(a=>a.stage===st.id),link=ref?.links.find(x=>x.stage===st.id)
    const body=`${binding?portrait(geo(m,binding.asset)):icon('Component')}<b>${num(i)}　${esc(link?.step||st.id)}</b><small>${esc(st.id)} / ${esc(binding?.skill||opKinds[st.kind])}</small><span>${esc(binding?.asset||'未选实例')}</span>`
    return link?btn('object',opKey(ref.recipe,link.step),body,'slot',`data-stage="${esc(st.id)}" aria-pressed="${s.key===opKey(ref.recipe,link.step)}"`):`<div class="slot">${body}</div>`
  }
  return head+`<div class="hops">${chain.map(n=>jump(n.key,n.label,'link')).join(icon('ChevronRight'))}${badge('定义 v'+def.revision)}</div>`+
    (ins?`<p>${esc(ins.place)} / ${esc(ins.id)}　 在制上限 ${ins.wipLimit} 批</p>`:'')+
    section('输入端口',`<div class="ports">${def.inputs.map(a=>'<span>'+icon('Package')+esc(a.id)+(ref?' ← '+esc(ref.materials.find(x=>x.port===a.id).part):'')+'　'+esc(a.uses.map(u=>`${u.stage} ${u.qty} ${a.unit} / ${timing[u.timing]}`).join('、'))+'</span>').join('')||'无输入端口'}</div>`)+
    `<h2>${ref?esc(ref.recipe)+' / '+esc(ref.id):'工序槽位'}</h2><div class="assembly">${def.stages.map(stage).join(icon('MoveRight'))}</div>`+
    def.stages.flatMap(t=>t.checks.map(g=>`<p>${esc(g.standard)} ${val(`${g.lower}–${g.upper}`,g.unit)}　${t.limit?`不合格返回 ${esc(t.rework)}，最多 ${t.limit} 次。`:''}</p>`)).join('')+
    `<h2>在制输出</h2><p>${esc(def.outputs[0].id)}（${esc(def.outputs[0].unit)}） · 单元出站不等于成品实收。</p>`+
    (!ref?section(ins?'选择调用':'选择实例',rowButtons(node.children)||'未配置'):'')+(ref&&selected(s).type==='op'?jump(node.key,'查看调用与部署'):'')
}
function dock(s,errors){
  const m=s.model,r=routeOf(s),n=selected(s)
  const tabs=[['route','工艺路线'],['materials','工序用料'],['changes',`变更 ${s.history.length}`],['issues',`诊断 ${errors.length}`]]
  const choose=pick('route','选择工艺',[['','选择路线'],...m.recipes.map(x=>[x.id,routeTitle(m,x)])],s.route,'route')
  let content
  if(s.dock==='issues')content=`<small>本地检查 · 仅核对部分必填、资源与用料引用，未执行编译或预演。</small>`+(errors.map((e,i)=>btn('issue',i,icon('TriangleAlert')+esc(e.message)+icon('ChevronRight'),'more')).join('')||'<p>当前检查范围内未发现缺项。</p>')
  else if(s.dock==='changes')content=s.history.map((h,i)=>btn('locate',i,`${num(i)}　${esc(h.summary)}`+icon('ChevronRight'),'more')).reverse().join('')||'<p>本页尚无变更。浏览与选择不会写入工程。</p>'
  else if(!r||!r.steps.length)content=r?plus('op','添加首道工序'):m.recipes.length?'<p>从产品或右侧路线选择器指定工艺。</p>':plus('part','创建产品')+plus('recipe','新增工艺路线')
  else if(s.dock==='materials')content=allocations(m,r).map(a=>jump(key('part',a.part.id),`${a.part.label}　${a.qty} ${a.part.unit} / ${a.lines.map(l=>l.op).join('、')}`)).join('')||'<p>本路线没有直接用料。</p>'
  else content=r.steps.map((o,i)=>{
    const k=opKey(r.id,o.id),linked=n.links.has(s.idx.nodes.get(k))
    return btn('object',k,`<span class="ord">${num(i)}</span><b>${esc(o.id)}</b><small>${linked?'关联 · ':''}${ms(o.cycle)}</small>`,linked?'step linked':'step',`aria-pressed="${n.obj===o}"`)
  }).join('')
  return `<div class="dock"><div class="bar">${tabs.map(([k,t])=>tab('dock',k,t,s.dock)).join('')}${choose}</div><div class="${s.dock==='route'&&r?.steps.length?'steps':'list'}" data-scroll="dock-${s.dock}">${content}</div></div>`
}
export function view(s,all){
  const m=s.model,errors=issues(s),l=m.layouts[0],count=s.history.length
  const nav=`<header><div class="logo">${logo}O2MES</div><div class="plant">${icon('Factory')}${pick('project','切换工程',all.map((a,i)=>[String(i),`${a.source.name} / ${a.source.label}`]),String(all.indexOf(s)))}</div>
    <nav aria-label="工作视角"><span class="tab" aria-current="page">${icon('Boxes')}制造规划</span><span class="tab" title="不在本轮原型内">${icon('ClipboardList')}制造执行</span><span class="tab" title="不在本轮原型内">${icon('ChartGantt')}制造分析</span></nav>
    <div class="help">${icon('Unplug')}离线设计${btn('create','help',icon('CircleHelp'),'ib','aria-label="原型说明"')}</div></header>`
  const tools=`<div class="sub">${icon('PanelLeft')}<b>制造工程</b><span class="context">${esc(s.source.label)}　v${m.version}</span>${plus('new','新建工程','quiet')}
    <div class="end">${badge(count?`本地提案 · ${count} 项`:s.source.local?'空白起草':'教学模型',count?'wait':'')}${ib('undo','撤销','Undo2',!count||!!s.edit)}${ib('redo','重做','Redo2',!s.future.length||!!s.edit)}${btn('check','',icon('InspectionPanel')+'本地检查','secondary')}${btn('components','',icon('Plus')+'创建对象','primary')}${ib('right','切换属性栏','PanelRight')}</div></div>`
  const mobile=`<div class="mobile bar">${[['tree','工程树'],['document','工程文档'],['details','属性']].map(([k,t])=>tab('mobile',k,t,s.mobile)).join('')}</div>`
  const pins=s.tabs.map(t=>`<span class="pin">${tab('pinned',t.key,esc(t.title),s.tab)}${btn('unpin',t.key,icon('X'),'ib',`aria-label="关闭 ${esc(t.title)}"`)}</span>`).join('')
  const pending=s.edit?.paused?`<div class="pending">${btn('resume','',icon('Settings2')+'返回待配置 · '+esc(s.edit.title),'link')}${btn('cancel','','取消配置')}</div>`:''
  const side=s.edit&&!s.edit.paused?'<aside class="inspector configuring"></aside>':inspector(s)
  return nav+tools+mobile+`<div class="workspace ${s.right?'':'hide-right'}" data-mobile="${s.mobile}">${l?figures(l):''}${explorer(s)}<main><div class="docs" data-scroll="tabs">${docs.map(([k,t,i])=>tab('doc',k,t,s.tab?'':s.doc,i)).join('')}${pins}</div>${pending}<div class="feedback" role="alert" hidden></div>
    ${['overview','space'].includes(s.doc)?board(s):`<article class="sheet" data-scroll="${s.doc}">${s.doc==='ppr'?product(s):unit(s)}</article>`}${dock(s,errors)}</main>${side}</div>
    <footer>${icon('ShieldCheck')}${s.source.local?'本地工程提案':'教学工程，非现场数据'}<span>${m.recipes.length} 条路线　${m.recipes.reduce((a,r)=>a+r.steps.length,0)} 道工序　${m.assets.length} 项资源　${m.unitDefinitions.length} 个单元定义</span><span>Factory v${version}　/　仅本页 · 未编译</span></footer>`
}
