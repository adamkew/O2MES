import {action,btn,choice,esc,head,note,pick,props,rawEvent,row,stamp,table,units} from './shared.js'
import {decisionFor} from './quality.js'

// Navigation guidance only. It is not a permission table, queue or business transition.
const guides={
  '质检员':[
    ['checks','核对检验','核对本轮派工、检验规范、量具与测量值。'],
    ['decisions','查看处置','确认处置引用的是哪条读数，已更正的原值另留。'],
    ['again','核对复检','复检使用本轮读数，返工用料另行复核。']],
  '操作工':[
    ['operation','核对工序','对照派工、工位、成员批次和开工凭据。'],
    ['consumed','查看实耗','核对原批与实际用量，不用领料量替代。'],
    ['dispatch','查派工','对照实际接单和报工记录，确认工序交接。']],
  '班组长':[
    ['dispatch','查看派工','核对各工序的人、机和批次，不把准入当作投放。'],
    ['wip','核对在制批','核对拆分和共用派工的成员与数量。'],
    ['assets','定位设备','查看设备、站位与使用履历，复机另查验收。']],
  '计划员':[
    ['job','核对工单','核对工单需求、投放与履约凭据。'],
    ['again','查返工依据','质量处置不等于已批准追加用料。'],
    ['received','核对入库','核对完工与入库差异，仓管实收和对账分别查证。']],
  '仓管员':[
    ['issued','核对领料','先核对来源批、用料批和数量，再查送达回执。'],
    ['consumed','查看实耗','领料与送达不等于生产实耗。'],
    ['received','查入库批','核对库位和序列号，仓管实收须另有凭据。']],
  '设备人员':[
    ['assets','定位设备','核对站位与资产序列号，确认是同一台实物。'],
    ['service','维修保养','区分故障维修和预防保养，完修后另查验收。'],
    ['gauge','量具校准','校准记录和批准证书独立核对，不以产品合格代替。']],
  '车间主任':[['monitor','运行监控','查看档案中的设备与人员使用区间，不代岗办理。']],
  '工厂管理者':[['analysis','绩效分析','关注交付、产出与异常汇总，不代岗办理。']]
}
const link=([id,label],style)=>btn('deskGo',id,label,style)
const reader=s=>['车间主任','工厂管理者'].includes(s.role)
const queueStatus=s=>reader(s)?'观察岗位 · 只读':'岗位队列未接入'
export function briefing(s){
  const items=guides[s.role]
  return `<section class="briefing">${head(s.role+' · 接班核对',`<small>${queueStatus(s)}</small>`+action('openInbox','岗位待办','Inbox','sub'),2)}<div class="brief-line"><span>${items[0][2]}</span><div class="actions">${items.slice(0,2).map((x,i)=>link(x,i?'sub':'primary')).join('')}</div></div></section>`
}
const queueModes={own:['本岗待办','无法判断哪些事项需要本岗办理。','当前身份、责任岗位、事项轮次和最新凭据'],other:['等待他岗','无法判断哪些事项正在等待其他岗位。','原事项、等待条件、负责岗位和交接回执'],blocked:['受阻','无法判断哪些事项受阻或已解除。','原事项、阻塞原因、解除条件和最新状态']}
export function inbox(s){
  const preview=reader(s),mode=queueModes[s.queue]
  const tabs=Object.entries(queueModes).map(([k,[name]])=>choice('queue',k,name,s.queue)).join('')
  const status=preview?note('当前预览为观察岗位，不代办生产事项。'): `<div class="ledger-tabs">${tabs}</div>${note('岗位队列未接入。'+mode[1])}<p>请在鉴权岗位终端核对：${mode[2]}。</p>`
  const paths=guides[s.role].map(([id,label,why])=>`<div class="guide-line"><span>${why}</span>${link([id,label],'sub')}</div>`).join('')
  return `<section class="ledger queue">${head(s.role+' · 岗位预览',action('duties','岗位职责','BookOpen','link'),2)}${status}</section><section class="guide">${head('接班核对指南','<small>只读入口，不计入待办</small>',2)}${paths}</section>`
}
const reasons={busy:'资源忙',material:'等物料',first:'等首件',load:'等组批'}
const classes={alerts:{over:'测量超差',...reasons},handover:{decision:'质量处置',accepted:'接单',loaded:'组批装载',issued:'领料',consumed:'实耗',received:'入库'}}
export const alertRecords=a=>evidence(a).alerts
export const alertName=kind=>classes.alerts[kind]||kind
const cache=new WeakMap()
// Index by original event sequence within one immutable archive. No joins by time or text.
function evidence(a){
  if(cache.has(a))return cache.get(a)
  const j=a.job,alerts=[],handover=[]
  const lots=new Set(a.events.filter(x=>x.event[0]==='lot'&&x.event[2]===j.id).map(x=>x.event[1]))
  const visits=new Map(j.resource_actuals.map(x=>[x.token,x]))
  for(const x of a.events){
    const [kind,id,reason,detail]=x.event
    if(kind==='waiting'&&lots.has(id))alerts.push({x,kind:reason,lot:id,text:detail,why:'等待记录只说明当时的原因，不代表现在仍在等待。'})
    if(kind==='accepted'||kind==='loaded'){
      const v=visits.get(id)
      if(!v||kind==='loaded'&&!v.lots.includes(reason))continue
      const lot=kind==='loaded'?reason:v.lots.length===1?v.lots[0]:null
      const text=kind==='loaded'?`${v.step}　${detail} ${units[v.recipe]}`:`${v.step}　${v.employee||v.machine}`
      handover.push({x,kind,lot,text,v,why:kind==='loaded'?'本笔数量属于装载成员，不是整次派工总量。':'接单与实际开工分别记录。'})
    }
  }
  for(const m of j.measurements.filter(m=>m.pass===false)){
    const d=decisionFor(j,m)
    alerts.push({x:a.events[m.seq-1],kind:'over',lot:m.lot,text:`${m.step}　${m.value} ${m.unit==='um'?'μm':m.unit}`,m,d,v:visits.get(m.token),why:'历史超差不等于未结质量问题，复检须单独核对。'})
  }
  for(const d of j.decisions){
    const m=j.measurements.find(x=>x.token===d.token&&x.lot===d.lot&&x.reference===d.reference)
    handover.push({x:a.events[d.seq-1],kind:'decision',lot:d.lot,text:d.reason,d,m,v:visits.get(d.token),why:'处置记录不代表下一岗位已接手或追加用料已获准。'})
  }
  for(const move of [...a.issues,...j.material_actuals]){
    const why={received:'入库记录不等于独立仓管实收。',issued:'领料不证明送达或消耗。',consumed:'实耗按原批和本次用料批查证。'}[move.action]
    handover.push({x:a.events[move.seq-1],kind:move.action,lot:move.wip||move.lot,text:`${move.part}　${move.qty} ${move.unit}`,move,v:visits.get(move.token),why})
  }
  const history={alerts,handover}
  for(const list of Object.values(history))list.sort((x,y)=>y.x.seq-x.x.seq)
  cache.set(a,history);return history
}
export const selectedEvidence=(s,a)=>evidence(a)[s.area]?.find(r=>r.x.seq===s[s.area+'Seq'])
const nameOf=(s,r)=>classes[s.area][r.kind]||r.kind
function match(r,q){
  if(/^#\d+$/.test(q))return [r.x.seq,r.m?.seq,r.d?.seq,r.v?.token].includes(Number(q.slice(1)))
  if(q.startsWith('@'))return [r.lot,r.move?.lot,r.m?.reference].some(v=>v&&v.toLowerCase()===q.toLowerCase())
  return ['#'+r.x.seq,r.text,r.lot,r.move?.lot,r.move?.bin,r.v?.machine,r.v?.step,r.v&&'#'+r.v.token,r.d?.actor,r.m?.reference].some(v=>v&&v.toLowerCase().includes(q.toLowerCase()))
}
export function journal(s,a,route){
  const alert=s.area==='alerts',list=evidence(a)[s.area],selected=selectedEvidence(s,a)
  const kind=s[s.area+'Kind'],q=s[s.area+'Query']
  const items=list.filter(r=>(!kind||r.kind===kind)&&match(r,q))
  const labels=Object.entries(classes[s.area]).map(([k,label])=>[k,`${label} ${list.filter(r=>r.kind===k).length}`])
  const types=pick('deskKind','记录类别',[['','全部类别 '+list.length],...labels],kind)
  const form=`<form id="find" class="actions"><input name="query" aria-label="查档案记录" value="${esc(q)}" placeholder="批次、设备或凭据号"><button class="sub">查找</button>${btn('deskClear','','清空','link')}</form>`
  const records=items.map(r=>row([choice('deskPick',r.x.seq,`#${r.x.seq}　${nameOf(s,r)}`,selected?.x.seq,'entry'),r.lot||'共用',r.text,stamp(r.x.time_ms)],r===selected))
  const body=items.length?table(['原始记录','批次',alert?'测量或等待对象':'交接依据','时间'],records,'register'):note('没有匹配的历史记录。请调整类别或清空筛选。')
  const retained=selected&&!items.includes(selected)?`<div class="line"><small>筛选外保留 #${selected.x.seq}，未自动换选。</small>${btn('deskClear','locate','显示原记录','link')}</div>`:''
  const info=alert?'按原始记录计数，重复等待不合并为事故，也不计入岗位待办。':'业务流转凭据不代表跨岗签收或班次交接已经完成。'
  return `<section class="ledger journal">${head(alert?'历史超差与等待':'历史交接凭据',`<small>${items.length} 笔</small>`,2)}<div class="line journal-filter">${types}${form}</div>${body}${retained}<small>${info}</small></section>${route}`+(selected?`<section class="proof desk-proof">${head(`原始凭据 #${selected.x.seq}`,'',2)}${rawEvent(selected.x)}</section>`:'')
}
export function journalContext(s,a){
  const r=selectedEvidence(s,a)
  if(!r)return note('选择一笔档案记录，再核对对象与原始凭据。')
  const {x,lot,v,m,d,move}=r
  const links=[]
  if(m)links.push([d?.action==='rework'?'again':'values',d?.action==='rework'?'核对返工复检':'核对测量与更正'])
  if(move)links.push([move.action,'查看库存凭据'])
  if(v)links.push(['operation','查看工序作业'],['usage','查看设备履历'])
  const lotLink=!v&&!move?action('lotSheet','查该批派工','Layers','sub',lot):''
  const details=props([['工单',a.job.id],['批次',lot||'共用'],['记录时间',stamp(x.time_ms)],v&&['派工 #'+v.token,v.step],v&&['设备',v.machine],move&&['物料批',move.lot],move?.bin&&['库位',move.bin],m&&['测量 #'+m.seq,`${m.value} ${m.unit==='um'?'μm':m.unit}`],m&&['规格范围',`${m.lower} – ${m.upper} ${m.unit==='um'?'μm':m.unit}`],m&&['量具 / 引用',`${m.gauge} / ${m.reference}`],d&&['处置 #'+d.seq,d.reason],d&&['记录人',d.actor]])
  return head(`${nameOf(s,r)} #${x.seq}`,'',2)+`<p class="desk-object">${r.text}</p>`+details+note(r.why)+`<div class="context-actions">${links.map((item,i)=>link(item,i?'sub':'primary')).join('')}${lotLink}${action('evidence','原始记录','FileCode2','link',x.seq)}</div>`
}
