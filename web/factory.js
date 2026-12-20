import {hierarchy} from './hierarchy.js'
import {experiment,ruleFields,collectRules} from './engineering.js'
import {assembly} from './assembly.js'
import {selection,selectOperation,focusLabel} from './selection.js'
import {sceneBoard} from './scene-board.js'
import {layoutEditor} from './space.js'
import {allocation,machineLabel,orderLabel,routeText} from './mom.js'
import {workspace} from './projects.js'
import {operationFields,releaseRule,resourceDesign,qualityDesign} from './production-design.js'
import {Graph} from '@antv/x6'
import {$,esc, svg,clock,table} from './ui.js'
import {orderColor} from './charts.js'
import {playbackBoard,conclusion,clockFor} from './playback.js'
import {entity} from './modeling.js'
import {operationsView, operationsAction, inspectBatch} from './operations.js'
import {executionView,executionAction,executionEvents,runLabel,selectUnit} from './execution.js'
import {semanticView, semanticInspector, highlightEvidence, inspectIR, inspectOntology, compareFactory} from './semantics.js'

const events = (r,k) => r.events.map(x=>x.event).filter(e=>e[0]===k)
const small = (name,val) => `<div><small>${esc(name)}</small><strong>${esc(val)}</strong></div>`
const sum = xs => xs.reduce((a,b)=>a+b,0)
// Serial output and transfer lots are different counts, regardless of
// whether a factory also records jobs, people and maintenance.
const tracksSerials=r=>r.orders.some(o=>r.model.parts.some(p=>p.id===o.sku&&p.kind==='finish'))
const serialUnit=r=>{
  const units=new Set(r.model.parts.filter(p=>p.kind==='finish'&&r.orders.some(o=>o.sku===p.id)).map(p=>p.unit))
  return units.size===1?[...units][0]:'个序列号'
}
const reason = {'unit-capacity':'等待单元批位',warehouse:'待仓库实点接收','rework-review':'待返工用料复核','rework-delivery':'待返工追加配送',prepare:'待仓管备料',delivery:'待逐批送达',returning:'待退清余料','wait-limit':'超期，等待复核',dedication:'需要原机',calibration:'量具校准已过期',expired:'物料已过期',material:'缺料',offline:'资源离线',busy:'资源占用',first:'等待首件放行',
  load:'等待组批',choice:'等待选做决策',shift:'等待开班',qualification:'等待有效资质',hold:'作业挂起',quarantine:'质量隔离','':'待处置'}

const text = {
  'material-received':'待检来料','material-inspected':'来料实测','material-disposition':'来料处置','material-returned':'拒收退供',
  'job-authorized':'工单准入批准','rework-authorized':'返工用料批准','rework-delivered':'返工配送','rework-consumed':'返工实耗','rework-returned':'返工余料退回',
  'output-awaiting-receipt':'完工待入库','warehouse-received':'仓库实点接收','job-reconciled':'工单对账关闭',
  'wait-opened':'开始等待计时','wait-expired':'等待超期','wait-cleared':'复核放行','wait-met':'按期开工',
  'wait-exceeded':'超期开工','machine-bound':'登记来源设备','machine-match':'沿用来源设备',
  ...executionEvents,departed:'搬运出发',arrived:'到站',
  'job-released':'投放作业','job-held':'挂起作业','job-resumed':'恢复作业','job-cancelled':'撤单','job-scheduled':'接收作业',
  measured:'实测',disposition:'质量处置',adjusted:'复核调账',moved:'移库',counted:'盘点',
  'repair-opened':'报修','repair-started':'开修','repair-paused':'维修中断','repair-finished':'完修','repair-reviewed':'验收',
  supplied:'到料',ordered:'订单下达',demand:'物料需求',shortage:'短缺',job:'生产工单',lot:'转移批',
  'visit-opened':'工序访问开始','visit-closed':'工序访问结束','visit-unit':'单件进度',
  'resource-claimed':'资源占用','resource-released':'资源释放','transfer-loaded':'装车','transfer-unloaded':'卸车',
  issued:'领料',consumed:'消耗',returned:'退料',dispatched:'派工',reported:'报工',inspected:'检验',
  received:'入库',serialized:'成品赋码',fulfilled:'订单结清',waiting:'等待',approved:'首件放行',
  interrupted:'中断',resumed:'续作',fault:'故障',restored:'恢复',maintenance:'保养',absent:'缺勤',
  activated:'切换版本',rejected:'首件拒收',corrected:'整改',loaded:'合炉',reworked:'返工',
  scrapped:'报废',makeup:'补产',quarantined:'隔离',split:'拆批',clock:'班次时点',reserved:'预留'
}

function inventory(r) {
  const qty=(arr,sku)=>sum(arr.filter(e=>e[2]===sku).map(e=>e[3]))
  return table(['编码','物料','单位','默认库位','期初','到料',...(r.operations?['盘差调整']:[]),'自产入库','已消耗','在库','其中隔离'],
    r.materials.map(m=>{
      const p=r.model.parts.find(x=>x.id===m.sku)
      return [m.sku,p.label,p.unit,p.bin,sum(r.model.stocks.filter(x=>x.part===p.id).map(x=>x.qty)),
        qty(events(r,'supplied'),p.id),...(r.operations?[sum(r.operations.counts.filter(c=>c.phase==='adjusted'&&
          r.stock.some(b=>b.lot===c.lot&&b.sku===p.id)).map(c=>c.delta))]:[]),qty(events(r,'received'),p.id),m.consumed,m.stock,
        sum(r.stock.filter(b=>b.sku===p.id&&b.held).map(b=>b.qty))]
    }))
}

// Derive graph depth, links and quantities from compiled parts, including
// intermediate assemblies. The side panel reads the pinned recipe versions.
function bom(el,r,part,onPart){
  el.innerHTML='<div class="fac-graph"></div>'
  const container=el.firstChild,parts=r.model.parts
  const graph=new Graph({container,async:false,interacting:false,panning:true})
  const columns=[],depth=new Map(),nodes=new Map()
  function level(p) {
    if(!depth.has(p.id)){
      const parents=parts.filter(x=>x.bom.some(n=>n.part===p.id))
      depth.set(p.id,parents.length?1+Math.max(...parents.map(level)):0)
    }
    return depth.get(p.id)
  }
  const max=Math.max(...parts.map(level))
  for(const p of parts) (columns[max-level(p)]??=[]).push(p)
  for(const col of columns)col.sort((a,b)=>b.bom.length-a.bom.length)
  const height=Math.max(...columns.map(c=>c.length))*72
  columns.forEach((col,i)=>col.forEach((p,j)=>{
    const node=graph.addNode({shape:'rect',x:230*i,y:col.length===1?height/2-24:j*72+12,width:144,height:48,
      attrs:{body:{stroke:'#c2d3ea',fill:'#f4f8ff',rx:7,ry:7,cursor:'pointer'},
        label:{text:p.label+'\n'+p.id,fill:'#254572',fontSize:12,lineHeight:17,cursor:'pointer'}},data:p})
    nodes.set(p.id,node)
  }))
  for(const p of parts) for(const n of p.bom) graph.addEdge({
    source:{cell:nodes.get(n.part).id,anchor:'right'},target:{cell:nodes.get(p.id).id,anchor:'left'},
    attrs:{line:{stroke:'#849abb',targetMarker:{name:'block',size:6}}},
    labels:[{position:.33,attrs:{label:{text:'×'+n.qty,fill:'#2458af',fontSize:12}}}],zIndex:-1})
  graph.on('node:click',({node})=>onPart(parts.find(p=>p.id===node.getData().id)))
  const select=p=>{
    for(const [id,n] of nodes){
      n.attr('body/stroke',id===p.id?'#2464ea':'#c2d3ea')
      n.attr('body/fill',id===p.id?'#e5efff':'#f6f9ff')
      n.attr('body/strokeWidth',id===p.id?2:1)
    }
  }
  select(part)
  const resize=()=>{graph.resize(container.clientWidth,container.clientHeight);graph.zoomToFit({padding:18,maxScale:1.1});graph.centerContent()}
  const observer=new ResizeObserver(resize)
  observer.observe(container)
  resize()
  return {select,dispose(){observer.disconnect();graph.dispose()},resize}
}

function trace(el,r) {
  el.innerHTML=`<article><h3>序列号与批次追溯 <small>批次显示原始投料，单件谱系显示换件后的装配</small></h3>
    <div class="fac-find"><input id="fac-query" placeholder="输入序列号、原料或转移批号" aria-label="追溯查询">
    <span></span><button class="btn" data-act="assembly">三维装配与召回</button></div><div id="fac-match"></div><div id="fac-steps"></div></article>`
  const q=el.querySelector('input'),match=el.querySelector('#fac-match'),detail=el.querySelector('#fac-steps')
  const url=new URL(location.href)
  const restore=history.state?.trace
  q.value=restore?.filter??(url.searchParams.get('view')==='trace'?url.searchParams.get('job')||'':'')
  function draw() {
    const key=q.value.trim().toUpperCase()
    const units=r.execution?.units||[]
    const contains=v=>v.toUpperCase().includes(key)
    const relevant=u=>contains(u.id)||u.parts.some(p=>p.sources.some(contains))||
      u.history.some(h=>contains(h.old_lot)||contains(h.new_lot))
    const hits=r.trace.filter(t=>[t.order,t.lot,...t.sources,...t.serials].some(contains)||units.some(u=>u.lot===t.lot&&relevant(u)))
    const count=sum(hits.map(t=>t.serials.filter(sn=>!key.startsWith('SN-')||sn.includes(key)).length))
    el.querySelector('.fac-find span').textContent=`匹配 ${hits.length} 批 · ${count} ${serialUnit(r)}`
    match.innerHTML=hits.map((t,i)=>`<button data-batch="${i}" class="${t.held?'hold':''}">${esc(t.lot)} · ${t.qty??t.serials.length} ${esc(t.unit||serialUnit(r))}${t.held?' · 隔离':''}</button>`).join('')
    function show(i) {
      const t=hits[i]
      const trace={filter:q.value,batch:t?.lot}
      history.replaceState({...history.state,trace},'',location.href)
      for(const b of match.children) b.classList.toggle('selected',+b.dataset.batch===i)
      if (!t) {detail.innerHTML='<p class="empty">没有匹配的成品入库记录</p>';return}
      detail.innerHTML=`<h4>订单 ${esc(t.order)}　${esc(t.lot)} ${t.serials.length?'同批序列号':'按批次追溯'}</h4><p>${esc(t.serials.join('　'))}</p>
        ${units.filter(u=>u.lot===t.lot&&(!key.startsWith('SN-')||contains(u.id))).map(u=>
          ctrl('unit-info',u.id+' · 装配 v'+u.revision+(u.scrapped?' · 报废':u.held?' · 隔离':''),u.id)).join('')}
        <h4>原始投料及上游批次</h4><p>${esc(t.sources.join('　'))}</p>
        ${r.operations?'<h4>实测记录</h4>'+table(['批次','令牌','特性','检验员','实测','单位','判定'],t.steps.filter(s=>['measured','reading'].includes(s[0])).map(s=>{
          if(s[0]==='measured')return s.slice(1)
          const m=r.operations.measurements.find(m=>m.reference===s[10])
          return [s[1],s[2],s[3],m?.employee||s[8],s[5],s[6],
            r.execution?.measurements.some(x=>x.supersedes===s[10])?'已更正':s[9]===0?'合格':'超差']
        })):''}
        <h4>检验与处置</h4>${table(['批次','检验','合格','返工','报废'],t.steps.filter(s=>s[0]==='inspected').map(s=>s.slice(1,6)))}
        <h4>实际派工</h4>${table(['派工号','领批','工序','设备','人员','夹具','刀具','版本'],
          t.steps.filter(s=>['dispatched','inspection-assigned'].includes(s[0])).map(s=>[s[2],s[1],s[3],s[4],s[7],s[8],s[9],s[10]]))}`
    }
    match.onclick=e=>{if(e.target.dataset.batch)show(+e.target.dataset.batch)}
    show(Math.max(0,hits.findIndex(t=>t.lot===history.state?.trace?.batch)))
  }
  q.oninput=draw
  draw()
}

const kind={run:'加工',first:'首件',heat:'合炉',inspect:'检验',test:'测试',pack:'包装'}
import {presentation} from './actions.js'
const ctrl=(act,label,arg='',glyph='')=>`<button type="button" class="btn" ${presentation(act,arg)} data-act="${esc(act)}" data-arg="${esc(arg)}">${glyph?svg(glyph):''}${esc(label)}</button>`
const labelPart=p=>`${p.label} · ${p.id}`
const head=name=>`<div class="panel-title"><b>${name}</b><button class="tool" data-act="collapse-right" title="收起属性栏">${svg('PanelRightClose')}</button></div>`
const summary=(r,x)=>x.missing.length?x.missing.map(m=>`${r.model.parts.find(p=>p.id===m.sku)?.label} 缺 ${m.qty}`).join('，'):x.detail
const titleFor=(o,r)=>orderLabel(o,r?.operations?.jobs.find(j=>j.id===o.id))
let spaceTools,preferences={},traceInput=''
let area='production'
let diagram,partId,recipeId,page,mode,lookup,record,selectedMode,updateOccupancy
export function factoryCursor(ms){
  updateOccupancy?.(ms)
  if(page==='board')diagram?.cursor(ms)
  if($('frame-time'))$('frame-time').textContent=clock(ms)
}
export function observeMachine(id){
  if(id&&mode==='sim'&&page==='board')return diagram?.observe(id)
}

function projectTree(r,mode,reset=false){
  const q=$('search').value.trim().toLowerCase()
  if(mode==='model'&&page==='layout'&&diagram?.tree)return diagram.tree($('tree'),q)
  const group=(id,name,items,render,open=true)=>{
    const visible=items.map((x,i)=>[x,i]).filter(([x])=>[x.id,x.label,x.pool,x.sku].join(' ').toLowerCase().includes(q))
    if(!visible.length)return ''
    const expanded=reset?open:($(id)?.open??open)
    return `<details id="${id}" ${q||expanded?'open':''}>
      <summary>${svg('ChevronDown')}${name}<em>${items.length}</em></summary>
      ${visible.map(([x,i])=>render(x,i)).join('')}</details>`
  }
  const row=(act,i,icon,name,extra,on)=>`<button class="row ${on?'active':''}" data-act="${act}" data-arg="${i}">${svg(icon)}
     <span>${esc(name)}</span><small>${esc(extra)}</small></button>`
  const {parts,assets}=r.model
  $('tree').innerHTML=(mode==='model'?'':
    group('orders','订单',r.orders,(o,i)=>row('job',i,'ClipboardList',o.id,o.sku)))+
    group('products','产品与物料',parts,(p,i)=>row('part',i,'Box',p.label,p.id,partId===p.id),mode==='model')+
    group('assets','资源与人员',assets,(a,i)=>row('asset',i,'Cpu',a.id,a.pool),mode==='live')+
    group('places','车间与库位',r.model.places,(p,i)=>row('place',i,'Layers',p.id,p.kind),false)||
    '<div class="empty">无匹配资源</div>'
}

function inspect(r,p,edit){
  const paths=r.model.recipes.filter(x=>x.part===p.id)
  const chosen=new Set(events(r,'job').filter(e=>e[2]===p.id).map(e=>e[4]))
  return `<div class="properties" id="fac-route">
    <div class="prop-heading"><span class="badge">${esc(p.id)}</span><strong>${esc(p.label)}</strong></div>
    <small>${esc(p.bin)} · 转移批量 ${p.lot} ${esc(p.unit)}</small>
    ${edit?ctrl('edit-part','编辑物料与用量',r.model.parts.indexOf(p),'SquarePen')+ctrl('master-data','物料主数据','part','Database')+ctrl('master-data','工艺维护','recipe','Workflow'):''}
    ${edit&&paths.length&&!workspace().production?ctrl('composition','制造组合设计器',JSON.stringify([paths[0].id]),'Component')+ctrl('unit-studio','制造单元设计器',JSON.stringify([paths[0].id]),'Boxes'):''}
    ${edit&&paths.length?ctrl('route-policy','路线与入库条件',r.model.parts.indexOf(p),'GitBranch'):''}
    ${edit&&r.model.executions.length?ctrl('quality-design','管理检验规范','','ClipboardList'):''}
    ${paths.map(path=>`<h4>${esc(path.id)} ${chosen.has(path.id)?' · 场景使用':''}</h4>
      ${path.steps.map((step,i)=>`<button class="op-row" data-recipe="${esc(path.id)}" ${edit?`data-act="factory-op" data-arg="${r.model.recipes.indexOf(path)}-${i}"`:'disabled'}>
        <b>${i+1}. ${esc(step.id)} · ${step.cycle/1000} s/${step.batches?.length?'批':step.kind==='heat'?'炉':'件'}</b>
        <small>${esc(routeText(path,i)+' · '+step.requires.map(x=>x.pool).join(' · '))}</small></button>`).join('')}`).join('')||'<p>外购物料</p>'}
    ${p.bom.length?`<h4>单位用量</h4>${p.bom.map(n=>`<p>${esc(n.part)} × ${n.qty}</p>`).join('')}`:''}</div>`
}

// A customer order may generate several work orders, including makeup.
// Keep their source sequence and recipe, even after the active recipe changes.
function workOrders(r,through,owner){
  const rows=r.events.filter(x=>x.seq<=through&&x.event[0]==='job'&&(!owner||x.event[1]===owner))
  return table(['建单事件','订单','产出物料','数量','工艺版本'],rows.map(({seq,event:[,order,sku,n,version]})=>
    ['#'+seq,order,r.model.parts.find(p=>p.id===sku)?.label??sku,n,version]))
}
const attemptState=(r,lot)=>r.runs.find(t=>t.members.includes(lot.id))?.phase
const lotStatus=(r,lot)=>runLabel[attemptState(r,lot)]||reason[lot.reason]||lot.reason
function resultView(el,r){
  const label=sku=>r.model.parts.find(x=>x.id===sku)?.label||sku
  const serialized=tracksSerials(r)
  const held=serialized&&r.execution?r.execution.units.filter(u=>u.held).length:
    sum(r.trace.filter(t=>t.held).map(t=>serialized?t.serials.length:1))
  const short=r.orders.filter(o=>o.short).length
  const summaryLabel=held?`隔离 ${held} ${serialized?serialUnit(r):'批'}`:short?`已短结 ${short} 单`:r.fulfilled?'已结清':r.orders.length?'未结清':'暂无订单'
  const wait=r.wip.filter(x=>attemptState(r,x)!=='running')
  const time=t=>mode==='live'?new Date(t).toLocaleString():clock(t)
  el.innerHTML=`<div class="fac-kpi" id="fac-kpi">${small(mode==='live'?'生产进度':'终态',summaryLabel)}
    ${small('订单实收 / 需求',r.orders.map(o=>o.good+' / '+o.qty).join(' · ')||'—')}
    ${small(serialized?'成品入库':'交付批次',serialized?r.serial:r.trace.length)}${small('返工 / 报废',r.reworked+' / '+r.scrap)}</div>
    ${r.unit_executions?.length||r.model.unitInstances?.length?`<article><h3>制造单元　${r.unit_executions.length} 次执行　${r.wip.filter(x=>x.unit_visit).length} 批占用　${ctrl('unit-history','单元执行履历','','History')}</h3></article>`:''}
    ${wait.length?`<article><h3>待处理批次</h3>${table(['批次','物料','数量','工序','原因','明细'],
      wait.map(x=>[x.id,label(x.sku),x.qty,x.step,lotStatus(r,x),summary(r,x)]))}</article>`:''}
    <article><h3>订单交付${held?'<small>实收含已隔离成品，请核对可用库存</small>':''}</h3>${table(['订单','产品','需求','实收','交期','关闭时间','状态'],r.orders.map(o=>[
      o.id,label(o.sku),o.qty,o.good,time(o.due),o.closed!==false?time(o.closed):'—',
      titleFor(o,r)+(o.short_reason?' · '+o.short_reason:'')+(o.late_ms?' · 延误 '+clock(o.late_ms):'')]))}</article>
    <article id="fac-workorders"><h3>生产工单 <small>按建单事件列出，含补产</small></h3>${workOrders(r,r.seq)}</article>
    <article><h3>资源等待排行 <small>各批次等待时间累加</small></h3>
    ${table(['能力组','累计等待时长'],r.performance.queues.map(x=>[x.pool,clock(x.wait_ms)]))}</article>`
}
function board(el,r){
  const machines=r.performance.resources.filter(a=>a.kind==='machine')
  el.innerHTML=`${mode==='live'?'':playbackBoard(r)}<div id="factory-progress" class="fac-kpi"></div>
    <div id="fac-latest"></div>
    <div class="floor"></div><div class="machine-grid">${machines.map(a=>`<button class="unit" data-machine="${esc(a.id)}"
      data-act="asset" data-arg="${r.model.assets.findIndex(x=>x.id===a.id)}" title="查看设备与当前派工">
      <small>${esc(a.id)} · ${esc(a.pool)}</small><b>空闲</b><span></span></button>`).join('')}</div>`
  diagram=sceneBoard(el,r.model,preferences,mode==='live',r.sourceRun)
  if(mode!=='live')updateOccupancy=clockFor(r.sourceRun)
}
function inventoryView(el,r){
  el.innerHTML=`<article><h3>物料收发存</h3>${inventory(r)}</article>
    <article><h3>需求展开</h3>${table(['订单','编码','毛需求','库存分配','净需求'],events(r,'demand').map(e=>e.slice(1)))}</article>
    <article><h3>批次库存</h3>${table(['批号','物料','预留归属','库位','在库','状态'],(r.operations?.physical_lots||r.stock).map(b=>[
      b.lot,b.sku,b.owners?allocation(b):b.owner||'公共',b.bin||r.model.parts.find(p=>p.id===b.sku).bin,b.qty,b.expired?'已过期':b.held?'隔离':'正常']))}</article>`
}
function sidebar(r){
  const live=mode==='live'
  const actions=live?`<div class="fac-actions">${ctrl('receive','到料登记')}${ctrl('lot-list','在制批次')}
    ${ctrl('activate-recipe','切换工艺')}${ctrl('recall','批次召回')}${ctrl('clock','检查超时与班次')}
      <a class="station-link" target="_blank" rel="noopener" href="http://127.0.0.1:7313/?project=${encodeURIComponent(workspace().id)}">打开现场岗位终端 ↗</a></div>`:''
  const playback=page==='board'&&!live
  $('inspector').innerHTML=head(live?'生产操作':playback?'交付与派工':'当前派工')+actions+
    (playback&&focusLabel(r.model)?'<div class="op-focus">'+esc(focusLabel(r.model))+'</div>':'')+
    (playback?conclusion(r,mode,lotStatus)+'<div class="sim-now">当前时刻 · 派工</div>':'')+'<div id="fac-active"></div>'
}
function currentPart(r){
  return r.model.parts.find(p=>p.id===partId)||r.model.parts.find(p=>p.id===r.orders[0]?.sku)
    ||r.model.parts.find(p=>p.kind==='finish')||r.model.parts[0]
}
function drawPage(v){
  const r=record, el=$('fac-view')
  updateOccupancy=null
  diagram?.dispose()
  diagram=null
  for(const b of document.querySelectorAll('[data-act=fac-page]'))b.classList.toggle('selected',b.dataset.arg===(page==='assembly'?'trace':page))
  if(page==='bom'){
    const select=p=>{
      partId=p.id
      recipeId=null
      diagram?.select(p)
      $('inspector').innerHTML=head('物料与工艺')+inspect(r,p,mode==='model')
      projectTree(r,mode)
    }
    const focus=selection(r.model)
    const p=focus&&!partId?r.model.parts.find(p=>p.id===focus.recipe.part):currentPart(r)
    select(p)
    diagram=bom(el,r,p,select)
  }else if(page==='assembly'){
    $('inspector').innerHTML=head(mode==='live'?'当前装配记录':'整次记录 · 装配追溯')+'<div id="space-inspect"></div>'
    diagram=assembly(el,$('space-inspect'),r,traceInput)
  }else if(page==='layout'){
    $('inspector').innerHTML=head('布局属性')+'<div id="space-inspect"></div>'
    diagram=layoutEditor(el,$('space-inspect'),v.run,spaceTools,preferences.layout??={})
  }else if(page==='semantics'){
    if(mode==='live')sidebar(r)
    else $('inspector').innerHTML=head('执行验证')+semanticInspector(r)
    semanticView(el,r,mode,v.batch?.tokens||[],(id,recipe)=>{
      partId=id
      recipeId=recipe
      projectTree(r,mode)
    })
  }else{
    sidebar(r)
    if(page==='board')board(el,r)
    if(page==='outcome')resultView(el,r)
    if(page==='trace')trace(el,r)
    if(page==='inventory')inventoryView(el,r)
    if(page==='operations')operationsView(el,r,mode==='live',{ctrl,table},area)
    if(page==='execution'){
      if(mode==='model')$('inspector').innerHTML=head('场景与核验')+'<div id="ex-summary"></div>'
      executionView(el,r,mode,{table})
    }
  }
  if(page==='layout'||$('tree').querySelector('.plan-tree'))projectTree(r,mode)
  const summary=['sim','history'].includes(mode)&&!['board','semantics'].includes(page)
  $('factory').dataset.period=summary?'final':mode==='live'?'live':'cursor'
  if(summary)el.insertAdjacentHTML('afterbegin',`<div class="period-note">
    <strong>整次汇总 · 期末 ${clock(r.time_ms)} · #${r.seq}</strong>
    <span>回放停留在 <b id="frame-time">${clock(+$('scrub').value)}</b> · <b id="frame-seq"></b></span>
    ${ctrl('fac-page','返回动态回放','board')}</div>`)
  el.scrollTop=0
  factoryFrame(v,v.batch)
}
export function factoryTree(){projectTree(record,mode)}
export function renderFactory(v,tools){
  spaceTools=tools
  const {run}=v
  mode=v.mode
  const changed=selectedMode!==mode||(['sim','history'].includes(mode)&&record?.sourceRun!==run)
  const live=mode==='live'
  const same=!changed&&record?.seq===run.status.seq&&record?.revision===run.revision&&live
  const initial=new URLSearchParams(location.search).get('view')
  if(!selectedMode&&mode==='model'&&['execution','semantics','layout'].includes(initial))
    page=initial
  else if(changed||!page)page=mode==='model'?'bom':initial==='trace'?'trace':'board'
  if(changed)preferences={}
  selectedMode=mode
  record={...run.status,viewMode:mode,model:run.model,events:run.events,revision:run.revision,sourceRun:run}
  lookup=new Map([...events(record,'attached'),...events(record,'dispatched'),...events(record,'inspection-assigned')].map(e=>[e[2],e]))
  const semantics=['semantics','语义验证']
  const pages=mode==='model'?[['bom','物料与工艺'],['layout','制造空间'],semantics,['outcome','仿真预览'],['inventory','物料收发'],['trace','质量追溯']]:
    [['board',live?'生产现场':'动态回放'],semantics,['outcome',live?'订单进度':'整次结果'],['inventory',live?'物料收发':'期末库存'],['trace','质量追溯'],['bom','产品结构']]
  if(record.operations)pages.splice(1,0,['operations','制造运营'])
  else if(page==='operations')page=pages[0][0]
  if(record.execution)pages.splice(1,0,['execution','执行与质量'])
  else if(page==='execution')page=pages[0][0]
  $('title').innerHTML=`${svg('Boxes')}<b>${esc(run.model.name)}</b><small>v${run.model.version}</small>`
  $('summary').textContent=`${run.model.parts.length} 种物料　${run.model.assets.length} 项资源　${record.seq} 条事件`
  $('live-footer').textContent=`生产 R${run.revision} · ${record.runs.length} 个活动派工，${record.wip.length} 批在制` + (record.offline.length?` · 停用 ${record.offline.length} 项`:'')
  if(!same){
    $('factory').innerHTML=`<div class="fac-tabs">${pages.map(([key,label])=>`<button data-act="fac-page" data-arg="${key}">${label}</button>`).join('')}
      <div class="spacer"></div><small class="fac-key">${run.model.parts.filter(p=>p.kind!=='buy')
        .map((p,i)=>`<span><i style="background:${orderColor(i)}"></i>${esc(p.label)}</span>`).join('')}</small></div><div id="fac-view"></div>`
    drawPage(v)
    projectTree(record,mode,changed)
  }
}

// Only display the server's projection. Work is keyed by dispatch token,
// including resumed operations and merged furnace loads.
export function factoryFrame(v,batch){
  const r=record, live=mode==='live'
  const final=live||(!batch&&mode==='model')
  const index=final?r:batch
  const tokens=final?r.runs.map(x=>x.token):batch?.tokens??[]
  if(page==='semantics')highlightEvidence(tokens)
  if(page==='execution'){
    for(const row of document.querySelectorAll('[data-ex-token]'))row.classList.toggle('current',tokens.includes(+row.dataset.exToken))
  }
  const states=new Map(final?r.runs.map(t=>[t.token,t.phase]):batch?.attempts)
  const equipment=new Map(final?r.runs.map(t=>[t.token,t.equipment_state]):batch?.equipment)
  const active=tokens.map(t=>lookup.get(t)).filter(Boolean)
  const released=new Set(index?.scene?.lots.filter(l=>l.released).map(l=>l.token))
  const offline=final?r.offline.map(x=>x[0]):batch?.offline??[]
  const wip=final?r.wip.length:batch?.wip_count??0
  const serial=index?.serial??0, orders=index?.orders??[]
  const serialized=tracksSerials(r)
  const delivered=serialized?serial:orders.filter(o=>o.closed!==false&&!o.short).length
  v.jobs=orders
  if($('factory-progress')){
    if(page==='board'){
      const previous=r.sourceRun.scene_models?.find(w=>w.revision===index?.release)?.model
      diagram?.update(index?.scene,previous??r.model,index?.time_ms,r.sourceRun.observation)
    }
    const last=r.events[(index?.seq??0)-1]
    $('fac-latest').textContent=last?
      `最近事件 #${last.seq}　${live?new Date(last.time_ms).toLocaleTimeString():clock(last.time_ms)}　${text[last.event[0]]||last.event[0]} · ${last.event.slice(1,5).join(' · ')}`:
      live?'等待生产指令':'尚无事件'
    $('factory-progress').innerHTML=small(serialized?'成品入库':'完成作业',delivered)+small('在制批次',wip)+
      small('加工中',active.filter(d=>states.get(d[2])==='running').length)+small('返工 / 报废',`${index?.reworked??0} / ${index?.scrap??0}`)
    for(const el of document.querySelectorAll('.unit')){
      const id=el.dataset.machine,d=active.find(d=>d[4]===id&&!released.has(d[2])),down=offline.includes(id)
      const haul=index?.scene?.lots.find(l=>l.state==='transit'&&l.move.vehicle===id)
      el.dataset.token=d?d[2]:''
      el.classList.toggle('working',!!d&&states.get(d[2])==='running'||!!haul)
      el.classList.toggle('down',down)
      const stage=d&&states.get(d[2])
      const paused=stage==='paused'&&equipment.get(d[2])
      el.querySelector('b').textContent=stage==='unknown'?'待核实':down?'停机':haul?'在途':paused?machineLabel(paused):d?d[3]+(stage&&stage!=='running'?' · '+runLabel[stage]:''):'空闲'
      el.querySelector('span').textContent=haul?haul.id+' → '+haul.move.to:d?`${d[1]} × ${d[6]} · ${d[7]}`:''
    }
    if(!live)factoryCursor(+$('scrub').value)
  }
  if($('fac-active')){
    $('fac-active').innerHTML=active.map(d=>`<button class="op-row" data-act="dispatch-info" data-arg="${d[2]}">
      <b>${esc(d[3])} · ${esc(d[4])}${released.has(d[2])?' 已释放':''}</b><small>${esc(d[1])} × ${d[6]} · ${esc(d[7])}　${r.execution?states.get(d[2])==='paused'?machineLabel(equipment.get(d[2])):runLabel[states.get(d[2])]||'':live?'报工':''}</small></button>`).join('')||
      `<div class="empty">${wip?'当前无派工，请查看待处理批次':'当前没有派工'}</div>`
  }
  if($('frame-seq'))$('frame-seq').textContent='#'+(index?.seq??0)
  if(!live)$('frame-info').textContent=`${final?'整次预览':'回放 #'+(index?.seq??0)} · ${serialized?'入库':'完成作业'} ${delivered} · 在制 ${wip}`
  for(const el of document.querySelectorAll('#orders [data-act=job]')){
    const o=orders.find(o=>o.id===r.orders[+el.dataset.arg]?.id)
    el.querySelector('small').textContent=o?`${o.good} / ${o.qty}${o.short?' · 短结':''}`:'尚未下达'
  }
  if(v.tab==='orders'){
    $('table').innerHTML=table(['订单','产品','数量',live||mode==='model'?'实收':'回放时点实收','状态'],orders.map(o=>[o.id,o.sku,o.qty,o.good,titleFor(o,final?r:null)]))
    $('table').querySelectorAll('tbody tr').forEach((row,i)=>{
      row.dataset.act='job'
      row.dataset.arg=r.orders.findIndex(o=>o.id===orders[i].id)
    })
  }
}
export function factoryTables(v){
  if(v.tab==='events')$('table').innerHTML=table(['序号','时刻','事件','明细','请求'],record.events.map(x=>[
    x.seq,mode==='live'?new Date(x.time_ms).toLocaleTimeString():clock(x.time_ms),text[x.event[0]]||x.event[0],
    x.event.slice(1).join(' · '),x.request_id]))
}
const opts=(items,active)=>items.map(row=>{
  const [id,label]=Array.isArray(row)?row:[row,row]
  return `<option value="${esc(id)}" ${id===active?'selected':''}>${esc(label)}</option>`
}).join('')
const number=(name,label,val,min=0,max=1000000)=>`<label>${esc(label)}<input required type="number" name="${name}" min="${min}" max="${max}" value="${val}"></label>`
const choose=(name,label,items,value)=>`<label>${esc(label)}<select ${items.includes('')?'':'required'} name="${name}">${opts(items,value)}</select></label>`
// The draft's own schema supplies field ranges and enum choices. Quantities
// entered while reporting production are bounded by the actual dispatch.
const field=(type,key)=>entity(record.sourceRun,type).fields.find(f=>f.key===key)
function numericField(type,key,value,label,name=key){
  const f=field(type,key)
  return number(name,label??f.label,value,f.min,f.max)
}

function behavior(model,modal,apply){
  const recipes=model.recipes,paths=hierarchy(model),locationOptions=paths.spaces(model.places)
  const uses=events(record,'job').map(e=>e[4])
  const matching=recipes.findIndex(x=>x.part===partId&&(recipeId?x.id===recipeId:uses.includes(x.id)))
  let current=matching>=0?matching:Math.max(0,recipes.findIndex(x=>x.part===partId))
  const draw=()=>{
    const path=recipes[current]
    const collect=data=>path.steps.forEach((s,i)=>{
      collectRules(s,i,data)
      if(data['back'+i]!==undefined)Object.assign(s,{rework:data['back'+i],limit:+data['limit'+i]})
    })
    modal('行为建模 · 工艺版本',`<label>制造工艺<select id="recipe-choice">${recipes.map((r,i)=>
      `<option value="${i}" ${current===i?'selected':''}>${esc(paths.recipe(r.id))}${uses.includes(r.id)?' · 场景使用':''}</option>`).join('')}</select></label>
      <p>展开各工序可修改节拍、最长等待时间和专机继承。条件按顺序匹配。并行分批在指定工序汇合。${path.steps.some(x=>x.kind==='first')?'首件放行后其余批次跳过首件检验。':''}${path.steps.some(x=>x.kind==='heat')?'热处理按整炉计时。':''}检验不合格可按设定回退，报废触发同版补产。</p>
      <div class="behavior-recipe">${path.steps.map((op,i)=>{
        const qa=['inspect','test'].includes(op.kind)
        const previous=path.steps.slice(0,i).filter(x=>x.kind!=='first').map(x=>x.id)
        const dispatches=[...lookup.values()].filter(d=>d[10]===path.id&&d[3]===op.id)
        const count=dispatches.length
        const lots=new Set(dispatches.map(d=>d[1]))
        const hits=events(record,'routed').filter(e=>lots.has(e[1])&&e[2]===op.id).map(e=>e[3])
        const next=path.steps[i+1]
        const fallback=op.branches?.length&&[...lookup.values()].some(d=>
          lots.has(d[1])&&d[10]===path.id&&d[3]===next?.id)
        if(fallback)hits.push(next.id)
        const destination=routeText(path,i)+(hits.length?' · 已命中 '+[...new Set(hits)].join('、'):'')
        return `<div class="recipe-op"><div><b>${i+1}　${esc(op.id)} · ${kind[op.kind]}</b>
          <small>${esc(destination)} · 场景派工 ${count} 次</small></div>
          ${qa?choose('back'+i,'返工目标',[...field('op','rework').constants,...previous],op.rework)+numericField('op','limit',op.limit,'返工上限','limit'+i):
            `<small>${esc(op.requires.map(x=>x.pool).join(' · '))}</small>`}${ruleFields(path,i,locationOptions)}</div>`
      }).join('')}</div>
      <p>返工目标选择「-」时上限须为 0。修改资源、启动确认、分支和检验计划，请在物料与工艺中点选工序。</p>`,'校验并应用',data=>{
      collect(data)
      apply(model)
    },true)
    $('recipe-choice').onchange=e=>{
      collect(Object.fromEntries(new FormData($('modal-form'))))
      current=+e.target.value
      draw()
    }
    for(const row of document.querySelectorAll('.recipe-op')){
      const target=row.querySelector('select[name^="back"]'),limit=row.querySelector('input[name^="limit"]')
      if(target)target.onchange=()=>{limit.value=target.value==='-'?0:(+limit.value||1)}
    }
  }
  draw()
}

function factoryEditor(name,arg,model,modal,apply){
  const {parts,recipes,pools}=model
  if(name==='behavior')return behavior(model,modal,apply)
  if(name==='route-policy')return releaseRule(model,parts[+arg],modal,apply)
  if(name==='quality-design')return qualityDesign(model,modal,apply)
  if(name==='resource-design')return resourceDesign(model,+arg,modal,apply)
  if(name==='factory-op'){
    const [recipe,i]=arg.split('-').map(Number)
    const op=recipes[recipe].steps[i]
    partId=recipes[recipe].part
    recipeId=recipes[recipe].id
    selectOperation(recipes[recipe],op)
    const config=operationFields(model,recipes[recipe],i)
    const dimensional=op.bindings?.[0],binding=dimensional||op.activities?.[0]
    const control=op.controls?.[0],execution=model.executions?.[0]
    const types=model.ontologies?.[0]?.concepts.filter(c=>c.kind==='operation').map(c=>c.id)||[]
    const roles={machine:'设备',skill:'人员资质',fixture:'夹具',tool:'刀具'}
    modal(op.id+' · '+recipes[recipe].id,`
      <fieldset class="sem-fields plan-fields plan-capacity"><legend>工序节拍与资源</legend>
      ${numericField('op','setup',op.setup,'准备时间（毫秒）')}
      ${numericField('op','cycle',op.cycle,op.batches?.length?'整批节拍（毫秒）':op.kind==='heat'?'整炉节拍（毫秒）':'单件节拍（毫秒）')}
      ${numericField('op','capacity',op.capacity)}
      ${Object.entries(roles).map(([role,label])=>{
        const options=pools.filter(x=>x.kind===role).map(x=>x.id)
        const current=op.requires.find(n=>options.includes(n.pool))?.pool
        return choose(role,label,['',...options],current||'')
      }).join('')}
      </fieldset>${config.fields}
      ${binding?`<fieldset class="sem-fields plan-fields"><legend>工序语义绑定</legend>
        ${choose('type','工艺类型',types,binding.type)}
        <label>材料<input required name="material" maxlength="100" value="${esc(binding.material)}"></label>
        ${dimensional?`${numericField('bind','diameter',binding.diameter)}
        ${numericField('bind','tolerance',binding.tolerance)}
        ${choose('unit','长度单位',field('bind','unit').constants,binding.unit)}`:''}
      </fieldset>`:''}
      ${control?`<fieldset class="sem-fields"><legend>执行约束</legend>
        ${choose('strategy','执行策略',execution.strategies.map(x=>x.id),control.strategy)}

        ${choose('policy','异常策略',execution.policies.map(x=>x.id),control.policy)}
      </fieldset>`:''}`, '校验并应用',d=>{
        // Each submission starts from the same draft, including after errors.
        const draft=structuredClone(model),path=draft.recipes[recipe]
        const op=path.steps[i],dimensional=op.bindings?.[0],binding=dimensional||op.activities?.[0]
        const control=op.controls?.[0]
        if(binding)Object.assign(binding,{type:d.type,material:d.material})
        if(dimensional)Object.assign(binding,{diameter:+d.diameter,tolerance:+d.tolerance,unit:d.unit})
        if(control)Object.assign(control,{strategy:d.strategy,standard:d.standard||'-',policy:d.policy})
        // The source order is part of the compiled model and its digest.
        // Retain it when editing a duration or another unrelated field.
        Object.assign(op,{setup:+d.setup,cycle:+d.cycle,capacity:+d.capacity})
        if(config.save(d,draft,path,roles))apply(draft)
      },true)
  }
  if(name==='edit-part'){
    const p=parts[+arg]
    modal('物料 · '+p.id,`<label>名称<input name="label" required maxlength="100" value="${esc(p.label)}"></label>
      ${numericField('part','lot',p.lot)}${choose('bin','库位',hierarchy(model).spaces(model.places.filter(x=>x.kind==='bin')),p.bin)}
      ${p.bom.map((n,i)=>numericField('need','qty',n.qty,'单位用量 · '+n.part,'need'+i)).join('')}`,'校验并应用',d=>{
      Object.assign(p,{label:d.label,lot:+d.lot,bin:d.bin})
      p.bom.forEach((n,i)=>n.qty=+d['need'+i])
      apply(model)
    })
  }
}
function liveAction(name,arg,r,modal,command){
  if(r.operations?.fulfillment&&['receive','primary'].includes(name))
    return operationsAction(name==='receive'?'receive-material':'schedule-job',r,{modal,command,choose,number})
  const {parts,recipes,assets}=r.model
  if(r.operations&&((name==='release'&&r.operations.jobs.some(j=>j.phase==='scheduled'))||name==='ops-task'))
    return operationsAction(name==='release'?'release-job':arg,r,{modal,command,choose,number})
  const info='<p>提交后写入当前项目的生产日志。</p>'
  const confirm=(title,cmd)=>modal(title,info,'确认提交',()=>command(cmd))
  if(name==='release'){
    const ids=parts.filter(p=>p.kind!=='buy').map(p=>p.id)
    return modal('下达生产订单',`<label>订单编号<input name="order" required maxlength="100"></label>
      ${choose('sku','产品',ids,parts.find(p=>p.kind==='finish')?.id)}${number('qty','数量',1,1)}
      ${number('priority','优先级（越高越优先）',10,0,100)}${number('hours','距交期小时数',48,1,87600)}${info}`,
      '确认下达',d=>command(['order',d.order.trim(),d.sku,+d.qty,+d.priority,Date.now()+d.hours*3600000]))
  }
  if(name==='receive')return modal('登记合格到料',`<label>批号<input name="lot" required maxlength="100"></label>
    ${choose('sku','外购物料',parts.filter(p=>p.kind==='buy').map(p=>p.id))}${number('qty','数量',1,1)}
    <label>有效期截止（可选）<input type="datetime-local" name="expires"></label>${info}`,
    '确认到料',d=>command(['receive',d.lot.trim(),d.sku,+d.qty,...(d.expires?[new Date(d.expires).getTime()]:[])]))
  if(name==='clock')return modal('核对时限与班次',info+'<p>按内核时钟检查全部在制任务。到期派工可能转为待核实，并触发换班或新派工。请核对后再提交。</p>','确认核对',()=>command(['tick']))
  if(name==='recall'){
    const lots=[...new Set(r.stock.filter(b=>!b.held).map(b=>b.lot))]
    if(!lots.length)return modal('批次召回','没有可召回的物料批次。')
    return modal('召回并隔离',choose('lot','来源批号',lots)+'<p>将隔离该批次及其受影响的在制品和已入库成品。此操作无法直接撤销。</p>','确认隔离',d=>command(['recall',d.lot]))
  }
  if(name==='activate-recipe')return modal('切换工艺版本',choose('recipe','工艺版本',hierarchy(r.model).routes())+
    '<p>仅影响后续订单。已有订单继续使用已绑定的工艺。</p>','确认切换',d=>command(['activate',d.recipe]))
  if(name==='lot-list')return modal('在制批次',r.wip.map(w=>`<div class="release-row">
      <div><b>${esc(w.id)}　${esc(w.sku)} × ${w.qty}</b><small>${esc(w.step)} · ${esc(lotStatus(r,w))}　${esc(summary(r,w))}</small></div>
      ${w.rejection?ctrl('ops-task','确认首件整改','correct-first'):w.phase==='held'?ctrl('correct','整改后复检',w.id):''}
      ${!w.kit_standard&&w.phase==='waiting'&&w.issued==='staged'?ctrl('return','退料',w.id):''}
      ${!w.kit_standard&&w.phase==='waiting'&&w.issued==='no'&&!w.missing.length&&!r.recalls.includes(w.id)&&!r.operations?.jobs.some(j=>j.id===w.order&&j.phase==='held')?ctrl('issue','备料',w.id):''}
      ${w.phase==='waiting'&&w.issued==='no'&&!w.remaining&&w.qty>1?ctrl('split','拆批',w.id):''}</div>`).join('')||'暂无在制批次',null,null,true)
  if(['issue','return','correct','split'].includes(name)){
    const lot=r.wip.find(w=>w.id===arg)
    if(!lot)return modal('批次已变更','请重新打开在制批次并核对。')
    if(name==='split')return modal('拆批 · '+lot.id,number('qty','拆出数量',1,1,lot.qty-1),'确认拆批',d=>command(['split',lot.id,+d.qty]))
    return confirm(({issue:'领料',return:'退料',correct:'整改复检'})[name]+' · '+lot.id,[name,lot.id])
  }
  if(name==='report-qa')return confirm('首件不合格，冻结后续批次',['reject-first',+arg,'首件不合格'])
  if(name==='outage'){
    const [kind,index]=arg.split('-'),id=assets[+index].id
    return confirm(({fault:'报告故障',restore:'恢复资源',maintenance:'开始保养',absent:'登记缺勤'})[kind]+' · '+id,[kind,id])
  }
}

export function factoryAction(v,name,arg,{modal,command,apply,api,fail,seek,saveScenario}){
  const r=record,live=mode==='live',edit=mode==='model'
  if(name==='assembly'){
    traceInput=$('fac-query')?.value??''
    history.pushState(history.state,'',location.href)
    page='assembly'
    return drawPage(v)
  }
  if(name==='arrival'&&live){
    const l=r.scene.lots.find(l=>l.state==='transit'&&l.move.token===+arg)
    if(!l)return fail('该次搬运已结束，请刷新核对')
    return modal('确认到站',`<p>${esc(l.id)} · ${esc(l.move.from)} → ${esc(l.move.to)}${l.move.vehicle?' · 搬运设备 '+esc(l.move.vehicle):''} · #${l.move.token}</p>`,'确认实物到达',
      ()=>command(['confirm-arrival',l.id,l.move.token,...(l.move.vehicle?[l.move.vehicle,l.move.to]:[])]))
  }
  if(name==='sim-outcome'&&!live){
    page='outcome'
    return drawPage(v)
  }
  if(name==='mom-area'){
    area=arg
    page='operations'
    return drawPage(v)
  }
  if(name==='locate-layout'&&edit){
    preferences.layout={target:arg}
    page='layout'
    return drawPage(v)
  }
  if(name==='part'||name==='fac-page'){
    // The spatial editor and all its draft gestures only exist in Studio.
    if(name==='fac-page'&&arg==='layout'&&!edit)return
    if(name==='part') partId=r.model.parts[+arg].id
    page=name==='part'?'bom':arg
    const url=new URL(location.href)
    if(page==='trace')url.searchParams.set('view','trace')
    else if(url.searchParams.get('view')==='trace')url.searchParams.delete('view')
    if(url.href!==location.href)history.pushState({...history.state,trace:undefined},'',url)
    return drawPage(v)
  }
  if(name==='factory-ir')return inspectIR(r,+arg,modal)
  if(name==='unit-info'){
    page='execution'
    selectUnit(arg)
    return drawPage(v)
  }
  if(live&&r.execution&&(name==='execution-action'||name==='dispatch-info'||name==='recall'))
    return executionAction(name==='dispatch-info'?'attempt:'+arg:name==='recall'?'isolate':arg,r,{modal,command,choose,number})
  if(name==='factory-ontology')return inspectOntology(r,+arg,modal)
  if(name==='factory-compare'&&edit)return compareFactory(r,modal,api)
  if(name==='evidence-seek'&&!live)return seek(+arg)
  if(name==='view-evidence')return $('sem-evidence').scrollIntoView({block:'start'})
  if(name==='job'){
    const o=r.orders[+arg],at=v.jobs.find(x=>x.id===o.id)
    return modal('订单 · '+o.id+(!live&&!edit?' · 回放 #'+(v.batch?.seq??0):''),`<p>${esc(o.sku)} × ${o.qty}</p><b>${at?titleFor(at,live||edit?r:null)+' · 已入库 '+at.good:'尚未下达'}</b>`+
      (at?'<h3>已生成的生产工单</h3>'+workOrders(r,live||edit?r.seq:v.batch?.seq??0,o.id):''),null,null,true)
  }
  if(edit&&page==='layout'&&(name==='place'||name==='asset')){
    const obj=(name==='place'?r.model.places:r.model.assets)[+arg]
    if(obj&&diagram?.locate(name,obj.id))return
  }
  if(name==='place'){
    const x=r.model.places[+arg]
    return modal(x.id,`<p>位置类型　${esc(x.kind)}<br>上级　${esc(x.parent)}</p>`+
      table(['资源','能力'],r.model.assets.filter(a=>a.place===x.id).map(a=>[a.id,a.pool])))
  }
  if(name==='asset'||name==='scene-asset'){
    const current=r.sourceRun.scene_models?.find(w=>w.revision===v.batch?.release)?.model??r.model
    const id=name==='asset'?r.model.assets[+arg]?.id:arg
    const a=current.assets.find(a=>a.id===id)
    if(!a)return fail('此资源不在当前回放版本中')
    arg=current.assets.indexOf(a)
    const type=current.pools.find(p=>p.id===a.pool).kind
    const dynamic=mode==='sim'||mode==='history'
    const down=dynamic?v.batch?.offline.includes(a.id):r.offline.some(x=>x[0]===a.id)
    const tokens=dynamic?v.batch?.tokens??[]:r.runs.map(x=>x.token)
    const assigned=dynamic?v.batch?.allocations:r.runs.map(t=>t.assets)
    const job=lookup.get(tokens.find((t,i)=>assigned?.[i]?.includes(a.id)))
    const haul=(dynamic?v.batch:r)?.scene?.lots.find(l=>l.state==='transit'&&l.move.vehicle===a.id)
    const state=down?'离线':haul?'搬运 '+haul.id+' → '+haul.move.to:job?`派工 #${job[2]} · ${job[1]} × ${job[6]} · ${job[3]}`:'未占用'
    const act=(k,t)=>ctrl('outage',t,k+'-'+arg)
    const cap=r.operations?.capabilities.find(c=>c.resource===a.id)
    const managed=cap?.repair_plan&&!cap.can_restore
    const ticket=r.operations?.repairs.find(t=>t.machine===a.id&&t.phase!=='closed')
    return modal('资源 · '+a.id,`<p>${esc(a.pool)} · ${esc(a.place)} · ${esc(a.shift)}</p>`+
      (edit?ctrl('resource-design','配置班次、能力与同类资源',arg,'SlidersHorizontal'):`<p>${esc(state)}${live&&cap?.equipment_state?' · '+machineLabel(cap.equipment_state):''}</p>`)+
      (live?(managed&&down?`<p>${esc(ticket?.id||cap.repair_plan)} · ${ticket?'独立验收通过后复机':'请按维修计划报修'}</p>`:down?act('restore','恢复资源'):type==='machine'?act('fault','报告故障')+act('maintenance','开始保养'):type==='skill'?act('absent','登记缺勤'):''):''))
  }
  if(live&&['clear-wait','choose-step'].includes(name)){
    const [i,j]=arg.split('-').map(Number),lot=r.wip[i]
    if(!lot)return fail('批次已变化，请重新核对')
    const evidence='<label>处理理由<input name="basis" required maxlength="100"></label><label>证据编号<input name="ref" required maxlength="100"></label>'
    if(name==='choose-step')return modal('选做决策 · '+lot.step,
      `<p>${esc(lot.id)} · ${esc(lot.choice)}</p><label>本次决定<select name="decision"><option value="run">执行本工序</option><option value="skip">有依据跳过</option>${lot.rework_left?'<option value="return">按规定退回返工</option>':''}</select></label>`+evidence,'确认决定',
      d=>command(['step-choice',lot.id,lot.step,lot.choice,d.decision,d.basis.trim(),d.ref.trim()]))
    const edge=lot.constraints[j]
    if(!edge||edge.status!=='expired')return fail('该等待条件已变化，请重新核对')
    const actor=r.ir.find(o=>o.recipe===lot.recipe&&o.op===lot.step)?.control?.planner
    return modal('超期复核 · '+lot.id,`<p>${esc(edge.source)} → ${esc(edge.target)}，仅解除本次超期限制。原机及检验要求继续生效。</p>
      <label>复核人<input name="reviewer" required maxlength="100" value="${esc(actor||'')}" ${actor?'readonly':''}></label>`+evidence,
      '确认复核放行',d=>command(['clear-wait',lot.id,edge.source,edge.target,edge.proof,d.reviewer.trim(),d.basis.trim(),d.ref.trim()]))
  }
  if(live&&['release-resource','record-unit'].includes(name)){
    const pending=r.pending_releases?.find(x=>x.token===+arg)
    if(name==='release-resource'&&pending)return modal('确认释放 · '+pending.machine,
      '<p>工件已离站，请确认设备已可供下一批使用。</p><label>证据编号<input name="proof" required maxlength="100"></label>',
      '确认释放',x=>command(['release-resource',pending.token,pending.machine,x.proof.trim()]))
    const run=r.runs.find(x=>x.token===+arg)
    if(!run)return fail('该派工已结束，请刷新核对')
    const proof='<label>证据编号<input name="proof" required maxlength="100"></label>'
    if(name==='release-resource'){
      if(!run.awaiting_release)return fail('该设备无需释放确认')
      return modal('确认释放 · '+run.machine,`<p>核对设备的实际释放信号。释放后可重新派工，本次访问仍需单独报工。</p>`+proof,'确认释放',
        x=>command(['release-resource',run.token,run.machine,x.proof.trim()]))
    }
    const visits=run.visits.filter(x=>x.done<x.required)
    if(!visits.length)return fail('该工序没有待确认的单件')
    return modal('单件加工 · #'+arg,choose('lot','在制批号',visits.map(x=>x.lot))+
      visits.map(x=>`<p>${esc(x.lot)}　已完成 ${x.done} / ${x.required}　加工中 ${esc(x.active_units.join('、')||'无')}</p>`).join('')+
      '<label>单件编号<input name="unit" required maxlength="100"></label>'+
      '<label>事件<select name="stage"><option value="begin">开工</option><option value="next">进入下一阶段</option><option value="end">完工</option></select></label>'+
      proof,'登记单件事件',x=>command(['record-unit',run.token,x.lot,x.unit.trim(),x.stage,x.proof.trim()]))
  }
  if(name==='dispatch-info'){
    const d=lookup.get(+arg)
    if(!d)return fail('该派工已更新，请刷新核对')
    const detail=`<p>批次 ${esc(d[1])} · ${esc(d[3])} × ${d[6]}<br>设备 ${esc(d[4])} · 操作员 ${esc(d[7])} · ${esc(d[10])}</p>`
    if(!live)return modal('派工 #'+arg,detail)
    const op=r.model.recipes.find(x=>x.id===d[10]).steps.find(x=>x.id===d[3])
    const lot=r.wip.find(x=>x.id===d[1])
    const run=r.runs.find(x=>x.token===+arg)
    if(!lot||!run)return fail('该派工已结束，请重新核对当前派工')
    const visits=run.visits||[], pending=visits.some(x=>x.done<x.required)
    if((run.awaiting_release&&!run.independent)||pending){
      const members=visits.map(x=>`<p>${esc(x.lot)} · 第 ${x.ordinal} 次访问${x.required?' · 已确认 '+x.done+' / '+x.required+' 件':''}</p>`).join('')
      return modal('工序访问 #'+arg,detail+members+
        (pending?ctrl('record-unit','登记单件事件',arg):'')+
        (run.awaiting_release?ctrl('release-resource','确认设备释放',arg):'')+
        '<p>完成所需确认后可提交报工。</p>')
    }
    const specs=r.model.operations?.[0]?.specifications.filter(x=>x.recipe===d[10]&&x.step===d[3])
    if(specs?.length)return inspectBatch(r,d,lot,detail,specs,{modal,number,choose,command})
    const qa=!lot.trial&&['test','inspect'].includes(op.kind)
    const rework=qa&&op.limit?(lot.rework_left>0?
      number('rw',`返工数量（回到${op.rework}，剩余 ${lot.rework_left} 次）`,0,0,d[6]):'<p>该批次已达到返工上限。</p>'):''
    const full=op.kind==='heat'||op.batches?.length||op.visits?.[0]?.granularity==='unit'||['signal','independent'].includes(op.occupancies?.[0]?.release)
    return modal('报工 #'+arg,detail+number('good','合格数量',d[6],full&&!qa?d[6]:0,d[6])+
      rework+(qa?number('scrap','报废数量',0,0,d[6]):'')+
      (op.kind==='first'&&lot.trial?ctrl('report-qa','首件不合格',arg):'')+
      (full?'<p>处置数量合计须等于派工数量。</p>':'<p>合计不得超过派工数量，未报部分将以新令牌继续派工。</p>'),'提交报工',x=>{
        const n=+x.good+(+x.rw||0)+(+x.scrap||0)
        if(full&&n!==d[6])return fail('请一次提交全部 '+d[6]+' 件的处置结果')
        if(!n||n>d[6])return fail('报工合计需在 1 至 '+d[6]+' 之间')
        command(['report',+arg,+x.good,+x.rw||0,+x.scrap||0])
      })
  }
  if(live)return liveAction(name,arg,r,modal,command)
  if(!edit)return
  if(name==='validation')return experiment(v.run,modal,api,apply,saveScenario,inventory(r),tracksSerials(r)?serialUnit(r):null)
  if(name==='study'){
    if(!r.fulfilled)return modal('增配对比','请先选择结清且无成品隔离的基准场景。缺料可在「仿真预览」查看待处理批次，再通过「编辑场景」补料。')
    const paths=hierarchy(r.model)
    const form=modal('增配对比',`<p>按等待排行试算前五个能力组，或指定一个资源。每次仅增加一个同类资源，沿用正常班次。试算不会改动草稿。</p>
      <div class="eng-heading"><label>试算对象<select name="extra"><option value="">等待时间前五组</option>
      ${r.model.assets.map((a,i)=>`<option value="${i}">${esc(paths.asset(a.id)+' · '+a.pool)}</option>`).join('')}</select></label>
      <button class="btn" type="button" data-study>重新计算</button><span id="study-config"></span></div>
      <div id="factory-check" aria-live="polite"></div>`,null,null,true)
    const el=$('factory-check'),select=form.elements.extra,run=form.querySelector('[data-study]')
    const calc=async()=>{
      run.disabled=select.disabled=true
      const key=select.value
      const asset=key===''?false:r.model.assets[key].id
      el.textContent='正在增配并复跑…'
      const data=await api('/api/factory-study',{source:v.run.source,scenario:v.run.scenario,asset})
      if(!el.isConnected)return
      run.disabled=select.disabled=false
      if(!data.ok){el.textContent=data.error;return}
      el.innerHTML=`
        ${table(['能力组','复制资源','基准完成','增配后完成','交付改善'],data.trials.map(t=>[
          t.pool,t.copy_of,clock(data.baseline_ms),t.finish_ms===false?'未结清':clock(t.finish_ms),
          t.gain_ms===false?'—':t.gain_ms===0?'无变化':(t.gain_ms>0?'提前 ':'延后 ')+clock(Math.abs(t.gain_ms))
        ]))}`
    }
    select.onchange=()=>{
      el.textContent='已更换试算对象，请重新计算。'
      $('study-config').innerHTML=select.value===''?'':ctrl('resource-design','配置所选资源',select.value)
    }
    run.onclick=calc
    return calc()
  }
  factoryEditor(name,arg,structuredClone(r.model),modal,apply)
}
