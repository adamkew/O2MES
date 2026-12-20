import {ancestry,engineeringIndex,objectKey} from '../../../web/workbench-model.js'
import {allocations,timing} from '../../../web/coordination-model.js'
import {conflict,withGeometry} from '../../../web/layout-model.js'
import {drawing,portrait,figures} from './drawing.js'
import {btn,ib,icon,tab,pick,search,props,section,empty,badge,panel,num,ms,val,by,table,tr,findGeo,mapTools,esc} from './ui.js'

export const documents=[['overview','工程总图','LayoutDashboard'],['space','空间布局','Map'],['ppr','产品与工艺','Workflow'],['unit','单元装配','Component']]
const opKey=(r,i)=>objectKey('op',r.steps[i].id,r.id)
const machineKey=(m,id)=>objectKey(by(m.assets,id)?'asset':'place',id)
const kind={run:'加工',first:'首件',test:'测试',inspect:'检验',heat:'热处理',pack:'包装'}
const machines=(m,ir)=>ir.manufacturingUnit?[ir.manufacturingUnit.asset]:ir.semantic?ir.semantic.candidates.filter(c=>c.accepted&&c.role==='machine').map(c=>c.asset):m.assets.filter(a=>ir.requires.includes(a.pool)&&by(m.pools,a.pool).kind==='machine').map(a=>a.id)
const routeTitle=(m,r)=>`${by(m.parts,r.part).label} / ${r.id}`
export function initialize(s,data){
  const m=data.model
  s.index=engineeringIndex(m)
  s.index.products.sort((a,b)=>Number(b.obj.kind==='finish')-Number(a.obj.kind==='finish'))
  s.open=new Set(['products','space'])
  s.undo=[];s.redo=[];s.layout=m.layouts[0];s.position={};s.editError='';s.query=''
  const [route,step]=s.plant==='lydia'?['EV-R1','整车合装']:['法兰-A','钻孔']
  choose(s,data,objectKey('op',step,route))
}
export function choose(s,data,key){
  const node=s.index.nodes.get(key),{type,obj,parent}=node
  s.key=key;s.query='';s.editError=''
  const path=ancestry(node)
  s.open.add(path[0].type==='part'?(path[0].children.length?'products':'parts'):path[0].type==='factory'?'space':'units')
  for(const n of path)s.open.add(n.key)
  if(type==='recipe'||type==='op'){
    const route=type==='op'?parent.obj:obj
    s.route=route.id;s.step=type==='op'?route.steps.indexOf(obj):0
    if(s.doc==='space'||(s.doc==='unit'&&!data.model.unitCalls.some(c=>c.recipe===route.id&&c.links.some(l=>l.step===obj.id))))s.doc='overview'
  }else if(['asset','place','factory'].includes(type)){
    if(s.doc!=='space')s.doc='overview'
  }else if(type==='part'){
    if(node.children.length===1){s.route=node.children[0].obj.id;s.step=0}
    s.doc='ppr'
  }else s.doc='unit'
}
export function move(s){
  const b=findGeo(s.layout,s.index.nodes.get(s.key).obj.id),p=s.position[s.key]
  if(!b||!p||s.doc!=='space')return
  if(![p.x,p.z].every(x=>/^\d+$/.test(x)&&Number.isSafeInteger(+x))){s.editError='X、Z 均须填写非负整数毫米。';return}
  const next={...b,id:b.asset||b.bin,x:+p.x,z:+p.z}
  s.editError=conflict(s.layout,[...s.layout.machines,...s.layout.racks],[next])
  if(s.editError)return
  if(next.x!==b.x||next.z!==b.z){s.undo.push(s.layout);s.redo=[];s.layout=withGeometry(s.layout,[next])}
  delete s.position[s.key]
}
function explorer(s,m){
  const {products,spaces,definitions,nodes}=s.index
  function folder(key,label,i,children){
    const open=s.open.has(key)
    return `<div class="branch">${btn('toggle',key,icon(open?'ChevronDown':'ChevronRight')+icon(i)+label,'tree-head',`aria-expanded="${open}"`)}${open?children:''}</div>`
  }
  function row(n){
    const {key,type,label,obj,children}=n,open=s.open.has(key)
    const prefix=type==='op'?`<span class="ord">${num(n.parent.children.indexOf(n))}</span>`:icon(({asset:'Cpu',recipe:'Route',part:'Box',place:obj.kind==='bin'?'Package':'Folder',definition:'Component',instance:'Boxes',call:'GitBranch'})[type])
    return `<div class="twig"><div class="node ${s.key===key?'current':''}">${children.length?btn('toggle',key,icon(open?'ChevronDown':'ChevronRight'),'arrow',`aria-label="展开或收起${label}" aria-expanded="${open}"`):''}${btn('object',key,prefix+`<span>${type==='part'&&obj.kind==='finish'?label.split('（')[0]:label}</span>`,'leaf',`title="${label}" ${s.key===key?'aria-current="true"':''}`)}</div>${open?children.map(row).join(''):''}</div>`
  }
  const hits=[...nodes.values()].filter(n=>n.type!=='factory'&&[n.label,n.kind,n.obj.id].join(' ').toLowerCase().includes(s.query.trim().toLowerCase()))
  const matches=hits.map(n=>btn('object',n.key,`<strong>${n.label}</strong><small>${ancestry(n).map(a=>a.label).join(' / ')}</small>`,'result')).join('')
  return `<aside class="explorer"><h2>${icon('FolderOpen')}工程资源管理器</h2>${search('query','搜索工序、物料或设备',s.query)}<div class="tree" data-scroll="tree">${s.query.trim()?matches||empty('未匹配到工程对象'):folder('products','产品与工艺','Boxes',products.filter(x=>x.children.length).map(row).join(''))+folder('space','制造空间','Factory',spaces[0].children.map(row).join(''))+folder('parts','采购物料','Package',products.filter(x=>!x.children.length).map(row).join(''))+folder('units','制造单元','Component',definitions.map(row).join('')||btn('doc','unit','查看适用条件','leaf'))}</div><div class="rail-foot">${icon('FileCode2')}Factory v${s.data.manifest.metamodel}${btn('model','','模型数据','link')}</div></aside>`
}
function cut(c){
  const {s,data:{model:m,ir}}=c,r=by(m.recipes,s.route),p=by(m.parts,r.part),op=r.steps[s.step]
  const item=s.index.nodes.get(s.key),rows=ir.filter(a=>a.recipe===r.id),current=rows.find(a=>a.op===op.id)
  const assets=machines(m,current),need=allocations(m,r)
  return {...c,m,r,p,op,item,rows,current,assets,need}
}
function inspector(c){
  const {s,m,r,p,item,op,current:a,assets,need}=c
  const {type,obj,kind:role,label}=item
  const path=ancestry(item).slice(0,-1).map(n=>n.label).join(' / ')
  const title=`<div class="intro"><small>${path||role}</small><h1>${label}</h1></div>`
  if(type==='op'){
    const material=need.flatMap(n=>n.lines.filter(l=>l.op===op.id).map(l=>[n.part.label,val(l.qty,n.part.unit)]))
    const gate=a.control.standard,u=a.manufacturingUnit
    const selected=assets.map(id=>{
      const node=s.index.nodes.get(machineKey(m,id))
      return btn('machine',id,portrait(findGeo(s.layout,id))+`<span><b>${id}　${node.obj.pool}</b><small>${ancestry(node).slice(1,-1).map(n=>n.label).join(' / ')}</small></span>`+icon('ChevronRight'),'binding')
    }).join('')
    const more=op.bindings[0]
    return panel('工序属性',`<div class="intro"><small>${routeTitle(m,r)}</small><h1><span class="index">${num(s.step)}</span>${op.id}</h1></div>`+
      section('工艺参数',props([['类型',kind[op.kind]],['准备时间',ms(op.setup)],['加工周期',ms(op.cycle)],['转移批量',val(p.lot,p.unit)],['开工方式',a.control.strategy.mode==='confirmed'?'确认开工':'直接开工'],op.rework!=='-'&&['返工至',`${op.rework}，上限 ${op.limit} 次`]]))+
      section(u?'单元绑定设备':'候选设备',selected+props([['技能与工装',a.requires.filter(x=>by(m.pools,x).kind!=='machine').join('、')]]))+
      (material.length?section('单件用料',props(material)):'')+
      (gate?section('检验规范',props([[gate.id,val(`${gate.lower}–${gate.upper}`,gate.unit)],['量具',gate.gauge]])):'')+
      (more?section('加工要求',props([['材料',more.material],['直径',val(more.diameter,more.unit)],['公差',val(more.tolerance,more.unit)]])):'')+
      (u?section('制造单元',btn('doc','unit',icon('Component')+u.instance+icon('ChevronRight'),'more')):''),btn('actual','',icon('Play')+'查看工序派工','primary'))
  }
  const geo=findGeo(s.doc==='space'?s.layout:m.layouts[0],obj.id),pending=s.position[s.key]||geo
  const links=[...item.links].filter(n=>n?.type==='op').map(n=>btn('object',n.key,`${n.parent.label} / ${n.label}`+icon('ChevronRight'),'more')).join('')
  if(type==='asset'||type==='place')return panel('对象属性',title+section('工程归属',props([['类别',role],obj.shift&&['班次',obj.shift],geo&&['占地尺寸',`${geo.width} × ${geo.depth} mm`],geo&&['高度',val(geo.height,'mm')],geo&&['中心坐标',`${geo.x}, ${geo.z} mm`]]))+
    (geo&&s.doc==='space'?section('位置提案',`<form id="edit"><div class="coords">${['x','z'].map(k=>`<label>${k.toUpperCase()} / mm<input data-pos="${k}" inputmode="numeric" value="${esc(pending[k])}"></label>`).join('')}</div><p class="error" role="alert">${s.editError}</p><button class="primary">应用位置提案</button></form><small>仅本页试排，不修改编译或试制记录。</small>`):'')+
    (links?section('关联工序',links):'')+(item.children.length?section('下属对象',item.children.map(x=>btn('object',x.key,x.label+icon('ChevronRight'),'more')).join('')):''),geo&&s.doc!=='space'?btn('doc','space','编辑空间位置','primary'):'')
  if(type==='part'||type==='recipe'){
    const part=type==='part'?obj:p
    return panel('产品与工艺',title+section('物料主数据',props([['物料编号',part.id],['转移批量',val(part.lot,part.unit)],['库位',part.bin]]))+section('直接用料',part.bom.length?props(part.bom.map(n=>[by(m.parts,n.part).label,val(n.qty,by(m.parts,n.part).unit)])):empty('外购物料，无下级用料'))+section('工艺路线',m.recipes.filter(x=>x.part===part.id).map(x=>btn('route',x.id,`${x.id}　${x.steps.length} 道工序`+icon('ChevronRight'),'more')).join('')||empty('无自制路线')))
  }
  return panel('制造单元',title+section('关联工序',links||'在装配图选择加工槽位。'))
}
function ppr({s,r,p,m,need,rows}){
  return `<article class="sheet" data-scroll="ppr"><div class="heading"><h1>产品与工艺</h1>${badge(`${r.steps.length} 道工序`)}</div><p>${p.label} / ${p.id} / ${r.id}</p><h2>工序用料矩阵</h2>
  ${table(['直接用料','单件定额',...r.steps.map((o,i)=>btn('step',i,num(i),'link',`title="${o.id}"`))],need.map(n=>tr([btn('object',objectKey('part',n.part.id),n.part.label,'link'),val(n.qty,n.part.unit),...r.steps.map((op,i)=>{const l=n.lines.find(x=>x.op===op.id);return l?btn('step',i,`${val(l.qty,n.part.unit)} / ${timing[l.timing]}`,'link'):'—'})]))) }
  <small>每${p.unit}投料量 / 实耗时点。${need.some(n=>n.part.kind==='make')?'点自制件查看下级路线。':''}列号对应下方工序。</small><h2>工序与资源要求</h2>
  ${table(['工序','设备候选 / 绑定','技能与工装','周期'],rows.map((a,i)=>tr([btn('step',i,`${num(i)}　${a.op}`,'link'),machines(m,a).map(id=>btn('machine',id,id,'link')).join(' '),a.requires.slice(1).join('、'),ms(a.cycle)],s.step===i)))}
  <small>候选来自能力匹配，不代表已派工。${r.steps.some(o=>o.rework!=='-')?'选择检验工序核对返工范围。':''}</small></article>`
}
function unit({s,m,p}){
  const u=m.unitDefinitions[0],i=m.unitInstances[0],call=m.unitCalls[0]
  if(!u)return `<article class="sheet"><h1>制造单元装配</h1>${empty('当前模型未配置原生制造单元。')}${p.lot!==1?`<h2>${p.label} / ${s.route}</h2><p>转移批量为 ${val(p.lot,p.unit)}。当前单元契约仅支持单件路线，不能把批量工序直接组合成单元。</p>${btn('doc','ppr','核对工艺与资源','secondary')}`:`<p>原始里达工艺独立运行。可切换到使用本项目示例组合包预编译的独立教学版本，核对三道工序的部署。</p>${btn('scenario','unit','查看单元组合版','primary')}`}</article>`
  return `<article class="sheet" data-scroll="unit"><div class="heading"><h1>${u.id}</h1>${badge('定义 v'+u.revision)}</div><p>${i.place} / ${i.id}　 在制上限 ${i.wipLimit} 批</p><h2>输入端口</h2><div class="ports">${call.materials.map(x=>`${icon('Package')}${x.port} ← ${x.part}`).join('')}</div>
    <h2>${call.recipe} / ${call.id}</h2><div class="assembly">${call.links.map(l=>{
      const a=i.equipment.find(e=>e.stage===l.stage),k=objectKey('op',l.step,call.recipe)
      return btn('object',k,portrait(findGeo(s.layout,a.asset))+`<b>${l.step}</b><small>${l.stage} / ${a.skill}</small>${a.asset}`,'slot',`aria-pressed="${k===s.key}"`)
    }).join(icon('MoveRight'))}</div>
    <p>${u.stages.flatMap(a=>a.checks.map(g=>`${g.standard} ${val(`${g.lower}–${g.upper}`,g.unit)}，不合格返回${a.rework}，最多 ${a.limit} 次。`)).join('')}</p>
    <h2>在制输出</h2><p>${u.outputs.map(o=>`${o.id}（${o.unit}）`).join('、')}。单元出站不等于成品实收。</p>${btn('workspace','trial',icon('Play')+'核对试制执行','secondary')}</article>`
}
function dock({s,m,r,need,rows,data}){
  return `<div class="dock"><div class="bar">${['工艺路线','工序用料','编译记录'].map((x,i)=>tab('dock',String(i),x,s.dock)).join('')}${pick('route','选择工艺',m.recipes.map(x=>[x.id,routeTitle(m,x)]),r.id,'route')}</div>
  ${s.dock==='0'?`<div class="steps" data-scroll="steps">${r.steps.map((o,i)=>btn('step',i,`<span class="ord">${num(i)}</span><b>${o.id}</b><small>${ms(o.cycle)}</small>`,'step',`aria-pressed="${s.step===i}"`)).join('')}</div>`:s.dock==='1'?`<div class="list">${need.map(n=>btn('step',r.steps.findIndex(o=>o.id===n.lines[0]?.op),`${n.part.label}　${val(n.qty,n.part.unit)} / ${n.lines.map(l=>l.op).join('、')}`,'more')).join('')}</div>`:`<p class="note">${badge('已编译','ok')} ${data.manifest.compiler}　${rows.length} 道工序　${data.manifest.runtime}<br>来自离线编译快照，不包含本页位置提案。</p>`}</div>`
}
export function engineering(ctx){
  const c=cut(ctx),{s,m,r,item,assets}=c,layout=s.doc==='space'?s.layout:m.layouts[0]
  const names=Object.fromEntries(layout.machines.map(b=>[b.asset,`${b.asset} ${by(m.assets,b.asset).pool}`]))
  const selected=item.type==='op'?assets:[item.obj.id,...layout.machines.filter(b=>ancestry(s.index.nodes.get(machineKey(m,b.asset))).includes(item)).map(b=>b.asset)]
  const board=`<div class="board"><div class="map-head"><h2>${s.doc==='space'?'位置试排':s.undo.length?'全厂布局（编译快照）':'全厂布局'}</h2>${mapTools(s,s.doc==='space')}</div>${drawing(layout,{flat:s.plane==='flat',labels:s.labels,zoom:s.zoom,names,selected})}
  <div class="legend"><span>${icon('Focus')}${s.doc==='space'&&!findGeo(layout,item.obj.id)?'选择图中设备或库位试排':item.type==='op'?`${assets.length} 台关联设备`:'当前范围'}</span><span>${layout.machines.length} 台设备　${layout.racks.length} 个库位</span><span>${layout.width/1000} × ${layout.depth/1000} m</span></div></div>`
  return `${figures(layout)}${explorer(s,m)}<main><div class="docs">${documents.map(([k,n,i])=>tab('doc',k,n,s.doc,i)).join('')}</div>${s.doc==='ppr'?ppr(c):s.doc==='unit'?unit(c):board}${dock(c)}</main>${inspector(c)}`
}
export function engineeringAction(s,data,go,id){
  const m=data.model
  switch(go){
    case 'toggle':s.open.has(id)?s.open.delete(id):s.open.add(id);break
    case 'object':choose(s,data,id);break
    case 'machine':choose(s,data,machineKey(m,id));break
    case 'route':choose(s,data,opKey(by(m.recipes,id),0));break
    case 'step':choose(s,data,opKey(by(m.recipes,s.route),+id));break
    case 'doc':{
      if(id==='space'&&s.index.nodes.get(s.key).type==='op'){
        const {assets}=cut({s,data});if(assets.length===1)choose(s,data,machineKey(m,assets[0]))
      }
      if(id==='unit'&&m.unitCalls.length){const call=m.unitCalls[0];if(!call.links.some(l=>s.key===objectKey('op',l.step,call.recipe)))choose(s,data,objectKey('op',call.links[0].step,call.recipe))}
      s.doc=id;s.zoom=1;break
    }
    case 'undo':case 'redo':{
      s[go==='undo'?'redo':'undo'].push(s.layout);s.layout=s[go].pop();s.editError='';break
    }
    case 'dock':s.dock=id;break
  }
}
