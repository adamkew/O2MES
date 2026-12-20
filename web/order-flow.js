import {esc} from './ui.js'
import {jobPhase} from './operations.js'
import registry from '../adapters/operations.json'

// The work order links the four workspaces. Resolve tasks against the same
// status used to render station actions. No second set of execution commands.
export function dispatchOwner(r,t){
  const lot=r.wip.find(l=>l.id===t.members[0])
  const control=r.ir?.find(o=>o.recipe===lot?.recipe&&o.op===t.step)?.control
  const inspection=t.state==='inspecting'||(control?.standard&&t.worker===control.inspector)||
    (!r.execution&&r.model.operations[0]?.specifications.some(s=>s.recipe===lot?.recipe&&s.step===t.step))
  return ['pending','unknown'].includes(t.state)?'planner':inspection?'inspector':'operator'
}
export function orderFollow(r,role,area,project,readOnly){
  const {jobs}=r.operations
  if(!jobs.length)return ''
  const wanted=new URLSearchParams(location.search).get('job')
  const job=jobs.find(j=>j.id===wanted)||jobs.find(j=>['running','waiting','scheduled','held'].includes(j.phase))||jobs.at(-1)
  const trace='/?project='+encodeURIComponent(project)+'&product=runtime&job='+encodeURIComponent(job.id)
  const lots=r.wip.filter(w=>w.order===job.id)
  const runs=r.runs.filter(t=>lots.some(l=>t.members.includes(l.id)))
  const flows=(r.execution?.workflows||[]).filter(x=>x.job===job.id&&x.state==='open')
  const serials=(r.trace||[]).filter(x=>x.order===job.id).flatMap(x=>x.serials)
  const readOnlyRole=readOnly||!registry.roles[role].commands.length
  const work=[]
  function line(text,owner,task='',arg='',sku=''){
    const destination=owner==='inspector'?'quality':owner==='warehouse'?'inventory':owner==='maintenance'?'maintenance':owner===role&&task==='execution-action'?area:'production'
    const who=registry.roles[owner]?.name||''
    const here=role===owner&&area===destination
    const action=readOnlyRole||!owner||(here&&!task)?esc(who):
      `<button type="button" class="btn" data-follow-role="${owner}" data-destination="${destination}"
        data-follow-action="${task}" data-key="${esc(arg)}" data-sku="${esc(sku)}">${here?'办理':'转到'+who}</button>`
    work.push(`<li><span>${esc(text)}</span>${action}</li>`)
  }
  if(job.phase==='scheduled')line('计划已登记，待核对数量和工艺后投放','leader','ops-task','release-job')
  if(job.phase==='held')line('工单已挂起，核对恢复条件','leader','ops-task','resume-job')
  for(const w of flows){
    const stage=w.stages[w.position-1]
    line(w.lot+' · '+w.workflow+' / '+stage.id+' · '+stage.skill+' · '+(w.actors.join('、')||'等待在岗人员'),
      w.actors.length?role:null,'execution-action','workflow:'+w.id)
  }
  for(const t of runs){
    const step=t.state==='accepted'?
      (t.needs_uid?'登记在制单件':t.pending_inputs?.length?'核验安装件 '+t.pending_inputs[0].station:
        t.needs_program?'核验程序 '+t.needs_program.code:'确认开工'):
      ({dispatched:'接单',paused:'恢复加工',running:'报工',inspecting:'检验与处置',unknown:'核实现场',pending:'恢复审批'})[t.state]
    line('#'+t.token+' · '+t.step+' · '+(t.machine||t.worker)+' · '+(step||t.state),dispatchOwner(r,t),'dispatch-info',t.token)
  }
  const gaps=new Map()
  for(const w of lots){
    if(runs.some(t=>t.members.includes(w.id))||flows.some(f=>f.lot===w.id))continue
    if(w.rejection){line(`${w.id} · 首件拒收 #${w.rejection}，待整改后复测`,'planner');continue}
    if(w.reason==='first'){line(`${w.id} · 等待首件放行`,null);continue}
    if(w.kit_standard&&['prepare','delivery','returning'].includes(w.reason)){
      const action={prepare:'待备料',delivery:'待送达',returning:'待退清余料'}[w.reason]
      line(`${w.id} · ${w.step} · ${action} → ${w.kit_standard.point}`,'warehouse');continue
    }
    for(const m of w.missing){
      const p=r.model.parts.find(x=>x.id===m.sku)
      if(p?.kind==='buy')gaps.set(m.sku,p)
    }
    if(!w.missing.length&&job.phase!=='held')line(w.id+' · '+w.step+' · '+(w.detail||'等待派工'),w.reason==='offline'?'maintenance':null)
  }
  for(const [sku,p] of gaps){
    const shortage=r.operations.material_gaps?.find(g=>g.sku===sku)
    line(p.label+'（'+sku+'）待到料'+(shortage?.short?' · 全厂缺 '+shortage.short+' '+p.unit:''),'warehouse','receive','',sku)
  }
  if(job.held_qty||job.scrapped_qty)line('隔离 '+job.held_qty+' · 报废 '+job.scrapped_qty+' · 未覆盖 '+job.uncovered_qty,'inspector')
  if(!work.length)line(jobPhase(job)+(serials.length?' · 入库序列号 '+serials.slice(0,4).join('、')+(serials.length>4?' 等':''):''),null)
  const route=r.model.recipes.find(p=>p.id===job.recipe)
  return `<section class="order-follow" data-job="${esc(job.id)}">
    <header><label>跟踪工单 <select id="ops-job">${jobs.map(x=>`<option value="${esc(x.id)}" ${x===job?'selected':''}>${esc(x.id+' · '+x.part+' · '+jobPhase(x))}</option>`).join('')}</select></label>
    <b>${esc(job.recipe)} · 计划 ${job.qty} ${esc(job.unit)} · 已入库 ${job.good} · 净可交 ${job.deliverable_qty}</b>
    <a href="${esc(trace)}">查看工单履历 ↗</a></header>
    <small>${esc(route?.steps.map(x=>x.id).join(' → ')||job.part)}　·　实耗 ${job.material_actuals.filter(x=>x.action==='consumed').length} 笔　·　检验 ${job.measurements.length} 条</small>
    <ul>${work.slice(0,4).join('')}</ul>
    ${work.length>4?'<details><summary>其余 '+(work.length-4)+' 项</summary><ul>'+work.slice(4).join('')+'</ul></details>':''}</section>`
}
