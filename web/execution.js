import {machineLabel,dispositionOf,orderLabel} from './mom.js'
import {$,esc,clock,svg,seconds} from './ui.js'
import {caseAction,casePage,canRepair,repairCase} from './case-board.js'

export const executionEvents={
  'unit-entered':'单元准入','unit-assigned':'单元关联派工','unit-exited':'单元出站',
  'devices-bound-v1':'绑定设备','devices-rebound':'变更设备绑定','device-frame-v2':'设备回执','device-takeover':'失联自动接管',
  'device-discrepancy':'锁定证据异常','device-survey':'设备独立复读','wip-confirmed':'现场核实在制',
  'cargo-loaded':'装载工件','cargo-delivered':'到站交付','putaway-confirmed':'上架确认',
  accepted:'接单',started:'开工',suspended:'暂停',uncertain:'待核实',reconciled:'已核实',
  'work-completed':'工序完工','inspection-required':'待实测','inspection-assigned':'交接重检',reading:'量测','quality-decision':'检验处置',
  'decision-required':'待审批','recovery-approved':'恢复审批','case-opened':'召回立案',investigated:'调查',
  'case-closed':'解除召回','part-confirmed':'装配确认',removed:'拆件',installed:'安装',rechecked:'复检',
  'unit-scrapped':'单件报废','bind-unit':'登记在制单件','fit-input':'核验实物','prove-program':'核验程序',
  'wip-checked':'在制点数核对','workflow-held':'独立复核暂缓','workflow-routed':'按结果分支','workflow-delegated':'超时转办','operation-applied':'业务动作完成','inspection-expanded':'抽检升级全检','device-program':'设备程序回读','device-idle':'确认未装载','input-confirmed':'登记实耗','processed':'出站待转序','moved-next':'确认转序',
  'inputs-consumed':'工序实耗','scrap-scope':'报废范围','workflow-opened':'启动流程','workflow-advanced':'节点完成',
  'workflow-returned':'返回路线','workflow-verified':'流程复检'
}
export const runLabel={dispatched:'待接单',accepted:'待开工',permitted:'已许可，待设备开工',running:'加工中',paused:'暂停',
  unknown:'待核实',pending:'待审批',inspecting:'待检验'}
const actions={settle:'停机耗料核销',withdraw:'撤回派工',accept:'放行',reject:'首件拒收',rework:'返工',scrap:'报废',transfer:'转机续作',
  resume:'原机续作',restart:'重新加工',reinspect:'交接重检',delay:'最早交接',cost:'最低成本',disruption:'最小扰动'}
const causes={lost:'失联',timeout:'超时',fault:'设备故障',shift:'班次结束',qualification:'证书失效',hold:'作业挂起',recall:'召回隔离',
  maintenance:'保养',absent:'缺勤',completed:'已完成',failed:'已停止',running:'仍在加工'}
const impacts={confirmed:'已确认',possible:'可能涉及',excluded:'当前已排除',insufficient:'证据不足'}
const tabs=[['attempts','执行尝试','Activity'],['quality','实测放行','ClipboardList'],
  ['genealogy','单件谱系','Boxes'],['recovery','恢复决策','GitBranch']]
const span=ms=>ms===false?'—':seconds(ms)+' s'
const format=t=>t===false?'—':t>1e11?new Date(t).toLocaleTimeString():clock(t)
const flag=(text,good)=>`<span class="ex-flag ${good?'ok':'warn'}">${esc(text)}</span>`
const note=text=>`<p class="ex-note">${esc(text)}</p>`
const btn=(title,arg)=>`<button type="button" class="btn" data-act="execution-action" data-arg="${esc(arg)}">${esc(title)}</button>`
const section=(heading,extra,html)=>`<article><h3>${esc(heading)}${extra}</h3>${html}</article>`
const unit=u=>u==='um'?'μm':u
const limits=s=>s.unit==='nm'?[(s.lower/1e6).toFixed(4),(s.upper/1e6).toFixed(4),'mm']:[s.lower,s.upper,unit(s.unit)]
const specLabel=s=>{
  const [a,b,u]=limits(s)
  return `${s.id} v${s.revision} · ${a} – ${b} ${u}`
}
const labels={dispatched:'派工',reported:'报工',interrupted:'原令牌结束',resumed:'续作',rejected:'首件拒收',...executionEvents}
const tokenAt2=new Set(['dispatched','inspection-assigned','reading','quality-decision','rejected','operation-applied','inspection-expanded'])
const tokenAt1=new Set(['reported','interrupted','resumed','accepted','started','suspended','uncertain','reconciled',
  'work-completed','inspection-required','decision-required','recovery-approved'])

export function dispatchToken(event){
  const kind=event?.[0]
  return tokenAt2.has(kind)?event[2]:tokenAt1.has(kind)?event[1]:null
}

function attempts(r,mode){
  const list=new Map(),seek=['history','sim'].includes(mode)
  for(const {event:e,time_ms,seq} of r.events){
    const k=e[0],token=dispatchToken(e)
    if(k==='dispatched'||k==='inspection-assigned')list.set(token,{e,steps:[]})
    const group=list.get(token)
    if(!group)continue
    const detail=k==='reconciled'?[causes[e[2]],e[3],e[4]].join(' · '):k==='uncertain'?causes[e[2]]||e[2]:
      k==='operation-applied'?e[4]+' v'+e[5]+' · '+e[9]:k==='inspection-expanded'?e[3]+' v'+e[4]+' · '+e[5]:
      k==='quality-decision'?actions[e[4]]:k==='recovery-approved'?actions[e[2]]+' · '+e[3]:''
    const title=labels[k]+(detail?' · '+detail:'')
    group.steps.push(`<button type="button" class="${k==='uncertain'?'warn':''}" ${seek?'data-act="evidence-seek" data-arg="'+time_ms+'"':'disabled'}
      title="事件 #${seq}"><small>${format(time_ms)}</small>${esc(title)}</button>`)
    group.last=k
  }
  return [...list.values()].map(({e,steps,last})=>{
    const active=r.runs.find(x=>x.token===e[2])
    const status=active?active.state==='paused'?machineLabel(active.equipment_state):runLabel[active.phase]:labels[last]
    return `<div data-ex-token="${e[2]}">${section('#'+e[2]+'　'+e[3]+' · '+e[4],
      active&&mode==='live'?btn(status,'attempt:'+e[2]):flag(status,!active||active.phase==='running'),
      note(e[10]+' / '+e[1]+' × '+e[6]+'　人员 '+e[7]+'　计划时长 '+span(e[5])+
        (active?.deadline?'　回执截止 '+format(active.deadline):''))+
        `<div class="ex-line">${steps.join('')}</div>`)}</div>`
  }).join('')||section('执行尝试','',note('工单派工后，这里按令牌显示接单、开工、异常核实和完工记录。'))
}

function quality(x,table){
  const disposition=dispositionOf(x)
  return section('实测记录',`<small>${x.measurements.length} 条 · 保留原始读数</small>`,
    table(['令牌 / 批次','特性与规范','实测','判定','处置','量具 / 检验员','凭据','更正来源'],x.measurements.map(m=>[
      '#'+m.token+' / '+m.lot+(m.piece?' · 第 '+m.piece+' 件':''),specLabel({...m,id:m.characteristic}),m.value+' '+unit(m.unit),
      m.pass?'合格':'超差 '+m.failed+' 件',disposition(m),
      m.gauge+' / '+m.inspector,m.reference,m.supersedes==='-'?'—':m.supersedes])))+
    section('质量处置',`<small>按最终读数处置，逐件检验列明不合格件</small>`,
      table(['时刻','作业','令牌','凭据','决定','检验员','依据'],x.decisions.map(d=>[
        format(d.time_ms),d.job,'#'+d.token,d.reference,actions[d.action]+(d.rejected?.length?' · 第 '+d.rejected.join('、')+' 件':' · 整批'),d.actor,d.reason])))
}

let serial=''
function genealogy(x,live,table){
  const u=x.units.find(u=>u.id===serial)||x.units[0],i=x.units.indexOf(u)
  const select=u?`<select aria-label="选择单件" id="ex-unit">${x.units.map((p,i)=>
    `<option value="${i}" ${p===u?'selected':''}>${esc(p.id)}</option>`).join('')}</select>`:''
  const buttons=live&&u&&!u.scrapped?`<div class="fac-actions">
    ${btn('确认安装件','confirm-part:'+i)}${canRepair(x,u)?btn('拆除零件','remove-part:'+i)+btn('更换零件','replace-part:'+i):''}
    ${!x.case_standard&&(u.needs_check||u.holds.length)?btn('登记复检','recheck:'+i)+btn('报废单件','scrap-unit:'+i):''}</div>`:''
  const parts=section('当前装配',select,!u?note('成品赋码后可查看单件的安装位、来源批次和换件记录。'):
    flag(u.scrapped?'已报废':u.held?'已隔离':'已放行',!u.scrapped&&!u.held)+
    note(u.sku+' · '+u.lot+(u.uid?' · 单件号 '+u.uid:'')+' · 装配版本 '+u.revision+(u.needs_check?' · 等待复检':'')+
      (u.holds.length?' · 未结召回 '+u.holds.join('、'):''))+
    table(['安装位','零件','实物号','来源批号','批内序号','上游来源','确认依据'],u.parts.map(p=>[
      p.slot+(p.station?' · '+p.station:''),p.sku,p.uid||'未单独扫码',p.lot,p.ordinal,p.sources.slice(1).join('、')||'—',p.vacant?'已拆除，待补装':p.reference||'FIFO 分配，待确认']))+buttons)
  const changes=u?.history.length?section('更换记录','',
    table(['时刻','版本','位置','拆下','装入','操作员','凭据'],u.history.map(h=>[
      format(h.time_ms),h.revision,h.slot,h.old_lot+(h.old_uid?' · '+h.old_uid:'')+' #'+h.old_ordinal+(h.old_ref?' · '+h.old_ref:''),
      h.new_lot+(h.new_uid?' · '+h.new_uid:'')+' #'+h.new_ordinal,h.actor,h.reference]))):''
  const recalls=section('召回与隔离',live?btn('发起隔离','isolate'):'<small>各召回单独结案</small>',
    table(['编号','来源','原因','涉及单件 / 当前关联','调查凭据','状态'],x.cases.map(c=>[
      c.id,c.source,c.reason,c.impact.map(p=>p.id+' · '+impacts[p.current]).join('、')||c.affected.join('、'),
      c.investigation||'待调查',c.closed===false?(c.pending_checks.length?'待复检 '+c.pending_checks.join('、'):'隔离中'):'已结案 · '+c.release]))+
      (live?x.cases.map((c,i)=>c.closed!==false?'':c.standard?c.tasks.map((t,j)=>btn(`${c.id} · ${t.serial} · ${casePage(x.case_standard,t.stage).title}`,`case-step:${i}/${j}`)).join(''):c.investigation?(c.pending_checks.length?'':btn('结案 '+c.id,'close-case:'+i)):
        btn('调查 '+c.id,'investigate:'+i)).join(''):''))
  const proofRows=(x.proofs||[]).filter(p=>!u||p.lot===u.lot||u.parts.some(part=>part.sources.includes(p.lot)))
  const proofs=proofRows.length?section('制造凭据','',table(['时刻','单件 / 工序','设备 / 操作人','动作','实物或参数','凭据'],
    proofRows.map(p=>[format(p.time_ms),p.uid+' / '+p.step,p.machine+' / '+p.worker,executionEvents[p.kind],
      p.settings?p.code+' v'+p.revision+' · '+p.settings.map(s=>s.id+' '+s.value+' '+s.unit).join('，'):
      p.component?p.station+' · '+p.source+' / '+p.component:p.uid,p.reference]))):''
  const process=u?.process_inputs?.length?section('返工过程用料','',
    table(['物料','来源批','消耗所在生产批','该批实耗','关联范围','凭据'],u.process_inputs.map(p=>[
      p.part,p.source,p.wip,p.batch_qty,p.scope==='unit'?'单件实耗':'该批可能受影响',p.reference]))):''
  return parts+process+proofs+changes+recalls+(u?.rechecks.length?section('复检证据','',
    table(['时刻','召回','版本','特性','读数','量具','人员','凭据','判定'],u.rechecks.map(q=>[
      format(q.time_ms),q.case_id,q.revision,q.characteristic+' v'+q.standard_version,q.value+' '+q.unit,
      q.gauge,q.actor,q.reference,q.pass?'合格':'超差']))):'')
}

function recovery(r,live){
  const unknown=r.runs.filter(t=>t.state==='unknown')
  const pending=unknown.map(t=>section('#'+t.token+'　'+t.step+' · '+t.machine,
    live?btn('核实现场','attempt:'+t.token):flag('待核实',false),
    note((causes[t.cause]||t.cause)+' · '+t.members.join('、')+'　资源保持占用，核实已停止后可比较恢复方案。'))).join('')
  return pending+r.execution.incidents.map(c=>{
    const next=r.events.find(({event:e})=>['dispatched','inspection-assigned'].includes(e[0])&&e[2]>c.token&&c.members.includes(e[1])&&e[3]===c.op)
    const settlement=r.events.find(({event:e})=>e[0]==='kit-settled'&&e[2]===c.token)?.event
    if(settlement)return section(c.op+' · #'+c.token,flag('已核销',true),
      note('工单 '+c.order+' · 原批 '+settlement[1]+' · 退回 '+settlement[4]+' 套 · 损耗 '+settlement[5]+' 套')+
      note('核销人 '+settlement[3]+' · 依据 '+settlement[6]+' · 原令牌已关闭，核销时挂起工单。请核对后继批次和工单状态。'))
    const inspect=c.options.some(o=>o.action==='reinspect')
    const compare=c.options.map(o=>{
      const selected=c.chosen===o.action&&c.target===o.target
      return `<div class="ex-plan ${selected?'chosen':''}">
        <div><b>${esc(actions[o.action])}</b>${selected?flag('已审批',true):!o.feasible?flag('不可用',false):''}</div>
        <strong>${esc(o.target||'无候选设备')}</strong>
        <dl>${[['本工序完工',format(o.finish_ms)],...(o.handoff?[[o.handoff,format(o.handoff_ms)]]:[]),
          ['预计等待',span(o.wait_ms)],['超订单交期',span(o.late_ms)],
          ['成本 / 扰动',o.cost+' / '+o.disruption],['在制批 / 派工',o.wip===false?'—':o.wip+' / '+o.active]]
          .map(([key,value])=>`<dt>${esc(key)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
        <small>${esc(o.reason)}<br>${esc(o.quality)}</small></div>`
    }).join('')
    return section(c.op+' · '+c.machine+'　'+(causes[c.cause]||c.cause),
      c.chosen?flag('已决策',true):live?btn('审批恢复','attempt:'+c.token):flag('待审批',false),
      note('作业 '+c.order+'　'+c.sku+' / '+c.members.join('、')+'　原令牌 #'+c.token+'　核实时刻 '+format(c.time_ms))+
      `<div class="ex-rule">${svg('GitBranch')} ${esc(c.policy)}　${inspect?'待检交接':c.triggered?esc(actions[c.objective]):'未命中策略，仅允许原机续作'}<span>恢复方案推演</span></div>
      <div class="ex-plans">${compare}</div>`+
      (c.chosen?`<div class="ex-result">${svg('CircleCheck')}<b>${esc(actions[c.chosen])} → ${esc(c.target)}</b>
       <span>${format(c.approved_ms)} · ${esc(c.planner)} · ${esc(c.basis)}${c.chosen==='withdraw'?' · 已挂起工单，可退料':next?' · 新令牌 #'+next.event[2]:' · 等待重新派工'}</span></div>`:'')+
      note(inspect?'仅重新分配检验员。原令牌失效，新令牌须重新实测，已完工工序不会重复加工。':
        '推演至该批待实测或入库，交期差按此时刻计算。原机等待采用预计修复时长，实际复机以现场验收为准。'))
  }).join('')||section('恢复决策','',note('出现异常时请先核实现场。核实已停止后，系统按工序策略推演候选方案。'))
}

let selected,context
export function selectUnit(id){serial=id;selected='genealogy';context=null}
// Scenario names are user data. Pick a useful view from the actual evidence,
// including unresolved attempts that never produced a reading.
function initialTab(r){
  const x=r.execution
  if(x.incidents.length||r.runs.some(t=>t.state==='unknown'))return 'recovery'
  if(x.cases.length||x.units.some(u=>u.history.length))return 'genealogy'
  if(r.runs.length||r.events.some(e=>e.event[0]==='uncertain'))return 'attempts'
  if(x.measurements.some(m=>!m.pass||m.supersedes!=='-'))return 'quality'
  return x.units.length?'genealogy':x.decisions.length?'quality':'attempts'
}
export function executionView(el,r,mode,{table}){
  const live=mode==='live', x=r.execution
  const scene=live?'live':mode==='history'?r.sourceRun.scene:$('scene').value
  const summary=$('ex-summary')
  if(summary){
    const demos=Array.from($('scene').options)
    const units=new Map(r.model.parts.map(p=>[p.id,p.unit]))
    const result=r.orders.map(o=>`<div class="ex-job"><b>${esc(o.id)} · ${esc(o.sku)}</b>
      <span>${o.good} / ${o.qty} ${esc(units.get(o.sku))}入库</span>
      <span>交期 ${format(o.due)}　${o.closed===false?'在制':orderLabel(o,r.operations?.jobs.find(j=>j.id===o.id))+' '+format(o.closed)}</span></div>`).join('')
    summary.innerHTML=`<div class="sem-inspector">
      <div>${svg('CircleCheck')} 已核验 ${r.verification.checked} 次派工</div>
      ${note('实测 '+x.measurements.length+' 条 · 质量处置 '+(r.verification.quality??x.decisions.length)+' 次')}
      ${result}
      ${note('页面显示当前场景的仿真结果。选择「运行仿真」可保存回放记录。')}
      ${demos.length>1?`<h4>切换演示场景</h4>${demos.map(o=>`<button type="button" data-ex-demo="${esc(o.value)}"
        aria-current="${o.value===scene}">${esc(o.text)}</button>`).join('')}`:''}
      </div>`
    for(const b of summary.querySelectorAll('[data-ex-demo]'))b.onclick=()=>{
      $('scene').value=b.dataset.exDemo
      $('scene').dispatchEvent(new Event('change'))
    }
  }
  if(context===null)context=scene
  if(context!==scene||!selected){
    context=scene
    selected=initialTab(r)
  }
  function draw(){
    const counts=[r.verification.checked,x.measurements.length,x.units.length,x.incidents.length+r.runs.filter(t=>t.state==='unknown').length]
    el.innerHTML=`<section class="ex-view">
      <nav aria-label="执行与质量">${tabs.map(([id,label,icon],i)=>
        `<button type="button" data-ex-page="${id}" aria-pressed="${id===selected}">${svg(icon)}
        <b>${label}</b><small>${counts[i]}</small></button>`).join('')}</nav>
      <div class="ex-meta">${live?'现场记录':mode==='model'?'仿真预览':'整次记录'} · ${esc(scene==='live'?r.name:scene||r.name)}
      <span>${r.ir.filter(o=>o.control&&o.semantic).length} / ${r.ir.length} 道工序已绑定</span></div>
      ${{attempts:()=>attempts(r,mode),quality:()=>quality(x,table),genealogy:()=>genealogy(x,live,table),recovery:()=>recovery(r,live)}[selected]()}</section>`
    for(const button of el.querySelectorAll('[data-ex-page]'))button.onclick=()=>{selected=button.dataset.exPage;draw()}
    if($('ex-unit'))$('ex-unit').onchange=e=>{serial=x.units[+e.target.value].id;draw()}
  }
  draw()
}

const input=(name,label)=>`<label>${esc(label)}<input name="${name}" required maxlength="100"></label>`
const proof=input('ref','唯一凭据编号')
function options(key,label,items){
  return `<label>${esc(label)}<select required name="${key}">${items.map(([id,text])=>
    `<option value="${esc(id)}">${esc(text)}</option>`).join('')}</select></label>`
}

// The application can own scanning and start, but still depend on an
// earlier UID, component or program receipt from outside the action.
export function needsStationSetup(r,t){
  const owns=k=>t.application?.commands?.includes(k)
  return t.state==='accepted'&&((t.needs_uid&&!owns('bind-unit'))||
    (t.pending_inputs?.length&&!owns('fit-input'))||t.needs_program||
    (!owns('scan-material')&&r.operations?.staged.some(m=>m.token===t.token&&m.policy==='scan'&&!m.scanned)))
}

// Only a committed reading for this very lot may prefill a review.
// The inspector still records the result and decides disposition.
export function executionAction(arg,r,{modal,command,choose,number}){
  const [key,id]=arg.split(':'), token=+id, x=r.execution
  const send=(title,fields,fn)=>modal(title,fields,'确认提交',d=>command(fn(d)))
  const missing=()=>modal('操作已更新','请重新核对当前记录。')
  const reading=spec=>note(specLabel(spec)+' · '+spec.gauge)+number('value','实测值（'+spec.unit+'）','',-2147483648,2147483647)
  if(key==='case-step')return caseAction(x,id,{modal,command,number,input,options,proof,missing})
  if(key==='business'){
    const [ticket,index]=id.split('/')
    const run=r.runs.find(t=>t.token===+ticket),a=run?.application?.actions?.[+index]
    if(!a)return missing()
    const lot=r.wip.find(w=>w.id===run.members[0])
    const staged=(r.operations?.staged||[]).filter(m=>m.token===run.token&&['scan','manual'].includes(m.policy))
    const usage=staged.map(m=>note((m.scanned?'已核对':m.policy==='manual'?'待实耗':'待核对')+' · '+m.sku+' / '+m.source+' × '+m.qty)).join('')
    return send(a.label,note(lot.order+' / '+lot.id+' · '+run.step+' · #'+run.token+' · '+run.machine+' / '+run.worker)+
      (run.station_standard?note('工序标准 · '+run.station_standard.id):'')+usage+note(a.instruction)+
      a.inputs.map((p,i)=>p.type==='positive'?number('v'+i,p.label,'',1,2147483647):input('v'+i,p.label)).join(''),
      d=>['invoke-operation',run.token,a.id,run.worker,...a.inputs.map((p,i)=>p.type==='positive'?+d['v'+i]:d['v'+i])])
  }
  if(key==='workflow'){
    const w=x.workflows.find(w=>w.id===id)
    if(!w||w.state!=='open'||!w.actors.length)return missing()
    const step=w.stages[w.position-1]
    return send(w.workflow+' · '+step.id,note(w.job+' / '+w.lot+' · '+w.reason+' · 返回 '+w.resume)+
      note((w.overdue?'已超时转办 · ':'')+w.active_skill)+options('actor','在岗办理人',w.actors.map(a=>[a,a]))+
      (w.hold_ref?note('上次暂缓凭据 · '+w.hold_ref):'')+
      (step.action==='authorize'?options('result','独立放行决定',[['hold','暂缓，继续锁定'],['release','复核通过，放行']]):
        step.outcomes?.length?options('result','评审结果',step.outcomes.map(x=>[x.result,x.result+' → '+x.target])):
        input('result',step.action==='repair'?'已验收维修单号':'办理结果'))+proof,
      d=>['workflow-step',w.id,w.position,d.actor,d.result,d.ref,...(w.hold_ref?[w.hold_ref]:[])])
  }
  if(key==='move-next'){
    const [exit,lot]=id.split('/')
    const w=r.wip.find(w=>w.exit_token===+exit&&w.id===lot)
    if(!w)return missing()
    const {planner,application}=r.ir.find(o=>o.recipe===w.recipe&&o.op===w.step).control
    const checked=application?.commands.includes('check-output')
    return send('确认转序',note(w.order+' · '+w.id+' · '+w.step+' · '+planner)+
      (checked?input('code','复扫在制条码')+number('qty','实收件数','',1,2147483647):'')+proof,
      d=>['move-next',w.id,w.exit_token,planner,d.ref,...(checked?[d.code,+d.qty]:[])])
  }
  if(['attempt','reading','verify','lost','partial','divert'].includes(key)){
    const t=r.runs.find(t=>t.token===token)
    if(!t)return missing()
    const lot=r.wip.find(w=>w.id===t.members[0])
    const o=r.ir.find(o=>o.recipe===lot.recipe&&o.op===t.step)
    const {standard:s,planner}=o.control, inspector=t.worker
    const title=(t.state==='paused'?machineLabel(t.equipment_state):runLabel[t.phase])+' · #'+token
    const detail=note(t.members.join('、')+' · '+t.step+' × '+t.qty+' · '+t.machine+' / '+t.worker+
      (t.deadline?' · 截止 '+format(t.deadline):''))+
      (t.application?.blocked||[]).map(a=>note(a.label+' · 未满足：'+a.blocked_by.join('、'))).join('')
    if(key==='lost')return send('登记失联',detail+note('将锁定本次派工及其资源，直到完成核实。'),()=>['lost',token])
    if(key==='partial')return send('部分报工',detail+number('qty','已完成数量','',1,t.qty-1),d=>['report',token,+d.qty,0,0])
    if(t.state==='unknown'){
      const c=r.device_cycles?.find(x=>x.token===token)
      if(c?.review){
        const problem=c.review==='missing'?'设备证据缺失':'设备回传 '+c.observed+'，与原件不符'
        const info=detail+note(lot.order+' · '+problem+' · 设备与物料保持占用')
        if(c.review_mode!=='onsite'||!c.survey_ref)return modal('在制已锁定',info+note('缺少独立实证或工艺禁止人工恢复。'))
        const outcome=c.survey_phase==='complete'?'补收已完成的设备回执，仍需现场报工':'原位续作，不重复开工'
        return send('现场核实在制 · #'+token,info+note(c.survey_detail+' · '+c.survey_elapsed/1000+' 秒')+
          note('调度员 '+planner+' · '+outcome)+input('serial','扫描设备实物序号')+input('piece','扫描在制工件号')+
          input('ref','现场核实记录编号'),d=>['confirm-wip',token,t.epoch,planner,d.serial.trim(),d.piece.trim(),c.survey_ref,d.ref.trim()])
      }
      if(t.device_controlled){
        const done=c?.phase==='complete'
        if(!done&&!(c?.phase==='ready'&&c.witness_epoch===t.epoch))
          return modal('等待本次设备复核',detail+note('须由设备确认未装载、原件在位或已完成，不能手动推断。'))
        return send(done?'确认设备完成':'确认原位续作',detail+note(c.piece+' · '+c.ref)+proof,
          d=>['verify',token,done?'completed':'running',planner,d.ref])
      }
      const outcomes=t.previous==='inspecting'?['completed','failed']:['running','completed','failed']
      return send('核实现场状态',detail+note((causes[t.cause]||t.cause)+' · 核实人 '+planner)+
        (t.previous==='inspecting'?note('工序已完工。确认检验已停止后，可交接给合格检验员重新实测。'):'')+
        options('outcome','核实结果',outcomes.map(k=>[k,causes[k]]))+proof,d=>['verify',token,d.outcome,planner,d.ref])
    }
    if(t.state==='pending'){
      const plans=x.incidents.find(c=>c.token===token).options.filter(p=>p.feasible)
      if(!plans.length)return modal('暂无可行方案',detail+note('请核对隔离、设备、人员和班次，恢复必要资源后再审批。'))
      return send('审批恢复方案',detail+note('审批人 '+planner+' · 提交时将重新核验联合资源。')+
        options('plan',t.previous==='inspecting'?'重检人（须重新实测）':'方案 / 预计工序完工',
          plans.map((p,i)=>[i,actions[p.action]+' · '+p.target+(p.action==='reinspect'?'':' / '+format(p.finish_ms))]))+proof,
        d=>['approve-recovery',token,plans[d.plan].action,plans[d.plan].target,planner,d.ref])
    }
    const owns=k=>t.application?.commands?.includes(k)
    const lost=btn('登记失联','lost:'+token)+(t.state==='accepted'&&!owns('divert')&&o.hooks?.some(h=>h.event==='divert')?btn('转线外复核','divert:'+token):'')
    const offers=t.application?.actions||[]
    if(key==='attempt'&&offers.length&&!needsStationSetup(r,t)){
      if(offers.length===1)return executionAction('business:'+token+'/0',r,{modal,command,choose,number})
      return modal(t.application.id,detail+offers.map((a,i)=>btn(a.label,'business:'+token+'/'+i)).join('')+lost)
    }
    if(t.state==='accepted'){
      if(key==='divert'&&owns('divert'))return modal(t.application.id,note('请使用绑定的业务动作。'))
      if(key==='divert')return send('转线外复核',detail+input('reason','离线原因')+proof,
        d=>['divert',token,t.worker,d.reason,d.ref])
      const extras=lost
      if(t.needs_uid&&!owns('bind-unit'))return send('登记在制单件',detail+input('uid',t.needs_uid)+proof+extras,
        d=>['bind-unit',token,d.uid,t.worker,d.ref])
      const slot=t.pending_inputs?.[0]
      if(slot&&!owns('fit-input'))return send('核验安装件 · '+slot.sku,detail+note('安装位 '+slot.slot+' · 站位 '+slot.station)+
        input('station','扫描站位')+input('source','扫描来源批号')+input('uid','扫描实物号')+proof+extras,
        d=>['fit-input',token,slot.slot,d.station,d.source,d.uid,t.worker,d.ref])
      const program=t.needs_program
      if(program?.device_required)return modal('等待设备程序回读',detail+note(program.code+' v'+program.revision)+lost)
      if(program)return send('登记人工核验',detail+input('machine','实际设备')+input('code','实际程序号')+
        number('revision','实际版次','',1,2147483647)+program.settings.map((p,i)=>
          number('setting'+i,p.id+' · '+p.unit,'',p.lower,p.upper)).join('')+proof+extras,
        d=>['prove-program',token,d.machine,d.code,+d.revision,d.ref,
          ...program.settings.flatMap((p,i)=>[p.id,+d['setting'+i],p.unit])])
      const stages=r.operations?.staged.filter(s=>s.token===token&&s.policy==='scan'&&!s.scanned)
      if(stages?.length&&!owns('scan-material'))return modal('待扫码投料 · #'+token,detail+
        note(stages.map(s=>s.sku+' × '+s.qty+' · '+s.source).join('，'))+
        note('请在制造运营的库存管理中扫码，全部核对完成后才能开工。')+lost)
    }
    if(t.state==='inspecting'){
      const entries=x.measurements.filter(m=>m.token===token),m=entries.at(-1)
      const task=r.tasks.find(t=>t.ticket===token)
      const c=o.control, progress=t.inspection, mode=progress?.sampling||c.sampling, byPiece=mode!=='batch', specs=c.standards
      const current=new Map(entries.map(m=>[m.characteristic+'#'+m.piece,m]))
      const amount=progress?.required??(mode==='all'?t.qty:byPiece?Math.min(t.qty,c.count):1)
      if(!task||key==='reading'){
        const choices=specs.map((spec,i)=>[i,specLabel(spec)])
        const device=spec=>r.device_cycles?.findLast(x=>x.lot===lot.id&&x.job===lot.order&&
          x.phase==='complete'&&x.metric===spec.id&&x.unit===spec.unit)
        const extra=progress?.expanded_by?note(progress.rule+' v'+progress.revision+' · 已升级全检 · 待测 '+progress.remaining+' 项')+
          progress.remaining_checks.map(x=>note(x.characteristic+' · 待检件号 '+(x.pieces.join('、')||'已完成'))).join(''):''
        const form=detail+extra+note('检验员 '+inspector+' · 已登记 '+current.size+' / '+(amount*specs.length)+' 项')+
          (specs.length>1?options('which','检验特性',choices):'')+
          (byPiece?number('piece','在制件序号',progress?.remaining_checks[0]?.pieces[0]||1,1,t.qty):'')+
          '<div id="measurement-current"></div>'+number('value','实测值（'+s.unit+'）','',-2147483648,2147483647)+number('failed','超差件数','',0,byPiece?1:t.qty)+proof+lost
        const prior=(i,p)=>current.get(specs[+i||0].id+'#'+(+p||0))
        send(task?'更正读数':'登记实测',form,d=>{
          const spec=specs[+d.which||0],old=prior(d.which,d.piece)
          return ['reading',token,spec.id,spec.revision,device(spec)?.value??+d.value,spec.unit,spec.gauge,inspector,
            +d.failed,d.ref,old?.reference||'-',...(byPiece?[+d.piece]:[])]
        })
        const controls=$('modal-form').elements
        const update=()=>{
          const i=controls.which?.value||0,prev=prior(i,controls.piece?.value)
          $('measurement-current').textContent=specLabel(specs[i])+' · '+specs[i].gauge+
            (prev?' · 更正 '+prev.reference+'（原值 '+prev.value+'）':' · 首次实测')
          const measured=device(specs[i])
          const inMM=measured?.unit==='nm'
          controls.value.readOnly=!!measured
          controls.value.step=inMM?'any':'1'
          if(measured){
            controls.value.value=inMM?(measured.value/1e6).toFixed(4):measured.value
            const receipts=r.device_cycles.filter(x=>x.lot===lot.id&&x.piece===measured.piece&&x.phase==='complete')
            $('measurement-current').textContent+=' · 工件 '+measured.piece+'　'+receipts.map(x=>x.machine+' '+x.detail).join('　/　')
          }else if(controls.value.dataset.linked)controls.value.value=''
          controls.value.dataset.linked=measured?'yes':''
          controls.value.closest('label').firstChild.textContent=inMM?'设备实测值（mm，已锁定）':'实测值（'+specs[i].unit+'）'
        }
        for(const k of ['which','piece'])if(controls[k])controls[k].oninput=update
        update()
        return
      }
      const failures=[...current.values()].filter(x=>!x.pass)
      const status=!failures.length?'全部合格':byPiece?
        (mode==='sample'&&amount<t.qty?'抽样超差，整批处置':'超差件序号 '+[...new Set(failures.map(m=>m.piece))].join('、')):
        '超差 '+(failures.length>1?t.qty:failures[0].failed)+' 件'
      return send('检验处置',detail+note(m.reference+' · '+current.size+' 项 · '+status)+
        options('result','处置意见',task.actions.map(a=>[a,actions[a]]))+input('reason','处置依据')+
        btn('更正读数','reading:'+token)+lost,d=>['signal',lot.id,token,d.result,inspector,d.reason,m.reference])
    }
    const steps={dispatched:[['ack','接单']],accepted:[['begin-work','确认开工']],
      paused:[['continue-work','继续加工']],running:[['finish-work',s?'完成加工，转入待检':'整批完工'],['suspend','内部暂停（Held）'],['external','外部等待（Suspended）']]}
    const pending=t.visits?.filter(v=>v.done<v.required)||[]
    if(owns({dispatched:'ack',accepted:'begin-work',running:'finish-work'}[t.state]))
      return modal(t.application.id,detail+note('当前没有满足业务规则的操作，请核对工位条件。')+lost)
    const bound=t.device_controlled
    const cycle=r.device_cycles?.find(x=>x.token===token)
    if(bound&&t.state==='accepted'&&cycle?.phase!=='queued')return modal('等待设备排队回执',detail+lost)
    if(t.phase==='permitted')return modal('已许可，等待设备实际开工',detail+lost)
    const manual=r.operations?.staged.find(m=>m.token===token&&m.policy==='manual')
    if(t.state==='running'&&manual)return send('登记实际消耗',detail+note(manual.lot+' · '+manual.sku+' · 待耗 '+manual.qty)+
      input('source','扫描来源批号')+number('qty','实际数量','',1,manual.qty)+proof+lost,
      d=>['consume-input',token,manual.lot,d.source,+d.qty,t.worker,d.ref])
    if(t.state==='running'&&bound){
      const proof=r.device_cycles.find(x=>x.token===token)
      const facts=detail+note(proof?.detail||'等待设备回执')
      if(proof?.phase!=='complete')return modal('设备尚未完工',facts)
      return send('核对设备回执并报工',facts+note('工件 '+proof.piece+' · 已释放 · '+seconds(proof.elapsed_ms)+' 秒（设备计时）'),()=>['finish-work',token])
    }
    const evidence=t.state==='running'?pending.map(v=>note(v.lot+' · 单件完工 '+v.done+' / '+v.required)).join('')+
      (pending.length?`<button class="btn" type="button" data-act="record-unit" data-arg="${token}">登记单件事件</button>`:'')+
      (t.awaiting_release?`<button class="btn" type="button" data-act="release-resource" data-arg="${token}">确认设备释放</button>`:''):''
    if(pending.length||(t.awaiting_release&&!t.independent))steps.running=[['','尚缺完工凭据。如需暂停，请选择原因'],...steps.running.slice(1)]
    const partial=t.state==='running'&&!s&&t.qty>1&&o.kind!=='heat'&&!o.batch&&o.visit!=='unit'&&!['signal','independent'].includes(o.release)?btn('部分报工','partial:'+token):''
    return send(title,detail+evidence+options('step','现场回执',steps[t.state])+partial+lost,d=>['suspend','external'].includes(d.step)?['suspend',token,d.step==='external'?'external':'internal']:[d.step,token])
  }
  const {inspector,recheck:s}=r.ir.find(o=>o.control).control
  const u=x.units[+id],c=x.cases[+id]
  if(key==='isolate'){
    const sources=[...new Set([...r.stock.map(b=>b.lot),...r.wip.flatMap(w=>[w.id,w.uid,...(w.material_ids||[]),...(w.components||[])]),
      ...x.units.filter(p=>!p.scrapped).flatMap(p=>[p.id,p.uid,...p.parts.flatMap(a=>a.components||[])])].filter(Boolean))]
    if(!sources.length)return missing()
    return send('发起召回与隔离',input('case','召回编号')+choose('source','来源批号或单件',sources,u?.id)+input('reason','隔离原因'),
      d=>['isolate',d.case,d.source,d.reason])
  }
  if(key==='investigate'||key==='close-case')return send(key==='investigate'?'登记调查':'确认结案',
    note(c.id+' · '+c.source+' · 检验员 '+inspector)+proof,d=>[key,c.id,inspector,d.ref])
  if(!u)return missing()
  const detail=note(u.id+' · 装配版本 '+u.revision),actor=note('检验员 '+inspector)
  if(key==='scrap-unit')return send('报废隔离单件',detail+actor+note('提交后扣减库存，无法撤回。')+proof,d=>[key,u.id,inspector,d.ref])
  if(key==='recheck'){
    if(u.parts.some(p=>p.vacant))return modal('等待补装',note('空安装位补装完成后才能复检。'))
    const ids=u.holds.filter(id=>x.cases.find(c=>c.id===id)?.investigation)
    if(u.needs_check)ids.push('-')
    if(!ids.length)return modal('复检',note('请先登记召回调查。'))
    return send('登记复检',detail+actor+choose('case','关联召回（- 表示独立复检）',ids)+reading(s)+proof,
      d=>[key,u.id,d.case,s.id,s.revision,+d.value,s.unit,s.gauge,inspector,d.ref])
  }
  const slots=u.parts.filter(p=>key==='replace-part'||(!p.vacant&&(key==='remove-part'||!p.reference)))
  if(!slots.length)return modal('确认安装件',note('当前没有待确认的安装位。'))
  const slot=options('slot','安装位',slots.map(p=>[p.slot,p.slot+' · '+p.sku+' / '+p.lot]))
  const permit=x.case_standard&&repairCase(x,u),stamp=permit?[permit.id,permit.prior,u.revision]:[]
  if(x.case_standard&&!permit&&['remove-part','replace-part'].includes(key))return missing()
  const worker=permit?note(`返工单 ${permit.id} · ${permit.prior} · ${x.case_standard.worker}`):input('actor','装配人员资源编号')
  if(key==='remove-part')return send('拆除零件',detail+slot+worker+proof+
    note('拆下件不会自动退回库存。成品须补装并复检。'),d=>[key,u.id,+d.slot,permit?x.case_standard.worker:d.actor,d.ref,...stamp])
  if(key==='confirm-part')return send('确认安装件',detail+slot+input('lot','扫描批号')+number('ordinal','扫描批内序号','',1)+proof,
    d=>[key,u.id,+d.slot,d.lot,+d.ordinal,d.ref])
  if(key==='replace-part'){
    const form=send('更换零件',detail+slot+input('lot','备件批号')+'<div id="replacement-id"></div>'+
      worker+proof+note('将消耗一件备件并隔离成品，复检通过后方可放行。'),
      d=>[key,u.id,+d.slot,d.lot,permit?x.case_standard.worker:d.actor,d.ref,...(d.uid?[d.station,d.uid]:[]),...stamp])
    const update=()=>{
      const p=slots.find(p=>p.slot===+form.elements.slot.value)
      $('replacement-id').innerHTML=p?.uid?input('station','核对站位')+input('uid','备件实物号'):''
    }
    form.elements.slot.onchange=update
    update()
    return form
  }
}
