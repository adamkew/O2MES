import {hierarchy} from './hierarchy.js'
import {labels,startHints} from './actions.js'
import {casePage,decisions} from './case-board.js'
import {allocation,dispositionOf,machineLabel} from './mom.js'
import {esc,clock} from './ui.js'
import {fulfillmentActions,fulfillmentView,fulfillmentAction} from './fulfillment.js'
import {assuranceActions,assuranceView,assuranceAction} from './assurance.js'

const wait={prepare:'待仓管备料',delivery:'待逐批送达',returning:'待退清余料',material:'缺料',offline:'资源离线',busy:'占用中',first:'待首件放行',calibration:'校准已过期',expired:'物料过期',
  load:'待组批',choice:'待选做决策',shift:'待开班',qualification:'缺有效资质',hold:'工单挂起',quarantine:'已隔离'}
const phase={workflow:'流程待办',calibration:'校准已过期',paused:'暂停',unknown:'待核实',joining:'等待汇合',scheduled:'待投放',waiting:'等待',running:'执行中',held:'挂起',completed:'已完成',cancelled:'已取消',
  matched:'账实一致',pending:'待复核',adjusted:'已调整',open:'待维修',working:'维修中',review:'待验收',closed:'验收通过',
  offline:'离线',unqualified:'证书无效','off-shift':'未开班',busy:'占用',available:'可用',
  accept:'放行',reject:'拒收',rework:'返工',scrap:'报废',interrupted:'中断',reported:'已报工',active:'执行中',rejected:'拒收',
  short_closed:'已短结',dispatched:'待接单',accepted:'待开工',uncertain:'待核实',suspended:'暂停',inspecting:'待实测'}
export const jobPhase=j=>j.phase==='running'&&j.start_ms===false?'已投放，未开工':phase[j.phase]||'待核对'
const repairPhase={'start-repair':'open','finish-repair':'working','verify-repair':'review'}
const repairPlans=r=>(ports(r).services||[]).filter(p=>!r.operations.repairs.some(t=>t.machine===p.machine&&t.phase!=='closed'))
const repairChoices=(o,key)=>o.repairs.filter(t=>t.phase===repairPhase[key]).flatMap(t=>
  t.eligible.map(actor=>({order:t.id,actor,label:t.id+' · '+actor})))
const input=(id,label)=>`<label>${esc(label)}<input name="${id}" required maxlength="100"></label>`
const ports=r=>r.model.operations[0]
const policy={dispatch:'派工时',begin:'确认开工时',scan:'扫码齐套时',manual:'分次登记',finish:'完工时'}
const movement={consumed:'消耗','consumption-reversed':'实耗冲销',received:'入库',installed:'换件领用','unit-scrapped':'单件报废',
  issued:'备料',returned:'退料','material-scanned':'扫码核对'}
const format=t=>!Number.isFinite(t)?'—':t>1e11?new Date(t).toLocaleString():clock(t)
const actionsFor=(r,key)=>r.operations.jobs.filter(j=>{
  const open=['held','running','waiting'].includes(j.phase)
  const planned=j.phase==='scheduled'
  switch(key){
    case 'release-job':return planned&&(!r.operations.fulfillment||r.operations.fulfillment.jobs.some(x=>x.id===j.id&&x.ready_to_release))
    case 'makeup-job':return ['completed','short_closed'].includes(j.phase)&&j.makeup_available_qty>0
    case 'short-close-job':return open&&j.can_withdraw&&!r.operations.fulfillment
    case 'resize-job':return (planned||(open&&!r.operations.fulfillment))&&!j.makeup_for&&!r.device_cycles?.some(x=>x.job===j.id)
    case 'reprioritize-job':return open||planned
    case 'hold-job':return open&&j.phase!=='held'
    case 'resume-job':return j.phase==='held'
    default:return planned
  }
})
const kitKeys=['prepare-kit','deliver-input','exchange-input','return-input']
const kitTasks=(r,key)=>r.wip.flatMap(w=>{
  if(!w.kit_standard||w.phase!=='waiting'||r.recalls.includes(w.id))return []
  const name=`${w.order} / ${w.id} / ${w.step} → ${w.kit_standard.point}`
  if(key==='prepare-kit')return w.reason==='prepare'?[{w,name}]:[]
  if(w.returning&&key!=='return-input'||key==='exchange-input'&&w.kit_standard.exchange!=='same-sku')return []
  return r.operations.staged.filter(b=>b.lot===w.id&&b.ticket&&(key!=='deliver-input'||!b.delivery&&w.reason==='delivery'))
    .map(b=>({w,b,name:`${name} · ${b.sku} / ${b.source} × ${b.qty} · ${b.delivery||b.ticket}`}))
})
const lotsFor=(r,key)=>r.wip.filter(w=>!w.kit_standard&&w.phase==='waiting'&&(key==='return'?
  w.issued==='staged':w.issued==='no'&&!w.missing.length&&!r.recalls.includes(w.id)&&!r.operations.jobs.some(j=>j.id===w.order&&j.phase==='held')))
const stagedFor=(r,key)=>r.operations.staged.filter(s=>s.token&&r.runs.some(run=>
  run.token===s.token&&(key==='scan-material'?run.state==='accepted'&&s.policy==='scan'&&!s.scanned:run.state==='pending')))
const substitutionOptions=r=>(r.model.substitutes||[]).flatMap(rule=>{
  const {requiredSku,replacementSku,approverAsset}=rule
  const replacement=r.model.parts.find(p=>p.id===replacementSku)
  const stock=r.stock.filter(b=>b.sku===replacementSku&&!b.owner&&!b.held&&!b.expired&&b.bin===replacement.bin)
  return r.wip.flatMap(w=>{
    if(w.kit_standard||w.phase!=='waiting'||w.issued!=='no'||w.missing.some(m=>m.sku!==requiredSku)||
      r.recalls.includes(w.id)||r.operations.jobs.some(j=>j.id===w.order&&j.phase==='held'))return []
    const need=r.model.parts.find(p=>p.id===w.sku).bom.find(n=>n.part===requiredSku)
    if(!need)return []
    const qty=need.qty*w.qty
    return stock.filter(b=>b.qty>=qty).map(b=>({
      label:`${w.id} · ${requiredSku} → ${replacementSku} × ${qty} · ${b.lot} · ${approverAsset}`,
      args:[w.id,requiredSku,b.lot,approverAsset]
    }))
  })
})

// Tables use the server's end projection, even when the user scrubs a run.
export function operationsView(el,r,live,{ctrl,table,standalone=false},area){
  const o=r.operations
  const location=(area,path)=>[area,...(path||[])].filter(Boolean).join(' › ')||'—'
  const version=a=>a.release?'R'+a.release+' · v'+a.version:'v'+a.version
  const section=(title,headers,rows)=>`<article><h3>${esc(title)}</h3>${table(headers,rows)}</article>`
  const buttons=keys=>{
    const items=live&&keys.map(key=>ctrl('ops-task',labels[key],key)).join('')
    return items?`<div class="fac-actions">${items}</div>`:''
  }
  const actions=buttons(Object.keys(labels).filter(key=>!fulfillmentActions.has(key)&&(key==='schedule-job'||(key.endsWith('-job')&&actionsFor(r,key).length))))
  const supply=buttons([...kitKeys.filter(key=>kitTasks(r,key).length),...['issue','return','scan-material','withdraw-dispatch'].filter(key=>
    (key==='issue'||key==='return'?lotsFor(r,key):stagedFor(r,key)).length),
    ...(r.runs?.some(x=>x.settleable)?['settle-kit']:[]),
    ...((r.model.substitutes||[]).length?['approve-substitute']:[])])
  const changes=o.jobs.flatMap(j=>(j.corrections||[]).map(c=>[c.seq,format(c.time_ms),j.id,
    phase[c.phase],c.good,c.held_qty,c.scrapped_qty,c.deliverable_qty,c.makeup_qty,c.uncovered_qty])).sort((a,b)=>a[0]-b[0])
  const adjustments={'job-resized':'调整数量','job-reprioritized':'调整优先级','job-short-closed':'短结',
    'job-makeup':'补产','job-held':'挂起','job-resumed':'恢复','job-cancelled':'撤单','dispatch-withdrawn':'撤回派工'}
  const log=r.events||[]
  const replacements=log.filter(({event:e})=>e[0]==='substitution-approved').map(({seq,time_ms,event:e})=>
    [seq,format(time_ms),e[1],e[2],e[4],e[3],e[5],e[6],e[7]])
  const dated=r.stock.filter(b=>Number.isFinite(b.expires)).sort((a,b)=>a.expires-b.expires)
  const changesLog=log.filter(({event:e})=>adjustments[e[0]]).map(({seq,time_ms,event:e})=>{
    const kind=e[0],job=kind==='dispatch-withdrawn'?e[2]:e[1]
    const detail=kind==='job-makeup'?`${e[2]} × ${e[3]}`:kind==='dispatch-withdrawn'?`#${e[1]} · ${e[3]}`:
      kind==='job-short-closed'?`计划 ${e[2]}，已入库 ${e[3]}`:e.length===5?`${e[2]} → ${e[3]}`:'—'
    return [seq,format(time_ms),job,adjustments[kind],detail,e.length>2?e.at(-1):'—']
  })
  const pathLog=log.filter(({event:e})=>['split','joined','routed'].includes(e[0])).map(({seq,time_ms,event:e})=>
    [seq,format(time_ms),{split:'拆批',joined:'并行汇合',routed:'条件选路'}[e[0]],e[1],
      e[0]==='routed'?e[2]+' → '+e[3]:e[2],e[0]==='routed'?'—':e[3]])
  const settlements=log.filter(({event:e})=>e[0]==='kit-settled').map(({seq,time_ms,event:e})=>
    [seq,format(time_ms),...e.slice(1)])
  const issues=log.filter(({event:e})=>['issued','returned','material-scanned'].includes(e[0])).map(({seq,time_ms,event:e})=>
    e[0]==='material-scanned'?[seq,format(time_ms),movement[e[0]],e[2],e[3],e[4],e[5],e[6]]:
      [seq,format(time_ms),movement[e[0]],e[1],e[2],e[4],'—','—'])
  const actuals=o.jobs.flatMap(j=>(j.resource_actuals||[]).map(a=>[j.id,a.token,a.step,
    a.machine?a.machine+' / '+a.physical:'—',location(a.area,a.path),a.employee?a.employee+' / '+a.certificate:'—',
    location(a.employee_area,a.employee_path),phase[a.outcome]||a.outcome,a.lots.join('、'),version(a)]))
  const crew=o.jobs.flatMap(j=>(j.resource_actuals||[]).flatMap(a=>(a.crew||[]).map(c=>[j.id,
    a.token,a.step,c.pool,c.resource,c.physical||c.employee,c.certificate||c.serial,location(c.area,c.path)])))
  const timing=o.jobs.flatMap(j=>(j.resource_actuals||[]).map(a=>[j.id,a.token,a.step,format(a.dispatch_ms),
    format(a.accepted_ms),format(a.start_ms),format(a.end_ms),a.inspection_only?'仅重检':policy[a.consume_at],phase[a.outcome]||a.outcome]))
  const available=o.capabilities.flatMap(c=>(c.qualifications||[]).map(q=>[c.employee,c.resource,q.skill,
    q.certificate,format(q.valid_from),format(q.valid_until),q.active?'有效':'未生效或到期']))
  const capability=o.capabilities
  const needsReview=o.counts.some(c=>c.phase==='pending')
  const plans=repairPlans(r)
  const repairKeys=Object.keys(repairPhase).filter(k=>repairChoices(o,k).length)
  const disposition=dispositionOf({...o,incidents:r.execution?.incidents})
  const jobs=o.jobs.map(j=>[j.id,j.part,jobPhase(j),j.qty+' '+j.unit,j.good,j.deliverable_qty,
    j.uncovered_qty,j.priority,j.recipe,j.held_qty,j.scrapped_qty,j.makeup_qty,j.schedule,j.makeup_for||'—'])
  const allocationRows=(o.physical_lots||[]).map(b=>[b.lot,b.sku,b.bin,b.qty+' '+b.unit,allocation(b),
    b.held?'隔离':b.quality==='pending'?'待检':b.quality==='rejected'?'拒收':b.expired?'已过期':b.can_move?'可整批移库':'不可移库'])
  const staged=(o.staged||[])
  const running=new Map((r.runs||[]).flatMap(t=>(t.members||[]).map(id=>[id,t])))
  const readiness=r.wip.map(w=>{
    const t=running.get(w.id)
    const pending=staged.some(x=>x.lot===w.id&&x.policy==='scan'&&!x.scanned)
    const kit=w.issued==='consumed'?'已实耗':pending?'待扫码':w.issued==='staged'?'已备料':
      w.missing.length?w.missing.map(m=>m.sku+' 缺 '+m.qty).join('、'):'本批可备，未占用'
    const state=t?.state==='pending'?'待恢复审批':t?.state==='paused'?machineLabel(t.equipment_state):phase[t?.state]||wait[w.reason]||phase[w.phase]||'待派工'
    return [w.order,w.id,w.uid||'—',w.step,w.qty,kit,state,w.detail||t?.machine||'—']
  })
  const gaps=o.material_gaps||[]
  const shortage=gaps.length?section('共享库存缺口 · 按实际领料占用',['物料','待备需求','当前可用','缺口'],
    gaps.map(g=>[g.sku,g.need,g.available,g.short+' '+g.unit])):''
  const units=r.execution?.units||[]
  const genealogy=units.length?section('单件装配与交付',['工单','在制号 / 成品号','安装位','物料','来源批号','实物号','凭据','状态'],
    units.flatMap(u=>u.parts.map(p=>[u.order,[u.uid,u.id].filter(Boolean).join(' / '),p.station||p.slot,p.sku,p.lot,p.uid||'未逐件采集',
      p.reference||'批次分配',u.scrapped?'已报废':u.needs_check?'待复检':u.held?'已隔离':'已放行']))):''
  const changesOfUnits=units.flatMap(u=>u.history.map(h=>[u.order,u.id,h.revision,h.slot,h.old_uid||h.old_lot,h.new_uid||h.new_lot,h.actor,h.reference]))
  const cases=(r.execution?.cases||[]).filter(c=>c.standard)
  const reviews=units.flatMap(u=>u.rechecks.map(x=>[u.order,u.id,x.revision,x.characteristic,x.value+' '+x.unit,x.pass?'合格':'超差',x.actor,x.reference]))
  const dispositions=cases.flatMap(c=>c.items.map(i=>[c.id,i.id,i.revision,(i.readings||[]).map(v=>`${v.id} ${v.value} ${v.unit} · ${v.pass?'合格':'超差'}`).join(' / ')||'—',
    i.result?decisions[i.result]:i.waiting_for?'等待 '+i.waiting_for:casePage(r.execution.case_standard,c.investigation?i.stage:'investigate').title,
    i.scrap_case?i.scrap_case+' / '+i.scrap_reference:i.measurement||'—',c.closed===false?'未结案':c.release]))
  const views={
    production:()=>`<article><h3>生产工单<small>${o.jobs.some(j=>j.phase==='scheduled')?'待投放 '+o.jobs.filter(j=>j.phase==='scheduled').length+' 单':o.settled?'无待处理执行任务':'执行中或待处理'}</small></h3>
      ${actions}${table(['工单','物料','状态','计划量','累计入库','净可交','未覆盖'],jobs.map(j=>j.slice(0,7)))}</article>
      ${jobs.length?'<details><summary>工艺、优先级与交付调整</summary>'+table(['工单','优先级','工艺','冻结','入库后报废','补产到位','计划','补产原单'],jobs.map(j=>[j[0],...j.slice(7)]))+'</details>':''}`+
      (readiness.length?section('开工就绪检查',['工单','批次','在制单件','工序','数量','物料齐套','当前状态','资源 / 原因'],readiness):'')+
      shortage+
    (changesLog.length?section('工单变更',['序号','时刻','作业','操作','变化','依据'],changesLog):'')+
    (changes.some(c=>c[5]||c[6]||c[8])?section('交付调整',['序号','时刻','作业','状态','入库','冻结','报废','净可交','补产到位','未覆盖'],changes):'')+
    (r.execution?.proofs?.length?section('实物与程序核验',['工单','单件','派工 / 工序','设备 / 人员','扫描来源或程序','实物号或实参','凭据','时刻'],
       r.execution.proofs.map(p=>[p.job,p.uid,'#'+p.token+' / '+p.step,p.machine+' / '+p.worker,
         p.settings?p.code+' v'+p.revision:p.component?p.source+' · '+p.station:'登记身份',
         p.settings?p.settings.map(s=>s.id+' '+s.value+' '+s.unit).join('，'):p.component||p.uid,p.reference,format(p.time_ms)])):'')+
    section('作业实绩',['作业','派工号','工序','设备 / 实物','设备位置','人员 / 证书','岗位归属','结果','批次','发布 / 模型'],actuals)+
    (timing.length?section('派工与开工',['作业','派工号','工序','派工','接单','实际开工','结束','实耗策略','结果'],timing):'')+
    (crew.length?section('联合占用',['作业','派工号','工序','岗位或能力组','资源','工号或资产号','证书或序列号','位置'],crew):'')+
    (pathLog.length?section('工艺流转',['序号','时刻','事件','在制批次','去向','数量'],pathLog):''),
    quality:()=>section('质量检验',['作业','派工号','件位','特性','允收区间','实测','检验员','判定','处置'],o.measurements.map(m=>[
      m.job,m.token,m.piece||'整批',m.spec,m.lower+' – '+m.upper,m.value+' '+m.unit,m.employee,m.pass?'合格':'超差',
      disposition(m)]))+
      genealogy+
      (changesOfUnits.length?section('换件履历',['工单','成品号','版次','安装位','拆下','装入','操作人','凭据'],changesOfUnits):'')+
      (dispositions.length?section('逐件审理 · 提议与批准不替代结案',['案号','成品号','版本','两项实测','节点 / 结果','实测 / 报废凭据','结案'],dispositions):'')+
      (reviews.length?section('单件复检',['工单','成品号','版次','特性','实测','判定','检验员','凭据'],reviews):'')+
      (r.execution?.cases?.length?section('隔离与召回',['案件','来源','状态'],r.execution.cases.map(c=>[
        c.id,c.source,c.closed===false?'隔离中':'已结案'])):''),
    inventory:()=>shortage+genealogy+
    (supply||o.staged?.length?`<article><h3>已领未耗</h3>${table(['作业','在制批次','派工号','物料','来源批号','数量','备料 / 送达','实耗时点','扫码','操作员'],
      o.staged.map(s=>[s.job,s.lot,s.token||'—',s.sku,s.source,s.qty,s.ticket?s.ticket+' / '+(s.delivery||'待送达'):'—',policy[s.policy],s.policy==='scan'?(s.scanned?'已核对':s.token?'待扫码':'待派工'):'—',s.worker||'—']))}${supply}</article>`:'')+
      section('实物批库存',['批号','物料','库位','整批数量','预留归属','状态'],allocationRows)+
    `<article><h3>库存盘点</h3>${table(['批号','库位','账面','实盘','差异','状态','复核依据'],o.counts.map(c=>[
      c.lot,c.bin,c.book,c.observed,c.delta+' '+c.unit,phase[c.phase],c.reason||'—']))}${buttons([...(o.physical_lots?.some(b=>b.can_count)?['count-stock']:[]),...(needsReview?['reconcile']:[]),...(o.physical_lots?.some(b=>b.can_move)?['move-stock']:[])])}</article>`+
    section('物料实绩',['作业','动作','物料','批号','数量','发料 / 入库位置','时刻','单件','发布 / 模型'],o.jobs.flatMap(j=>
      (j.material_actuals||[]).map(a=>[j.id,movement[a.action]||a.action,a.part,a.lot,
        a.qty+' '+a.unit,location(a.area,a.path),format(a.time_ms),a.serial||[a.uid,a.step,a.token&&'#'+a.token].filter(Boolean).join(' · ')||'—',version(a)])))+
    (dated.length?section('批次有效期',['批号','物料','在库','位置','截止时刻','状态'],dated.map(b=>[
      b.lot,b.sku,b.qty,b.bin,format(b.expires),b.expired?'已到期，禁止投料':b.held?'隔离中':'有效期内'])):'')+
    (replacements.length?section('替代料审批',['序号','时刻','在制批次','原物料','替代料','替代批号','数量','批准人','依据'],replacements):'')+
    (settlements.length?section('停机耗料核销',['序号','时刻','原在制批','派工号','核销人','退回套数','损耗套数','凭据'],settlements):'')+
    (issues.length?section('领退料与扫码',['序号','时刻','动作','在制批次','来源批号','数量','人员','凭据'],issues):''),
    maintenance:()=>`<article><h3>设备维修</h3>${table(['单号','实物','状态','下一步执行人','原因','维修员','验收员','历时 ms','人工 ms','超期 ms'],o.repairs.map(t=>[
      t.id,t.physical,phase[t.phase],t.eligible.join('、')||(t.phase==='closed'?'—':'待核实停机或人员资格'),t.reason,t.technician||'—',t.verifier||'—',t.elapsed_ms,t.labor_ms,t.late_ms]))}
      ${buttons([...(plans.length?['open-repair']:[]),...repairKeys])}</article>`+
      section('设备状态',['设备','能力组','资源状态','设备状态','维修计划','复机条件'],capability.filter(c=>c.equipment_state).map(c=>[
        c.resource,c.pool,phase[c.status],machineLabel(c.equipment_state)+' · '+c.equipment_state,c.repair_plan||'—',
        c.status!=='offline'?'—':c.can_restore?'可恢复':'独立验收通过'])),
    resources:()=>(available.length?section('岗位资质',['工号','资源','岗位','证书','生效','到期','状态'],available):'')+
    section('资源能力',['区域','位置','资源','能力组','资产号 / 工号','证书','状态'],o.capabilities.map(c=>[
      c.area,c.path?.join(' › ')||c.place,c.resource,c.pool,c.physical||c.employee,c.certificate||'—',phase[c.status]]))
  }
  if(standalone)return views[area]()
  const modules=[['production','生产管理'],['quality','质量管理'],['inventory','库存管理'],['maintenance','维护管理'],['resources','人员与资源']]
  const context=live?'生产现场 · R'+r.revision:r.viewMode==='history'?'历史期末':'仿真期末'
  const nav=modules.map(([id,label])=>`<button type="button" data-act="mom-area" data-arg="${id}" aria-current="${area===id}">${label}</button>`).join('')
  el.innerHTML=`<div class="mom"><div class="mom-bar">
    <div><b>${esc(o.enterprise)} · ${esc(o.site)}</b><small>${esc(context)} · 事件 #${r.seq||0}</small></div>
    <div role="group" aria-label="制造运营模块">${nav}</div></div>
    ${fulfillmentView(r,live,ctrl,table,area)}${assuranceView(r,live,ctrl,table,area)}${area?views[area]():Object.values(views).map(view=>view()).join('')}</div>`

}

export function operationsAction(key,r,{modal,command,choose,number}){
  if(assuranceActions.has(key))return assuranceAction(key,r,{modal,command})
  if(fulfillmentActions.has(key))return fulfillmentAction(key,r,{modal,command,choose,number})
  const org=ports(r),o=r.operations
  const title=key==='schedule-job'&&!org.schedules.every(x=>x.id==='ERP')?'新建工单':labels[key]
  const reason=input('reason','原因或依据')
  const people=skill=>choose('actor','执行人工号',o.capabilities.filter(c=>c.employee&&(!skill||
    c.pool===skill||c.qualifications?.some(q=>q.skill===skill&&q.active))).map(c=>c.employee))
  const send=(fields,args)=>modal(title,fields,'确认提交',d=>command([key,...args(d)]))
  const preview=(fields,args,key,describe)=>{
    const form=send(fields+'<p class="ops-confirm" role="status"></p>',args)
    if(!form)return
    const select=form.elements.namedItem(key)
    const update=()=>{form.querySelector('.ops-confirm').textContent=describe(select.value)}
    select.addEventListener('change',update)
    update()
  }
  const empty=()=>modal(title,'当前没有可执行此操作的记录。')
  if(key==='schedule-job'){
    const h=number('hours','距交期小时数',48,1,87600)
    const linked=!!r.device_bindings?.length
    const tip='按工艺批量和工序容量拆批，逐批派工、检验与追溯。设备首次认领后，工单总量锁定。'
    return preview((linked?'<p class="ex-note">'+tip+'</p>':'')+
      choose('schedule','生产计划',org.schedules.map(s=>s.id))+input('job','工单号')+
      choose('recipe','主工艺',hierarchy(r.model).routes())+number('qty','数量',1,1,1000000)+number('priority','优先级',10,0,100)+h,d=>{
        const recipe=r.model.recipes.find(x=>x.id===d.recipe),part=r.model.parts.find(p=>p.id===recipe.part)
        return [d.schedule,d.job.trim(),part.id,part.unit,+d.qty,+d.priority,0,Date.now()+d.hours*3600000,d.recipe]
      },'recipe',id=>{
        const route=r.model.recipes.find(x=>x.id===id)
        const part=r.model.parts.find(p=>p.id===route.part)
        const plan=part.bom.map(n=>{
          const op=route.steps.find(o=>o.feeds.some(a=>a.part===n.part))
          const line=op?.feeds.find(a=>a.part===n.part)
          const where=line?.station&&line.station!=='-'?' · '+line.station:''
          const source=line?.sourceRecipe&&line.sourceRecipe!=='-'?' · 工艺 '+line.sourceRecipe:''
          return n.part+' × '+n.qty+' · '+(op?op.id+' 开工':'按投料策略')+where+source
        })
        return [part.label+'（'+part.id+'） · 每'+part.unit+'用料',...plan,
          '工艺路线　'+route.steps.map(s=>s.id).join(' → ')].join('\n')
      })
  }
  if(key==='correct-first'){
    const tasks=r.wip.filter(w=>w.rejection)
    if(!tasks.length)return empty()
    const label=w=>`${w.order} / ${w.id} / ${w.step} · 拒收 #${w.rejection}`
    return send(choose('lot','拒收首件',tasks.map(label))+input('reason','整改记录')+input('ref','整改凭据'),d=>{
      const w=tasks.find(w=>label(w)===d.lot),c=r.ir.find(e=>e.recipe===w.recipe&&e.op===w.step).control
      return [w.id,w.rejection,c.planner,d.reason.trim(),d.ref.trim()]
    })
  }
  if(kitKeys.includes(key)){
    const tasks=kitTasks(r,key)
    if(!tasks.length)return empty()
    const scan=key==='prepare-kit'?'':input('source','复扫来源批号')+number('qty','实点剩余数量','',1,1000000000)+
      (key==='deliver-input'?input('point','复扫交接点'):(key==='exchange-input'?input('replacement','新来源批号'):'')+reason)
    return send(choose('task','工单 / 在制批 / 工序 → 交接点',tasks.map(t=>t.name))+people(org.warehouse)+scan+input('ref','本次凭据'),d=>{
      const {w,b}=tasks.find(t=>t.name===d.task)
      const args=[w.id,w.step,d.actor,d.ref.trim()]
      if(b)args.push(b.delivery||b.ticket,d.source.trim(),+d.qty,...(key==='deliver-input'?[d.point.trim()]:key==='exchange-input'?[d.replacement.trim(),d.reason.trim()]:[d.reason.trim()]))
      return args
    })
  }
  if(key==='issue'||key==='return'){
    const lots=lotsFor(r,key)
    return lots.length?send(choose('lot','在制批次',lots.map(w=>w.id)),d=>[d.lot]):empty()
  }
  if(key==='approve-substitute'){
    const choices=substitutionOptions(r)
    if(!choices.length)return modal(title,'当前没有可整套替换的待领批次。请检查替代料库存、有效期、默认库位及其他缺料。')
    return send(choose('choice','在制批次 · 替代物料及数量 · 来源批号 · 批准人',choices.map(x=>x.label))+
      '<p>批准后立即按替代方案领料，原工艺和其他批次保持不变。</p>'+reason,
      d=>[...choices.find(x=>x.label===d.choice).args,d.reason])
  }
  if(key==='scan-material'){
    const staged=stagedFor(r,key)
    if(!staged.length)return empty()
    const rows=[...new Map(staged.map(x=>[x.lot,x])).values()]
    const description=row=>row.job+' · '+row.lot+' · #'+row.token+' · '+row.worker
    return send(choose('target','工单 · 在制批次 · 派工号 · 人员',rows.map(description))+
      input('source','扫描来源批号')+number('qty','本批实际数量','',1,1000000000)+input('ref','扫码凭据编号'),d=>{
        const row=rows.find(x=>description(x)===d.target)
        return [row.token,row.lot,d.source.trim(),+d.qty,row.worker,d.ref.trim()]
      })
  }
  if(key==='settle-kit'){
    const rows=r.runs.filter(x=>x.settleable)
    if(!rows.length)return empty()
    const planner=r.model.executions[0].planner
    const desc=x=>'#'+x.token+' · '+x.members.join('、')+' · 已投 '+x.qty+' 套'
    return send(choose('run','待核销批次',rows.map(desc))+
      number('returned','经核实可完整退回的套数','',0,Math.max(...rows.map(x=>x.qty)))+
      '<p>其余套数记为损耗，结束原派工号并挂起工单。请先核对现场实物。</p>'+input('ref','现场核销凭据'),
      d=>[rows.find(x=>desc(x)===d.run).token,planner,+d.returned,d.ref.trim()])
  }
  if(key==='withdraw-dispatch'){
    const tokens=[...new Set(stagedFor(r,key).map(x=>String(x.token)))]
    const planner=r.model.executions[0].planner
    return tokens.length?send(choose('token','已核实停机的派工号',tokens)+
      `<p>由 ${esc(planner)} 撤回未实耗派工并挂起工单，随后可退料。</p>`+input('ref','撤回依据编号'),
      d=>[+d.token,planner,d.ref.trim()]):empty()
  }
  if(key.endsWith('-job')){
    const jobs=actionsFor(r,key),ids=jobs.map(j=>j.id)
    if(!ids.length)return empty()
    const field=choose('job',key==='makeup-job'?'原作业号':'作业号',ids)
    if(key==='release-job')return preview(field,d=>[d.job],'job',id=>{
      const j=jobs.find(x=>x.id===id)
      const op=r.model.recipes.find(x=>x.id===j.recipe)?.steps[0]
      const strategy=r.ir?.find(x=>x.recipe===j.recipe&&x.op===op?.id)?.control?.strategy.mode
      const start=startHints[strategy]||startHints.standard
      return [id+' · '+j.part+' × '+j.qty+' '+j.unit+' · '+j.recipe+' · 优先级 '+j.priority,
        op?'首工序 '+op.id+' · 需要 '+op.requires.map(a=>a.pool).join('、'):'首工序待核对',
        '投放后按齐套、班次和资源条件派工。'+start+'。'].join('\n')
    })
    if(key==='resize-job')return send(field+number('qty','新的计划总量','',1)+
      '<p>减少计划量前须先处理在制。若剩余数量不再生产，请选短结余量。</p>'+reason,d=>[d.job,+d.qty,d.reason])
    if(key==='reprioritize-job')return send(field+number('priority','新的优先级（越高越优先）','',0,100)+reason,
      d=>[d.job,+d.priority,d.reason])
    if(key==='short-close-job')return preview(field+'<p>短结将退回未耗料并关闭剩余生产任务，保留原计划、已入库数量和未覆盖缺口。</p>'+reason,
      d=>[d.job,d.reason],'job',id=>{
        const j=jobs.find(j=>j.id===id)
        return `${id} · 原需求 ${j.qty} ${j.unit} · 累计入库 ${j.good} · 未覆盖 ${j.uncovered_qty}`
      })
    if(key==='makeup-job')return send(field+input('replacement','新补产单号')+
      number('qty','补产数量',1,1,Math.max(...jobs.map(j=>j.makeup_available_qty)))+
      '<p>补产数量以入库后确认报废、尚未安排补产的件数为限。提交后直接投放。</p>'+reason,
      d=>[d.job,d.replacement.trim(),+d.qty,d.reason])
    const why=['cancel-job','hold-job'].includes(key)
    return send(field+(why?reason:''),d=>why?[d.job,d.reason]:[d.job])
  }
  if(key==='open-repair')return repairPlans(r).length?
    send(input('order','维修单号')+choose('plan','维修计划',repairPlans(r).map(p=>p.id))+
      number('hours','距完修期限小时数',4,1,87600)+reason,d=>[d.order,d.plan,Date.now()+d.hours*3600000,d.reason]):empty()
  if(key.endsWith('-repair')){
    const rows=repairChoices(o,key)
    if(!rows.length)return empty()
    const fields=choose('choice','维修单号 · 合资格执行人',rows.map(r=>r.label))
    const args=d=>{
      const row=rows.find(r=>r.label===d.choice)
      return [row.order,row.actor]
    }
    if(key==='start-repair')return send(fields,args)
    if(key==='finish-repair')return send(fields+input('proof','完修记录'),d=>[...args(d),d.proof])
    const decision='<label>验收结论<select required name="result"><option value="">请选择结论</option><option value="pass">通过并复机</option><option value="fail">退回维修</option></select></label>'
    return preview(fields+decision+reason,d=>[...args(d),d.result,d.reason],'choice',choice=>{
      const t=o.repairs.find(t=>t.id===rows.find(x=>x.label===choice).order)
      return t.physical+' · '+t.reason+'\n维修人 '+t.technician+' · 完修凭据 '+t.evidence+'\n通过后恢复资源，退回后保持停机。'
    })
  }
  const staff=people(org.warehouse)
  if(key==='reconcile'){
    const ids=o.counts.filter(c=>c.phase==='pending').map(c=>c.lot)
    return ids.length?preview(choose('lot','差异批号',ids)+staff+reason,d=>[d.lot,d.actor,d.reason],'lot',id=>{
      const c=o.counts.find(c=>c.lot===id&&c.phase==='pending')
      return '库位 '+c.bin+' · 账面 '+c.book+' → 实盘 '+c.observed+' · 差异 '+(c.delta>0?'+':'')+c.delta+' '+c.unit+'\n确认后账面调整为 '+c.observed+' '+c.unit
    }):empty()
  }
  const rows=o.physical_lots.filter(b=>key==='count-stock'?b.can_count:b.can_move)
  if(!rows.length)return empty()
  if(key==='count-stock')return send(choose('lot','批号',rows.map(b=>b.lot))+staff+
    number('qty','实盘数量','',0,1000000000),d=>{
      const b=rows.find(b=>b.lot===d.lot)
      return [d.lot,b.bin,+d.qty,b.unit,d.actor]
    })
  if(key==='move-stock'){
    const bins=r.model.places.filter(p=>p.kind==='bin'),paths=hierarchy(r.model)
    const choices=rows.flatMap(b=>bins.filter(p=>p.id!==b.bin).map(p=>({
      label:`${b.lot} · ${b.sku} · 整批 ${b.qty} ${b.unit} · ${paths.place(b.bin)} → ${paths.place(p.id)} · ${allocation(b)}`,
      args:[b.lot,b.bin,p.id],qty:b.qty})))
    if(!choices.length)return empty()
    return preview(choose('choice','实物批 · 整批数量 · 来源 → 目标 · 预留归属',choices.map(c=>c.label))+staff+
      '<p>整批移动，包含所有预留份额。移动后保留工单归属。</p>',d=>{
        const c=choices.find(c=>c.label===d.choice)
        return [...c.args,d.actor,c.qty]
      },'choice',label=>label)
  }
}

// Never synthesize a passing reading. The interpreter checks every
// characteristic, the assigned inspector and the current dispatch token.
export function inspectBatch(r,d,lot,detail,specs,{modal,number,choose,command}){
  const token=d[2],employee=r.operations.capabilities.find(c=>c.resource===d[7]).employee
  const readings=r.operations.measurements.filter(m=>m.token===token)
  const missing=specs.find(s=>!readings.some(m=>m.spec===s.id))
  const header=detail+`<p>检验员 ${esc(employee)} · 记录 ${readings.length} / ${specs.length}</p>`
  if(missing)return modal('实测记录 #'+token,header+number('reading',
    `${missing.id} · ${missing.unit}（${missing.lower} – ${missing.upper}）`,'',-2147483648,2147483647),
    '记录读数',x=>command(['measure',token,missing.id,employee,+x.reading,missing.unit]))
  const task=r.tasks.find(t=>t.ticket===token&&t.target===lot.id)
  if(!task)return modal('该检验已更新','请关闭后刷新现场状态。')
  const actions=task.actions
  const values=readings.map(m=>esc(m.spec+' '+m.value+' '+m.unit+' · '+(m.pass?'合格':'超差'))).join('<br>')
  return modal('整批处置 #'+token,header+'<p>'+values+'</p>'+choose('decision','处置',actions.map(x=>phase[x]))+
    input('reason','处置依据'),'确认处置',x=>command(['signal',task.target,task.ticket,actions.find(a=>phase[a]===x.decision),employee,x.reason]))
}
