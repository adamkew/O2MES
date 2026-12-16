import {Graph} from '@antv/x6'
import {$,esc, svg,clock} from './ui.js'
import {orderColor} from './charts.js'

const events = (r,k) => r.events.map(x=>x.event).filter(e=>e[0]===k)
const table = (head, body) => body.length ? `<div class="fac-table"><table>
  <thead><tr>${head.map(k=>`<th>${esc(k)}</th>`).join('')}</tr></thead>
  <tbody>${body.map(row=>`<tr>${row.map(x=>`<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>` : '<p class="empty">没有匹配的记录</p>'
const small = (name,val) => `<div><small>${esc(name)}</small><strong>${esc(val)}</strong></div>`
const sum = xs => xs.reduce((a,b)=>a+b,0)
const reason = {material:'缺料',offline:'资源离线',busy:'资源占用',first:'等待首件放行',
  load:'等待合炉',shift:'等待开班',quarantine:'质量隔离','':'待处置'}

const text = {
  supplied:'到料',ordered:'订单下达',demand:'物料需求',shortage:'短缺',job:'生产工单',lot:'转移批',
  issued:'领料',consumed:'消耗',returned:'退料',dispatched:'派工',reported:'报工',inspected:'检验',
  received:'入库',serialized:'成品赋码',fulfilled:'订单结清',waiting:'等待',approved:'首件放行',
  interrupted:'中断',resumed:'续作',fault:'故障',restored:'恢复',maintenance:'保养',absent:'缺勤',
  activated:'切换版本',rejected:'首件拒收',corrected:'整改',loaded:'合炉',reworked:'返工',
  scrapped:'报废',makeup:'补产',quarantined:'隔离',split:'拆批',clock:'班次时点',reserved:'预留'
}

function inventory(r) {
  const qty=(arr,sku)=>sum(arr.filter(e=>e[2]===sku).map(e=>e[3]))
  return table(['编码','物料','单位','库位','期初','到料','自产入库','已消耗','在库','其中隔离'],
    r.materials.map(m=>{
      const p=r.model.parts.find(x=>x.id===m.sku)
      return [m.sku,p.label,p.unit,p.bin,sum(r.model.stocks.filter(x=>x.part===p.id).map(x=>x.qty)),
        qty(events(r,'supplied'),p.id),qty(events(r,'received'),p.id),m.consumed,m.stock,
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
  el.innerHTML=`<article><h3>序列号与批次追溯 <small>按实际消耗和拆分关系追溯，同批成品共享来源</small></h3>
    <div class="fac-find"><input id="fac-query" placeholder="输入序列号、原料或转移批号" aria-label="追溯查询">
    <span></span></div><div id="fac-match"></div><div id="fac-steps"></div></article>`
  const q=el.querySelector('input'),match=el.querySelector('#fac-match'),detail=el.querySelector('#fac-steps')
  function draw() {
    const key=q.value.trim().toUpperCase()
    const hits=r.trace.filter(t=>[t.lot,...t.sources,...t.serials].some(v=>v.toUpperCase().includes(key)))
    const count=sum(hits.map(t=>t.serials.filter(sn=>!key.startsWith('SN-')||sn.includes(key)).length))
    el.querySelector('.fac-find span').textContent=`匹配 ${hits.length} 批 · ${count} 套`
    match.innerHTML=hits.map((t,i)=>`<button data-batch="${i}" class="${t.held?'hold':''}">${esc(t.lot)} · ${t.serials.length} 套${t.held?' · 隔离':''}</button>`).join('')
    function show(i) {
      const t=hits[i]
      for(const b of match.children) b.classList.toggle('selected',+b.dataset.batch===i)
      if (!t) {detail.innerHTML='<p class="empty">没有匹配的成品入库记录</p>';return}
      detail.innerHTML=`<h4>订单 ${esc(t.order)}　${esc(t.lot)} 同批序列号</h4><p>${esc(t.serials.join('　'))}</p>
        <h4>上游批次</h4><p>${esc(t.sources.join('　'))}</p>
        <h4>检验与处置</h4>${table(['批次','检验','合格','返工','报废'],t.steps.filter(s=>s[0]==='inspected').map(s=>s.slice(1,6)))}
        <h4>实际派工</h4>${table(['派工号','领批','工序','设备','人员','夹具','刀具','版本'],
          t.steps.filter(s=>s[0]==='dispatched').map(s=>[s[2],s[1],s[3],s[4],s[7],s[8],s[9],s[10]]))}`
    }
    match.onclick=e=>{if(e.target.dataset.batch)show(+e.target.dataset.batch)}
    show(0)
  }
  q.oninput=draw
  draw()
}

const kind={run:'加工',first:'首件',heat:'合炉',inspect:'检验',test:'测试',pack:'包装'}
const ctrl=(act,label,arg='',glyph='')=>`<button type="button" class="btn" data-act="${esc(act)}" data-arg="${esc(arg)}">${glyph?svg(glyph):''}${esc(label)}</button>`
const labelPart=p=>`${p.label} · ${p.id}`
const head=name=>`<div class="panel-title"><b>${name}</b><button class="tool" data-act="collapse-right" title="收起属性栏">${svg('PanelRightClose')}</button></div>`
const summary=(r,x)=>x.missing.length?x.missing.map(m=>`${r.model.parts.find(p=>p.id===m.sku)?.label} 缺 ${m.qty}`).join('，'):x.detail
const titleFor=o=>o.closed!==false?'已结清':o.good?'部分入库':'在制'
let diagram,partId,page,mode,lookup,record,selectedMode

function projectTree(r,mode,reset=false){
  const q=$('search').value.trim().toLowerCase()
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
    ${edit?ctrl('edit-part','编辑物料与用量',r.model.parts.indexOf(p),'SquarePen'):''}
    ${paths.map(path=>`<h4>${esc(path.id)} ${chosen.has(path.id)?' · 场景使用':''}</h4>
      ${path.steps.map((step,i)=>`<button class="op-row" ${edit?`data-act="factory-op" data-arg="${r.model.recipes.indexOf(path)}-${i}"`:'disabled'}>
        <b>${i+1}. ${esc(step.id)} · ${step.cycle/1000} s/${step.kind==='heat'?'炉':'件'}</b>
        <small>${esc(step.requires.map(x=>x.pool).join(' · '))}</small></button>`).join('')}`).join('')||'<p>外购物料</p>'}
    ${p.bom.length?`<h4>单位用量</h4>${p.bom.map(n=>`<p>${esc(n.part)} × ${n.qty}</p>`).join('')}`:''}</div>`
}

// A customer order may generate several work orders, including makeup.
// Keep their source sequence and recipe, even after the active recipe changes.
function workOrders(r,through,owner){
  const rows=r.events.filter(x=>x.seq<=through&&x.event[0]==='job'&&(!owner||x.event[1]===owner))
  return table(['建单事件','订单','产出物料','数量','工艺版本'],rows.map(({seq,event:[,order,sku,n,version]})=>
    ['#'+seq,order,r.model.parts.find(p=>p.id===sku)?.label??sku,n,version]))
}
function resultView(el,r){
  const label=sku=>r.model.parts.find(x=>x.id===sku)?.label||sku
  const held=sum(r.trace.filter(t=>t.held).map(t=>t.serials.length))
  const summaryLabel=held?`隔离 ${held} 套`:r.fulfilled?'已结清':r.wip.length?'未结清':'暂无订单'
  const wait=r.wip.filter(x=>x.phase!=='running')
  const time=t=>mode==='live'?new Date(t).toLocaleString():clock(t)
  el.innerHTML=`<div class="fac-kpi" id="fac-kpi">${small(mode==='live'?'生产进度':'终态',summaryLabel)}
    ${small('订单实收 / 需求',r.orders.map(o=>o.good+' / '+o.qty).join(' · ')||'—')}
    ${small('成品入库',r.serial)}${small('返工 / 报废',r.reworked+' / '+r.scrap)}</div>
    ${wait.length?`<article><h3>待处理批次</h3>${table(['批次','物料','数量','工序','原因','明细'],
      wait.map(x=>[x.id,label(x.sku),x.qty,x.step,reason[x.reason],summary(r,x)]))}</article>`:''}
    <article><h3>订单交付${held?'<small>实收含已隔离成品，请核对可用库存</small>':''}</h3>${table(['订单','产品','需求','实收','交期','完成','进度'],r.orders.map(o=>[
      o.id,label(o.sku),o.qty,o.good,time(o.due),o.closed!==false?time(o.closed):'—',
      o.late_ms?'延误 '+clock(o.late_ms):titleFor(o)]))}</article>
    <article id="fac-workorders"><h3>生产工单 <small>按建单事件列出，含补产</small></h3>${workOrders(r,r.seq)}</article>
    <article><h3>资源等待排行 <small>各批次等待时间累加</small></h3>
    ${table(['能力组','累计等待时长'],r.performance.queues.map(x=>[x.pool,clock(x.wait_ms)]))}</article>`
}
function board(el,r){
  const machines=r.performance.resources.filter(a=>a.kind==='machine')
  el.innerHTML=`<div id="factory-progress" class="fac-kpi"></div>
    <div id="fac-latest"></div>
    <div class="machine-grid">${machines.map(a=>`<button class="unit" data-machine="${esc(a.id)}"
      data-act="asset" data-arg="${r.model.assets.findIndex(x=>x.id===a.id)}" title="查看设备与当前派工">
      <small>${esc(a.id)} · ${esc(a.pool)}</small><b>空闲</b><span></span></button>`).join('')}</div>`
}
function inventoryView(el,r){
  el.innerHTML=`<article><h3>物料收发存</h3>${inventory(r)}</article>
    <article><h3>需求展开</h3>${table(['订单','编码','毛需求','库存分配','净需求'],events(r,'demand').map(e=>e.slice(1)))}</article>
    <article><h3>批次库存</h3>${table(['批号','物料','订单','在库','状态'],r.stock.map(b=>[
      b.lot,b.sku,b.owner||'公共',b.qty,b.held?'隔离':'正常']))}</article>`
}
function sidebar(r){
  const live=mode==='live'
  const actions=live?`<div class="fac-actions">${ctrl('receive','到料登记')}${ctrl('lot-list','在制批次')}
    ${ctrl('activate-recipe','切换工艺')}${ctrl('recall','批次召回')}${ctrl('clock','刷新班次')}</div>`:''
  $('inspector').innerHTML=head(live?'生产操作':'当前派工')+actions+'<div id="fac-active"></div>'
}
function currentPart(r){
  return r.model.parts.find(p=>p.id===partId)||r.model.parts.find(p=>p.id===r.orders[0]?.sku)
    ||r.model.parts.find(p=>p.kind==='finish')||r.model.parts[0]
}
function drawPage(v){
  const r=record, el=$('fac-view')
  diagram?.dispose()
  diagram=null
  for(const b of document.querySelectorAll('[data-act=fac-page]'))b.classList.toggle('selected',b.dataset.arg===page)
  if(page==='bom'){
    const select=p=>{
      partId=p.id
      diagram?.select(p)
      $('inspector').innerHTML=head('物料与工艺')+inspect(r,p,mode==='model')
      projectTree(r,mode)
    }
    const p=currentPart(r)
    select(p)
    diagram=bom(el,r,p,select)
  }else{
    sidebar(r)
    if(page==='board')board(el,r)
    if(page==='outcome')resultView(el,r)
    if(page==='trace')trace(el,r)
    if(page==='inventory')inventoryView(el,r)
  }
  el.scrollTop=0
  factoryFrame(v,v.batch)
}
export function factoryTree(){projectTree(record,mode)}
export function renderFactory(v){
  const {run}=v
  mode=v.mode
  const changed=selectedMode!==mode||(['sim','history'].includes(mode)&&record?.sourceRun!==run)
  const live=mode==='live'
  const same=!changed&&record?.seq===run.status.seq&&record?.revision===run.revision&&live
  if(changed||!page)page=mode==='model'?'bom':'board'
  selectedMode=mode
  record={...run.status,model:run.model,events:run.events,revision:run.revision,sourceRun:run}
  lookup=new Map(events(record,'dispatched').map(e=>[e[2],e]))
  const pages=mode==='model'?[['bom','物料与工艺'],['outcome','仿真预览'],['inventory','物料收发'],['trace','质量追溯']]:
    [['board',live?'生产现场':'动态回放'],['outcome',live?'订单进度':'整次结果'],['inventory',live?'物料收发':'期末库存'],['trace','质量追溯'],['bom','产品结构']]
  $('title').innerHTML=`${svg('Boxes')}<b>${esc(run.model.name)}</b><small>v${run.model.version}</small>`
  $('summary').textContent=`${run.model.parts.length} 种物料　${run.model.assets.length} 项资源　${record.seq} 条事件`
  $('live-footer').textContent=`生产 R${run.revision} · ${record.runs.length} 次派工待报工，${record.wip.length} 批在制`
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
  const active=tokens.map(t=>lookup.get(t)).filter(Boolean)
  const offline=final?r.offline.map(x=>x[0]):batch?.offline??[]
  const wip=final?r.wip.length:batch?.wip_count??0
  const serial=index?.serial??0, orders=index?.orders??[]
  v.jobs=orders
  if($('factory-progress')){
    const last=r.events[(index?.seq??0)-1]
    $('fac-latest').textContent=last?
      `最近事件 #${last.seq}　${live?new Date(last.time_ms).toLocaleTimeString():clock(last.time_ms)}　${text[last.event[0]]||last.event[0]} · ${last.event.slice(1,5).join(' · ')}`:
      live?'等待生产指令':'尚无事件'
    $('factory-progress').innerHTML=small('成品入库',serial)+small('在制批次',wip)+
      small('加工中',active.length)+small('返工 / 报废',`${index?.reworked??0} / ${index?.scrap??0}`)
    for(const el of document.querySelectorAll('.unit')){
      const id=el.dataset.machine,d=active.find(d=>d[4]===id),down=offline.includes(id)
      el.classList.toggle('working',!!d)
      el.classList.toggle('down',down)
      el.querySelector('b').textContent=down?'停机':d?d[3]:'空闲'
      el.querySelector('span').textContent=d?`${d[1]} × ${d[6]} · ${d[7]}`:''
    }
  }
  if($('fac-active')){
    $('fac-active').innerHTML=active.map(d=>`<button class="op-row" data-act="dispatch-info" data-arg="${d[2]}">
      <b>${esc(d[3])} · ${esc(d[4])}</b><small>${esc(d[1])} × ${d[6]} · ${esc(d[7])}${live?'　报工':''}</small></button>`).join('')||
      `<div class="empty">${wip?'当前无派工，请查看待处理批次':'当前没有派工'}</div>`
  }
  if(!live)$('frame-info').textContent=`${final?'整次预览':'#'+(index?.seq??0)} · 入库 ${serial} · 在制 ${wip}`
  for(const el of document.querySelectorAll('#orders [data-act=job]')){
    const o=orders.find(o=>o.id===r.orders[+el.dataset.arg]?.id)
    el.querySelector('small').textContent=o?`${o.good} / ${o.qty}`:'尚未下达'
  }
  if(v.tab==='orders'){
    $('table').innerHTML=table(['订单','产品','数量','实收','状态'],orders.map(o=>[o.id,o.sku,o.qty,o.good,titleFor(o)]))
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
const opts=(items,active)=>items.map(x=>`<option value="${esc(x)}" ${x===active?'selected':''}>${esc(x)}</option>`).join('')
const number=(name,label,val,min=0,max=1000000)=>`<label>${esc(label)}<input required type="number" name="${name}" min="${min}" max="${max}" value="${val}"></label>`
const choose=(name,label,items,value)=>`<label>${esc(label)}<select ${items.includes('')?'':'required'} name="${name}">${opts(items,value)}</select></label>`

function behavior(model,modal,apply){
  const recipes=model.recipes
  const uses=events(record,'job').map(e=>e[4])
  const matching=recipes.findIndex(x=>x.part===partId&&uses.includes(x.id))
  let current=matching>=0?matching:Math.max(0,recipes.findIndex(x=>x.part===partId))
  const draw=()=>{
    const path=recipes[current]
    const collect=data=>path.steps.forEach((s,i)=>{
      if(data['back'+i]!==undefined)Object.assign(s,{rework:data['back'+i],limit:+data['limit'+i]})
    })
    modal('行为建模 · 工艺版本',`<label>制造工艺<select id="recipe-choice">${recipes.map((r,i)=>
      `<option value="${i}" ${current===i?'selected':''}>${esc(r.id)} · ${esc(r.part)}${uses.includes(r.id)?' · 场景使用':''}</option>`).join('')}</select></label>
      <p>按工序顺序流转。首件放行后其余批次跳过首件检验，热处理按整炉计时。检验不合格可按设定回退，报废触发同版补产。</p>
      <div class="behavior-recipe">${path.steps.map((op,i)=>{
        const qa=['inspect','test'].includes(op.kind)
        const previous=path.steps.slice(0,i).map(x=>x.id)
        const count=[...lookup.values()].filter(d=>d[10]===path.id&&d[3]===op.id).length
        const next=path.steps[i+1]
        const destination=next?.kind==='first'?`首件 → ${next.id}，其余 → ${path.steps[i+2]?.id||'入库'}`:
          `${qa||op.kind==='first'?'合格':'完成'} → ${next?.id||'入库'}`
        return `<div class="recipe-op"><div><b>${i+1}　${esc(op.id)} · ${kind[op.kind]}</b>
          <small>${esc(destination)} · 场景派工 ${count} 次</small></div>
          ${qa?choose('back'+i,'返工目标',['-',...previous],op.rework)+number('limit'+i,'返工上限',op.limit,0,100):
            `<small>${esc(op.requires.map(x=>x.pool).join(' · '))}</small>`}</div>`
      }).join('')}</div>
      <p>返工目标选择「-」时上限须为 0。更改准备时间、节拍及资源，请在物料与工艺中点击工序。</p>`,'校验并应用',data=>{
      collect(data)
      apply(model)
    },true)
    $('recipe-choice').onchange=e=>{
      collect(Object.fromEntries(new FormData($('modal-form'))))
      current=+e.target.value
      draw()
    }
    for(const row of document.querySelectorAll('.recipe-op')){
      const target=row.querySelector('select'),limit=row.querySelector('input')
      if(target)target.onchange=()=>{limit.value=target.value==='-'?0:(+limit.value||1)}
    }
  }
  draw()
}

function factoryEditor(name,arg,model,modal,apply){
  const {parts,recipes,pools}=model
  if(name==='behavior')return behavior(model,modal,apply)
  if(name==='factory-op'){
    const [recipe,i]=arg.split('-').map(Number)
    const op=recipes[recipe].steps[i]
    const roles={machine:'设备',skill:'人员资质',fixture:'夹具',tool:'刀具'}
    modal(op.id+' · '+recipes[recipe].id,`
      ${number('setup','准备时间（毫秒）',op.setup,0,2147483647)}
      ${number('cycle',op.kind==='heat'?'整炉节拍（毫秒）':'单件节拍（毫秒）',op.cycle,1,2147483647)}
      ${number('capacity','单次最大件数',op.capacity,1)}
      ${Object.entries(roles).map(([role,label])=>{
        const options=pools.filter(x=>x.kind===role).map(x=>x.id)
        const current=op.requires.find(n=>options.includes(n.pool))?.pool
        return choose(role,label,role==='machine'||role==='skill'?options:['',...options],current)
      }).join('')}`, '校验并应用',d=>{
        Object.assign(op,{setup:+d.setup,cycle:+d.cycle,capacity:+d.capacity,
          requires:Object.keys(roles).map(k=>d[k]).filter(Boolean).map(pool=>({pool}))})
        apply(model)
      })
  }
  if(name==='edit-part'){
    const p=parts[+arg]
    modal('物料 · '+p.id,`<label>名称<input name="label" required maxlength="100" value="${esc(p.label)}"></label>
      ${number('lot','转移批量',p.lot,1)}${choose('bin','库位',model.places.filter(x=>x.kind==='bin').map(x=>x.id),p.bin)}
      ${p.bom.map((n,i)=>number('need'+i,'单位用量 · '+n.part,n.qty,1)).join('')}`,'校验并应用',d=>{
      Object.assign(p,{label:d.label,lot:+d.lot,bin:d.bin})
      p.bom.forEach((n,i)=>n.qty=+d['need'+i])
      apply(model)
    })
  }
}
function liveAction(name,arg,r,modal,command){
  const {parts,recipes,assets}=r.model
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
    ${choose('sku','外购物料',parts.filter(p=>p.kind==='buy').map(p=>p.id))}${number('qty','数量',1,1)}${info}`,
    '确认到料',d=>command(['receive',d.lot.trim(),d.sku,+d.qty]))
  if(name==='clock')return confirm('按当前时刻检查换班与可派工任务',['tick'])
  if(name==='recall'){
    const lots=[...new Set(r.stock.filter(b=>!b.held).map(b=>b.lot))]
    if(!lots.length)return modal('批次召回','没有可召回的物料批次。')
    return modal('召回并隔离',choose('lot','来源批号',lots)+'<p>将隔离该批次及其受影响的在制品和已入库成品。此操作无法直接撤销。</p>','确认隔离',d=>command(['recall',d.lot]))
  }
  if(name==='activate-recipe')return modal('切换工艺版本',choose('recipe','工艺版本',recipes.map(x=>x.id))+
    '<p>仅影响后续订单。已有订单继续使用已绑定的工艺。</p>','确认切换',d=>command(['activate',d.recipe]))
  if(name==='lot-list')return modal('在制批次',r.wip.map(w=>`<div class="release-row">
      <div><b>${esc(w.id)}　${esc(w.sku)} × ${w.qty}</b><small>${esc(w.step)} · ${esc(w.phase==='running'?'执行中':reason[w.reason])}　${esc(summary(r,w))}</small></div>
      ${w.phase==='held'?ctrl('correct','整改后复检',w.id):''}
      ${w.phase==='waiting'&&w.issued==='staged'?ctrl('return','退料',w.id):''}
      ${w.phase==='waiting'&&w.issued==='no'&&!w.missing.length?ctrl('issue','备料',w.id):''}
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

export function factoryAction(v,name,arg,{modal,command,apply,api,fail}){
  const r=record,live=mode==='live',edit=mode==='model'
  if(name==='part'||name==='fac-page'){
    if(name==='part') partId=r.model.parts[+arg].id
    page=name==='part'?'bom':arg
    return drawPage(v)
  }
  if(name==='job'){
    const o=r.orders[+arg],at=v.jobs.find(x=>x.id===o.id)
    return modal('订单 · '+o.id,`<p>${esc(o.sku)} × ${o.qty}</p><b>${at?titleFor(at)+' · 已入库 '+at.good:'尚未下达'}</b>`+
      (at?'<h3>已生成的生产工单</h3>'+workOrders(r,live?r.seq:v.batch?.seq??0,o.id):''),null,null,true)
  }
  if(name==='place'){
    const x=r.model.places[+arg]
    return modal(x.id,`<p>位置类型　${esc(x.kind)}<br>上级　${esc(x.parent)}</p>`+
      table(['资源','能力'],r.model.assets.filter(a=>a.place===x.id).map(a=>[a.id,a.pool])))
  }
  if(name==='asset'){
    const a=r.model.assets[+arg],type=r.model.pools.find(p=>p.id===a.pool).kind
    const dynamic=mode==='sim'||mode==='history'
    const down=dynamic?v.batch?.offline.includes(a.id):r.offline.some(x=>x[0]===a.id)
    const tokens=dynamic?v.batch?.tokens??[]:r.runs.map(x=>x.token)
    const job=tokens.map(t=>lookup.get(t)).find(d=>d[4]===a.id||d.slice(7,10).includes(a.id))
    const state=down?'离线':job?`派工 #${job[2]} · ${job[1]} × ${job[6]} · ${job[3]}`:'未占用'
    const act=(k,t)=>ctrl('outage',t,k+'-'+arg)
    return modal('资源 · '+a.id,`<p>${esc(a.pool)} · ${esc(a.place)} · ${esc(a.shift)}</p>`+
      (edit?'':`<p>${esc(state)}</p>`)+
      (live?(down?act('restore','恢复资源'):type==='machine'?act('fault','报告故障')+act('maintenance','开始保养'):type==='skill'?act('absent','登记缺勤'):''):''))
  }
  if(name==='dispatch-info'){
    const d=lookup.get(+arg)
    if(!d)return fail('该派工已更新，请刷新核对')
    const op=r.model.recipes.find(x=>x.id===d[10]).steps.find(x=>x.id===d[3])
    const detail=`<p>批次 ${esc(d[1])} · ${esc(d[3])} × ${d[6]}<br>设备 ${esc(d[4])} · 操作员 ${esc(d[7])} · ${esc(d[10])}</p>`
    if(!live)return modal('派工 #'+arg,detail)
    const lot=r.wip.find(x=>x.id===d[1])
    if(!lot||!r.runs.some(x=>x.token===+arg))return fail('该派工已结束，请重新核对当前派工')
    const qa=!lot.trial&&['test','inspect'].includes(op.kind)
    const rework=qa&&op.limit?(lot.rework_left>0?
      number('rw',`返工数量（回到${op.rework}，剩余 ${lot.rework_left} 次）`,0,0,d[6]):'<p>该批次已达到返工上限。</p>'):''
    return modal('报工 #'+arg,detail+number('good','合格数量',d[6],op.kind==='heat'?d[6]:0,d[6])+
      rework+(qa?number('scrap','报废数量',0,0,d[6]):'')+
      (op.kind==='first'&&lot.trial?ctrl('report-qa','首件不合格',arg):'')+
      (op.kind==='heat'?'<p>合炉任务须按整炉数量报工。</p>':'<p>合计不得超过派工数量，未报部分将以新令牌继续派工。</p>'),'提交报工',x=>{
        const n=+x.good+(+x.rw||0)+(+x.scrap||0)
        if(!n||n>d[6])return fail('报工合计需在 1 至 '+d[6]+' 之间')
        command(['report',+arg,+x.good,+x.rw||0,+x.scrap||0])
      })
  }
  if(live)return liveAction(name,arg,r,modal,command)
  if(!edit)return
  if(name==='study'||name==='validation'){
    const study=name==='study'
    if(study&&!r.fulfilled)return modal('增配对比','请先选择结清且无成品隔离的基准场景。缺料可在「仿真预览」查看待处理批次，再通过「编辑场景」补料。')
    modal(study?'增配对比':'验证实验',`<div id="factory-check">正在${study?'逐项增配并复跑':'检查物料平衡、交付和资源状态'}…</div>`,null,null,true)
    const el=$('factory-check')
    return api(study?'/api/factory-study':'/api/validate',{source:v.run.source,scenario:v.run.scenario}).then(data=>{
      if(!el.isConnected)return
      if(!data.ok){el.textContent=data.error;return}
      const c=data.candidate
      el.innerHTML=study?`<p>按等待排行取前五项，每次仅增配一个资源并沿用原日历。</p>
        ${table(['能力组','复制资源','基准完成','增配后完成','交付改善'],data.trials.map(t=>[
          t.pool,t.copy_of,clock(data.baseline_ms),t.finish_ms===false?'未结清':clock(t.finish_ms),
          t.gain_ms===false?'—':t.gain_ms===0?'无变化':(t.gain_ms>0?'提前 ':'延后 ')+clock(Math.abs(t.gain_ms))
        ]))}`:`<p class="diagnosis ${c.publishable?'':'warning'}">${c.publishable?'场景通过发布检查':'场景不满足发布条件，请核对订单、在制、离线资源和隔离批次'}</p>
        <p>物料账核对通过 · ${c.seq} 条事件 · 成品入库 ${c.serial} · 在制 ${c.open} · 离线 ${c.offline.length} · 隔离 ${c.held.length}</p>${inventory(r)}`
    })
  }
  factoryEditor(name,arg,structuredClone(r.model),modal,apply)
}
