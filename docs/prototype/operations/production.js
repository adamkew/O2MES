import {action,choice,btn,esc,head,props,show,note,row,table,eventsFor,stamp,products,units,dialog} from './shared.js'

// These are archive views, not job transitions. A visit is identified by its
// original dispatch, never by the step name or its position in the route.
const sections=[['job','生产工单'],['dispatch','生产派工'],['operation','工序作业'],['wip','在制管理']]
const quantities=rows=>`<div class="figures">${rows.map(([label,value])=>`<div><small>${label}</small><b>${value}</b></div>`).join('')}</div>`
const evidence=(x,name)=>btn('evidence',x.seq,`${name}　#${x.seq}`,'evidence-link')
const records=(headers,items)=>items.length?table(headers,items,'register'):note('没有匹配的档案记录。未切换原派工，请调整条件或清空搜索。')
const visitTitle=v=>`#${v.token}　${v.step}`
const find=(value,placeholder)=>`<form id="find" class="actions"><input aria-label="${placeholder}" name="query" value="${esc(value)}" placeholder="${placeholder}"><button class="sub">查找</button>${btn('reset','','清空','link')}</form>`
const match=(fields,term)=>fields.some(f=>String(f??'').toLowerCase().includes(term.toLowerCase()))
const filterBar=(info,query,placeholder)=>`<div class="line prod-filter"><b>${info}</b>${find(query,placeholder)}</div>`
const launches=a=>a.events.filter(x=>x.event[0]==='lot'&&x.event[2]===a.job.id)
const lotVisits=(j,lot)=>j.resource_actuals.filter(v=>v.lots.includes(lot))
function order(a){
  const j=a.job
  const direct=a.events.filter(x=>['ordered','fulfilled'].includes(x.event[0])&&x.event[1]===j.id)
  const receipts=j.material_actuals.filter(x=>x.action==='received'&&x.part===j.part)
  const entry=direct.find(x=>x.event[0]==='ordered'),end=direct.find(x=>x.event[0]==='fulfilled')
  const status=j.phase==='completed'?'已完成':j.phase
  return `<div class="line prod-title"><h2>${j.id}　${products[j.recipe]} / ${j.part}</h2><span class="badge cool">${status}</span>${action('jobSheet','工单明细','ClipboardList','link')}</div>
    ${quantities([['工单数量',j.qty+' '+j.unit],['合格数量',j.good+' '+j.unit],['要求交期',stamp(j.due)],['工单结束',stamp(j.end_ms)]])}
    <div class="order-links">${entry?evidence(entry,'订单'):''}${action('production','建批 '+launches(a).length,'Layers','link','wip')}${action('production','派工 '+j.resource_actuals.length,'Route','link','dispatch')}${receipts.length?action('receipts','成品入库 '+receipts.length,'Warehouse','link'):''}${end?evidence(end,'履约'):''}</div>
    <small>来源 ${j.schedule}　主工艺 ${j.recipe}　优先级 ${j.priority}　时间从本次试制起算</small>`
}
function dispatch(s,j,v){
  const items=j.resource_actuals.filter(x=>match([j.id,x.recipe,x.machine,x.employee,x.step,'#'+x.token,...x.lots],s.query)).reverse()
  return filterBar(`派工记录 · 共 ${items.length} 次`,s.query,'工单、设备、人员、批次或工序')+
    records(['派工 / 工序','设备','人员','成员批次','派工时间'],items.map(x=>row([
      choice('visit',x.token,visitTitle(x),v.token,'entry'),x.machine,x.employee||'未提供',x.lots.join('、'),stamp(x.dispatch_ms)
    ],x===v)))+`<div class="line prod-next"><small>${items.includes(v)?'已选':'筛选外保留'} ${visitTitle(v)} · ${v.place}</small>${action('production','核对本次作业','InspectionPanel','link','operation')}</div>`
}
function operation(s,a,v){
  const readings=a.job.measurements.filter(x=>x.token===v.token)
  const phases={dispatched:'派工',accepted:'接单',started:'开工','work-completed':'加工结束','inspection-required':'要求检验',reported:'报工'}
  const history=eventsFor(a,v.token).filter(x=>Object.hasOwn(phases,x.event[0]))
  const times=history.map(x=>btn('evidence',x.seq,`<b>${phases[x.event[0]]}</b><small>${stamp(x.time_ms)}</small>`,'job-phase')).join('')
  const count=n=>n+' '+units[v.recipe]
  const measured=readings.map(m=>choice('measure',m.seq,`#${m.seq} ${m.supersedes==='-'?'原测量':'更正'}　${m.value} ${m.unit==='um'?'μm':m.unit}`,s.read,'sub')).join('')
  const decision=a.job.decisions.filter(x=>x.token===v.token).map(x=>evidence(x,x.reason||x.action)).join('')
  return head(`${visitTitle(v)}　/　${v.recipe}`,action('crew','人员与工装','Wrench','link'),2)+
    `<div class="job-phases">${times}</div>`+
    quantities([[v.lots.length>1?'整次派工总量':'派工量',count(v.qty)],['报工合格',count(v.good)],['返工',count(v.rework)],['报废',count(v.scrap)]])+
    `<div class="order-links">${measured}${decision}${action('consumption','核对实耗','Package','link')}</div>`
}
function wip(s,a,lot){
  const items=launches(a).filter(x=>match(x.event.slice(1),s.lotQuery))
  const rows=items.map(x=>{
    const [,id,,part,qty,recipe]=x.event
    const visits=lotVisits(a.job,id)
    return row([choice('lotSheet',id,id,lot,'entry'),part,recipe,qty+' '+units[recipe],visits.length,stamp(x.time_ms)],lot===id)
  })
  return filterBar(`历史建批 · ${rows.length} 批`,s.lotQuery,'批次、物料或工艺')+
    records(['批次','物料','工艺','建批量','派工次数','建批时间'],rows)+
    `<small>${lot?'当前成员 '+lot+(items.some(x=>x.event[1]===lot)?'':'（筛选外）'):'未选成员'}。建批量不是当前在制量。选批后可查该批的每次派工。</small>`
}
export function production(s,a,v,lot){
  const tabs=sections.map(([key,title])=>choice('production',key,title,s.production)).join('')
  const views={job:()=>order(a),dispatch:()=>dispatch(s,a.job,v),operation:()=>operation(s,a,v),wip:()=>wip(s,a,lot)}
  return `<section class="ledger production"><div class="ledger-tabs" aria-label="生产管理视图">${tabs}<small>${a.job.id} · 只读</small></div>${views[s.production]()}</section>`
}
export function productionDialog(go,id,a,v){
  const j=a.job
  if(go==='jobSheet')show(j.id+' · 工单明细',props([
    ['产品',products[j.recipe]+' / '+j.part],['来源',j.schedule],['主工艺',j.recipe],['模型版本',j.version],['最早投放',stamp(j.earliest)],['投放时间',stamp(j.release_ms)],['要求交期',stamp(j.due)],['工单数量',j.qty+' '+j.unit],['剩余数量',j.remaining+' '+j.unit],['净可交量',j.deliverable_qty+' '+j.unit],['未覆盖量',j.uncovered_qty+' '+j.unit]
  ])+note('期末记录只供核对。准入、投放、挂起、恢复及变更需要当前现场条件与岗位授权。'))
  if(go==='receipts')show(j.id+' · 成品入库记录',table(['记录','批次','产品','库位','数量'],j.material_actuals.filter(x=>x.action==='received'&&x.part===j.part).map(x=>row([`#${x.seq}`,x.lot,x.part,x.bin,x.qty+' '+x.unit])))+note('按工单及成品筛选。本表不代表可用余额、独立收货签字或 ERP 回执。'))
  if(go==='crew')show(visitTitle(v)+' · 派工资源',table(['资源','能力','人员 / 实物','凭证'],v.crew.map(x=>row([x.resource,x.pool,x.employee||x.physical||'—',x.certificate||x.serial||'—'])))+props([['夹具',v.fixture||'未记录'],['工具',v.tool||'未记录'],['站位',v.place]])+note('只列本次派工使用的资源，不代表当前可用或仍然在岗。'))
  if(go==='lotSheet'){
    const {event:[,lot,,part,qty,recipe],seq}=launches(a).find(x=>x.event[1]===id)
    const visits=lotVisits(j,lot)
    const rows=visits.map(x=>{
      const load=eventsFor(a,x.token).find(r=>r.event[0]==='loaded'&&r.event[2]===lot)
      const count=load?load.event[3]:x.lots.length===1?x.qty:'未提供'
      return row([choice('lotVisit',x.token,`<span>${visitTitle(x)}<small>开工 ${stamp(x.start_ms)}</small></span>`,v.token,'entry'),x.machine,count,x.qty],x===v)
    })
    show(`${lot} · ${part} / ${recipe}`,`<small>建批 #${seq}　数量 ${qty} ${units[recipe]}　共 ${visits.length} 次派工</small>`+records(['派工 / 工序','设备','本批量','整次总量'],rows)+note('选择一次派工查看工序作业；关闭不改变当前选择。'))
    dialog.querySelectorAll('[data-go=lotVisit]').forEach(el=>{el.dataset.lot=lot})
  }
  return 'modal'
}
