import {action,choice,icon,btn,head,props,note,table,row,show,stamp,eventsFor,rawEvent,machines,racks,products,units} from './shared.js'
import {production} from './production.js'
import {stockDesk,stockRecord,stockContext,batchHistory} from './stock.js'
import {qualityDesk,terms,decisionFor,successor} from './quality.js'
import {equipmentDesk,equipmentInfo} from './equipment.js'
import {figures,portrait} from '../c2-b/drawing.js'
import {briefing,inbox,journal,journalContext,selectedEvidence} from './workspace.js'

const spaces=[['home','制造工作台','LayoutDashboard'],['inbox','岗位待办','Inbox'],['alerts','异常中心','TriangleAlert'],['handover','交接记录','History']]
const domains=[['orders','生产管理','ClipboardList'],['quality','质量管理','InspectionPanel'],['stock','库存管理','Warehouse'],['equipment','设备管理','Wrench']]
const roles={
  '质检员':['质量管理','核对规范、量具与本次测量。更正保留原值，复检按新一轮记录查证。'],
  '操作工':['生产工单','核对派工、批次、设备和用料，再到鉴权终端确认开工或报工。'],
  '班组长':['生产工单','核对本班工单进度、工序交接与异常影响，确认投放或恢复条件。'],
  '计划员':['生产工单','核对制造版本、工单数量与返工追加依据。质量决定不能替代用料批准。'],
  '仓管员':['库存管理','核对来源批、库位和数量。配送、实耗、退回与实收分别查证。'],
  '设备人员':['设备管理','核对设备、站位、可用状态和维护记录。派工结束不等于故障解除。'],
  '车间主任':['运行监控','查看班组交接、设备区间和异常影响；观察不等于代岗办理。'],
  '工厂管理者':['制造分析','查阅授权范围内的运营汇总，不以汇总权限代替岗位授权。']
}
export const roleNames=Object.keys(roles)
const captions=['事件记录','物料实耗','检验依据','模型版本']
const symbols=figures({machines,racks})
// Illustrative artwork, not geometry, tolerances or a part suitability rule.
function flange(){
  const holes=Array.from({length:8},(_,i)=>`<g transform="rotate(${45*i})"><circle cx="57" r="6" fill="var(--dark-front)"/><path d="M51 0a6 6 0 0 0 12 0" stroke="var(--surface)" fill="none"/></g>`).join('')
  return `<svg viewBox="0 0 320 144" aria-hidden="true"><defs><linearGradient id="turning"><stop stop-color="var(--steel-side)"/><stop offset=".17" stop-color="var(--ice-front)"/><stop offset=".42" stop-color="var(--steel-front)"/><stop offset=".75" stop-color="var(--dark)"/><stop offset="1" stop-color="var(--steel-front)"/></linearGradient></defs>
    <g transform="translate(162 72) rotate(-14)" stroke="var(--alloy-side)" stroke-width=".8">
    <path d="M-80 -4v22a80 40 0 0 0 160 0v-22Z" fill="url(#turning)"/>
    <path d="M-80 14a80 40 0 0 0 160 0M-80 7a80 40 0 0 0 160 0" fill="none" stroke="var(--ice-front)"/>
    <g transform="translate(0 -4) scale(1 .5)"><circle r="80" fill="var(--steel)"/><circle r="77" fill="var(--ice-front)"/><circle r="68" fill="none" stroke="var(--steel-side)"/>${holes}</g>
    <path d="M-39 -4v-22h78v22a39 20 0 0 1-78 0Z" fill="url(#turning)"/><ellipse cy="-26" rx="39" ry="20" fill="var(--ice)"/><ellipse cy="-26" rx="26" ry="13" fill="var(--dark-front)"/><path d="M-25 -25q26 -19 50 0q-25 24 -50 0Z" fill="var(--steel-side)" stroke="none"/>
    <g stroke="var(--alloy)" fill="none"><path d="M-120 -4h240M0 -65v130" stroke-dasharray="8 3 1 3"/><path d="M84 -4h22v22H84M-80 -10v-52h160v52M-84 -58l8 -8M76 -58l8 -8"/></g></g></svg>`
}
const machine=v=>machines.find(m=>m.asset===v.machine)
const unit=m=>m.unit==='um'?'μm':m.unit
const number=m=>`${m.value} ${unit(m)}`
const label=m=>m.supersedes==='-'?'测量':'更正'
const material=x=>({consumed:'实耗',received:'入库记录',issued:'领料',returned:'退料'})[x.action]||x.action
const railLink=(id,name,i,current)=>choice('area',id,icon(i)+name,current,'rail-item')
const group=(title,items,area)=>`<section><h2>${title}</h2>${items.map(args=>railLink(...args,area)).join('')}</section>`
function rail(s,withVisit){
  return `<div class="work-rail" data-scroll="menu" aria-label="制造执行菜单">${group('工作空间',spaces,s.area)}<section><h2>制造业务</h2>${choice('work',1,icon('ClipboardList')+'生产管理',s.mode,'rail-item')}${domains.slice(1).map(args=>railLink(...args,s.area)).join('')}</section><section><h2>快捷入口</h2>${withVisit?action('investigate','对象追溯','Network','rail-item'):''}${action('version','模型版本','Layers','rail-item')}${action('duties','岗位职责','BookOpen','rail-item')}</section><small>${icon('ShieldCheck')}试制档案 · 只读</small></div>`
}
function ledger(s,j,v){
  const visits=j.resource_actuals
  const decision=t=>j.decisions.find(x=>x.token===t)
  const wrap=(title,tools,content)=>`<section class="ledger">${head(title,tools,2)}${content}</section>`
  const records=(cols,rows)=>rows.length?table(cols,rows,'register'):note('当前范围没有匹配记录，原选择保留。')
  const linked=(x,text)=>choice('visit',x.token,text,v.token,'entry')
  const items=visits.filter(x=>!s.filter||!!decision(x.token)).reverse()
  const tools=`<div class="ledger-tabs">${choice('filter',0,'全部 '+visits.length,s.filter)}${choice('filter',1,'质量决定 '+j.decisions.length,s.filter)}${action('work','查工单','Search','link',1)}</div>`
  return briefing(s)+wrap('工单档案',tools,records(['工序 / 派工','工单 / 产品','关联对象','岗位人员','记录'],items.map(x=>{
    const d=decision(x.token)
    return row([linked(x,`${x.step}　#${x.token}`),`${j.id} / ${products[x.recipe]}`,x.lots.join('、'),x.employee||'未提供',`<span class="badge ${d?.action==='rework'?'wait':'cool'}">${d?.action==='rework'?'返工判定':d?.action==='accept'?'检验通过':x.outcome==='reported'?'已报工':'已记录'}</span>`],x===v)
  })))
}
export const member=(s,v)=>v.lots.length===1?v.lots[0]:v.lots.includes(s.member)?s.member:null
function processStrip(s,a,v){
  const j=a.job,lot=member(s,v)
  const loads=eventsFor(a,v.token).filter(x=>x.event[0]==='loaded')
  const choose=v.lots.length>1?`<div class="members"><b>同次装载</b>${v.lots.map(id=>{
    const load=loads.find(x=>x.event[2]===id)
    return choice('member',id,id+(load?'　'+load.event[3]+' '+units[v.recipe]:''),lot,'sub')
  }).join('')}</div>`:''
  if(!lot)return `<section class="routing">${head('工单流程',`<small>派工 #${v.token}　总量 ${v.qty}</small>`,2)}${choose}${note('选择成员批次，查看该批自己的工序。总量不代表单批数量。')}</section>`
  const seq=j.resource_actuals.filter(x=>x.lots.includes(lot))
  const index=seq.indexOf(v)
  const detail=['alerts','handover'].includes(s.area)?action('deskGo','工单详情','ClipboardList','link','job'):action('work','工单详情','ClipboardList','link',1)
  const stepButton=(n,description,arrow)=>btn('adjacent',seq[index+n]?.token??'',icon(arrow),'ib',`aria-label="${description}" ${seq[index+n]?'':'disabled'}`)
  const steps=seq.map((x,i)=>{
    const d=j.decisions.find(a=>a.token===x.token)
    return choice('stage',x.token,`${portrait(machine(x))}<b>${icon(d?.action==='rework'?'TriangleAlert':'CircleCheck')}${x.step}</b><small>${x.machine}　#${x.token}</small>`,v.token,'station'+(d?.action==='rework'?' rework':''))+(i===seq.length-1?'':icon('MoveRight'))
  }).join('')
  const why=j.decisions.filter(d=>seq.some(x=>x.token===d.token))
  return `<section class="routing">${head('工单流程',`<small>${j.id}　${lot}　共 ${seq.length} 次</small>`+stepButton(-1,'上一次派工','ChevronLeft')+stepButton(1,'下一次派工','ChevronRight')+(s.mode?(s.production==='job'?action('production','查看作业','InspectionPanel','link','operation'):action('jobSheet','工单明细','ClipboardList','link')):detail),2)}${choose}<div class="stations">${steps}</div>${why.length?`<div class="decisions">${why.map(d=>choice('stage',d.token,`#${d.seq}　${d.reason||d.action}`,v.token,d.action==='rework'?'rework':'')).join('')}</div>`:''}</section>`
}
const versions=a=>props([['主工艺版本',a.job.recipe],['模型版本',a.manifest.model],['元模型','Factory v'+a.manifest.metamodel],['编译器',a.manifest.compiler],['规则',a.manifest.rules],['运行时',a.manifest.runtime]])
function proof(s,a,v){
  const j=a.job,rows=eventsFor(a,v.token).reverse()
  const words={dispatched:'派工',started:'开工',accepted:'接单','work-completed':'加工结束',reported:'报工','inspection-required':'要求检验'}
  const line=(x,name,more)=>`<div class="proof-line"><small>${stamp(x.time_ms)}</small><span>${name}</span><small>${more}</small>${btn('evidence',x.seq,'#'+x.seq,'link')}</div>`
  let body
  if(!s.proof)body=rows.map(x=>{
    const m=j.measurements.find(m=>m.seq===x.seq),d=j.decisions.find(d=>d.seq===x.seq)
    if(x.event[0]==='loaded')return line(x,'装载 '+x.event[2]+'　'+x.event[3]+' '+units[v.recipe],v.machine)
    return line(x,m?label(m)+' '+number(m):d?.reason||words[x.event[0]]||x.event[0],m?.reference||d?.actor||v.machine)
  }).join('')
  if(s.proof===1){
    const lot=member(s,v)
    body=lot?j.material_actuals.filter(x=>x.token===v.token&&x.wip===lot).map(x=>line(x,`${material(x)} ${x.part}　${x.qty} ${x.unit}`,x.lot)).join(''):note('请先选择成员批次，再核对该批实耗。')
  }
  if(s.proof===2)body=j.measurements.filter(m=>m.token===v.token).map(m=>line(m,label(m)+' '+number(m),m.reference)).join('')
  if(s.proof===3)body=versions(a)
  return `<section class="proof"><div class="ledger-tabs">${captions.map((x,i)=>choice('proof',i,x,s.proof)).join('')}${action('raw','原始事件','FileCode2','link',v.token)}</div><div data-scroll="proof">${body||note('本次派工没有对应记录。')}</div></section>`
}
function context(s,a,v){
  const j=a.job,m=j.measurements.find(x=>x.seq===s.read&&x.token===v.token)
  const d=m&&decisionFor(j,m)
  const replacement=m&&successor(j,m)
  const req=roles[s.role]
  const low=m&&Math.min(m.lower,m.value), high=m&&Math.max(m.upper,m.value)
  const pos=n=>5+90*(n-low)/(high-low||1)
  const inspect=m?`<section>${head(terms[m.characteristic]||m.characteristic,`<span class="badge ${m.pass?'cool':'wait'}">${m.pass?'通过':'未通过'}</span>`,2)}<div class="line"><strong>${number(m)}</strong><small>规格 ${m.lower} – ${m.upper} ${unit(m)}</small></div><div class="range" style="--lo:${pos(m.lower)}%;--hi:${pos(m.upper)}%;--value:${pos(m.value)}%"><i></i></div>${action('reading',`#${m.seq}　${label(m)}　${m.reference}`,'ScanLine','listbtn',m.seq)}${replacement?`<small>原值保留，已由 #${replacement.seq} 更正。</small>`:d?`<small>处置 #${d.seq}　${d.reason}</small>`:''}</section>`:''
  const partImage=s.area!=='equipment'&&products[v.recipe]==='法兰'
  const facts=props([['工单',j.id],['成员批次',member(s,v)||v.lots.join('、')],['设备 / 人员',v.machine+' / '+(v.employee||'未提供')],[v.lots.length>1?'整次派工总量':'派工数量',v.qty+' '+units[v.recipe]],['开工 — 结束',stamp(v.start_ms)+' — '+stamp(v.end_ms)]])
  return `<aside data-scroll="side">${head('制造上下文','<small>试制快照</small>',2)}<div class="blueprint">${partImage?flange():portrait(machine(v))}<small>${partImage?'法兰 / 示意':v.machine+' / '+v.place}</small></div>${head(v.step,`<small>派工 #${v.token}</small>`,2)}${facts}${inspect}<section>${head(s.role+' · '+req[0],action('duties','职责','BookOpen','link'),2)}<p>${req[1]}</p></section><div class="context-actions">${action('preview','预览岗位核对','InspectionPanel')}${action('investigate','查看完整追溯','Network','sub')}</div></aside>`
}
export function canUseVisit(s,j){
  if(s.area==='equipment')return !!s.eqSource&&(s.eqTab==='usage'||(s.eqTab==='gauge'&&j.measurements.some(m=>m.seq===s.eqSource.read&&m.gauge===s.eqId)))
  if(s.area==='stock')return !!j.material_actuals.find(x=>x.seq===s.move)?.token
  return !['inbox','alerts','handover'].includes(s.area)
}
function equipmentWorkbench(s,a,v,title){
  const linked=canUseVisit(s,a.job),origin=s.eqSource
  const back=linked&&origin.visit!==v.token?action('eqBack',`返回 ${s.eqId} 派工 #${origin.visit}`,'ArrowLeft','sub'):''
  const detail=linked?back+processStrip(s,a,v)+proof(s,a,v):''
  const right=linked?context(s,a,v):`<aside data-scroll="side">${equipmentInfo(s,a)}<section>${head(s.role+' · '+roles[s.role][0],action('duties','职责','BookOpen','link'),2)}<p>${roles[s.role][1]}</p></section></aside>`
  return `<main class="workbench">${rail(s,linked)}<article data-scroll="main">${symbols}${title}${equipmentDesk(s,a)}${detail}</article>${right}</main>`
}
function stockWorkbench(s,a,v,title){
  const x=stockRecord(a,s.move),linked=canUseVisit(s,a.job),away=linked&&(x.token!==v.token||x.wip!==member(s,v))
  const back=away?action('movement','返回物料凭据 #'+x.seq,'ArrowLeft','sub',x.seq):''
  const detail=linked?processStrip(s,a,v)+proof(s,a,v):''
  const tools=linked?action('preview','预览岗位核对','InspectionPanel')+action('investigate','查看完整追溯','Network','sub'):''
  const right=away?context(s,a,v):`<aside data-scroll="side">${stockContext(a,x)}<section>${head(s.role+' · '+roles[s.role][0],action('duties','职责','BookOpen','link'),2)}<p>${roles[s.role][1]}</p></section><div class="context-actions">${tools}</div></aside>`
  return `<main class="workbench">${rail(s,linked)}<article data-scroll="main">${symbols}${title}${stockDesk(s,a,x)}${x?batchHistory(a,x):''}${back}${detail}</article>${right}</main>`
}
export function workbench(s,a,v){
  const area=[...spaces,...domains].find(x=>x[0]===s.area)[1]
  const back=s.mode&&s.deskSource?.destination!=='orders'?action('work','返回原记录','ArrowLeft','sub',0):s.deskSource?action('deskBack','返回'+spaces.find(x=>x[0]===s.deskSource.view.selection.area)[1],'ArrowLeft','sub'):''
  const title=head(area,back+`<small>${a.test}　/　档案期末 ${stamp(a.end)}</small>`)
  if(s.area==='stock')return stockWorkbench(s,a,v,title)
  if(s.area==='equipment')return equipmentWorkbench(s,a,v,title)
  if(['inbox','alerts','handover'].includes(s.area)){
    const queue=s.area==='inbox',role=s.role
    const record=queue?null:selectedEvidence(s,a)
    const route=record?.v?processStrip({...s,member:record.lot},a,record.v):''
    const info=queue?note('当前仅预览岗位职责，不能领取或办理现场任务。'):journalContext(s,a)
    return `<main class="workbench">${rail(s,false)}<article data-scroll="main">${route?symbols:''}${title}${queue?inbox(s):journal(s,a,route)}</article><aside class="desk-context" data-scroll="side">${head('制造上下文',`<small>${queue?'岗位预览':'档案期末'}</small>`,2)}${info}<section>${head(role+' · '+roles[role][0],'',2)}<p>${roles[role][1]}</p></section></aside></main>`
  }
  const register=s.area==='orders'?production(s,a,v,member(s,v)):s.area==='quality'?qualityDesk(s,a,v):ledger(s,a.job,v)
  return `<main class="workbench">${rail(s,true)}<article data-scroll="main">${symbols}${title}${register}${processStrip(s,a,v)}${proof(s,a,v)}</article>${context(s,a,v)}</main>`
}
export function explain(go,id,s,a,v){
  if(go==='version')show('档案模型版本',versions(a)+note('制品摘要：'+a.manifest.digest))
  if(go==='evidence')show('档案事件 #'+id,rawEvent(a.events[+id-1]))
  if(go==='duties')show('岗位职责与交接',table(['岗位','业务范围','核对内容'],Object.entries(roles).map(([role,[area,text]])=>row([role,area,text],role===s.role)))+note('职责说明不是授权或当前任务。'))
  if(go==='preview')show(s.role+' · 岗位核对预览',note(roles[s.role][1])+props([['工单',a.job.id],['派工','#'+v.token],['成员批次',member(s,v)||v.lots.join('、')],['工序',v.step],['设备',v.machine],['工艺版本',v.recipe]])+note('这是历史试制记录，不能领取或办理。真实任务与许可须在独立岗位终端核验。','warn'))
  return 'modal'
}
