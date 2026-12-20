import {receiptView} from './actions.js'
import registry from '../adapters/operations.json'
import {esc,svg} from './ui.js'
import {operationsView} from './operations.js'
import {dispatchOwner,orderFollow} from './order-flow.js'
import {needsStationSetup} from './execution.js'
import {casePage,canRepair,decisions} from './case-board.js'
import {projectId,workspace} from './projects.js'
import './products.css'

// The local engineering console can rehearse all stations. Only the gateway
// resolves an authenticated actor and checks ownership of a dispatch.
const {roles,areas,orderChanges}=registry
const query=new URLSearchParams(location.search)
let role=Object.hasOwn(roles,query.get('role'))?query.get('role'):null
let area=Object.hasOwn(areas,query.get('area'))?query.get('area'):roles[role]?.areas[0]||'production'
if(!roles[role]?.areas.includes(area))role=areas[area].home
export function switchRole(id){
  if(!Object.hasOwn(roles,id))return
  role=id
  if(!roles[id].areas.includes(area))area=roles[id].areas[0]
}
export function switchArea(id){
  if(!Object.hasOwn(areas,id))return
  area=id
  if(!roles[role].areas.includes(id))role=areas[id].home
}

const icons={production:'Workflow',quality:'CircleCheck',inventory:'Boxes',maintenance:'SlidersHorizontal'}
const handoff=(id,token='')=>`<button type="button" class="btn" data-ops-role="${id}" data-focus-token="${esc(token)}">切换到${roles[id].name}</button>`

function resources(r,task,card){
  const permitted=roles[role].commands
  const items=[]
  for(const c of r.operations.capabilities){
    const index=r.model.assets.findIndex(x=>x.id===c.resource)
    if(index<0)continue
    const keys=c.status==='offline'?(c.can_restore?['restore']:[]):c.employee?['absent']:['fault','maintenance']
    const commands=keys.filter(k=>permitted.includes(k))
    if(commands.length)items.push({index,label:c.resource+' · '+c.pool,commands})
  }
  if(!items.length)return ''
  return `<details class="ops-resources"><summary>人员与设备状态登记 · ${items.length} 项</summary>
    <label for="resource-pick">先选择受影响的资源</label>
    <select id="resource-pick"><option value="">请选择设备或人员</option>${items.map(x=>'<option value="'+x.index+'">'+esc(x.label)+'</option>').join('')}</select>
    ${items.map(x=>`<div hidden data-resource-actions="${x.index}">${card(x.label,'提交后影响当前工单的资源分配。',x.commands.map(k=>task('outage',registry.actions[k].label,k+'-'+x.index)).join(''))}</div>`).join('')}</details>`
}
function assigned(r,task,card,dispatch){
  const work=[]
  const transfers=new Set()
  if(area===roles[role].areas[0]&&r.execution?.app_starts?.length){
    for(const [i,t] of r.execution.app_starts.entries())if(t.role===role){
      const app=r.model.businessApps.find(a=>a.id===t.application)
      work.push(card(`${app.title} · ${app.objects[0].label}`,`${t.task} · ${t.blocked||t.actors.join('、')}`,
        t.blocked?'':task('app-step',t.label,`start/${i}/${role}`)))
    }
    for(const [i,d] of r.execution.documents.entries()){
      const offers=d.actions.filter(t=>t.role===role)
      if(offers.length)work.push(card(`${d.title} · ${d.id}`,`${d.job} / ${d.state} · ${offers.map(t=>t.blocked||t.label).join('、')}`,
        task('app-step',d.page.title,`work/${i}/${role}`)))
    }
    const accessible=r.model.businessApps.filter(a=>a.tasks.some(t=>t.role===role))
    const records=r.execution.documents.flatMap((d,i)=>accessible.some(a=>a.id===d.application)?[task('app-step',`${d.id} · ${d.state}`,`view/${i}/${role}`)]:[])
    if(records.length)work.push(`<details class="ops-resources"><summary>业务单据查询 · ${records.length} 张</summary>${records.join('')}</details>`)
  }
  for(const w of r.execution?.workflows||[]){
    if(w.state!=='open'||!roles[role].commands.length)continue
    const node=w.stages[w.position-1]
    const where=w.job+' / '+w.lot+' · '+w.reason+' · 返回 '+w.resume+(w.hold_ref?' · 暂缓 '+w.hold_ref:'')
    work.push(card(w.workflow+' · '+node.id,where+' · '+(w.overdue?'超时转办 ':'')+(w.active_skill||node.skill)+' · '+(w.actors.join('、')||'等待合格人员在岗'),
      w.actors.length?task('execution-action','办理节点','workflow:'+w.id):''))
  }
  for(const t of r.runs){
    const lot=r.wip.find(l=>l.id===t.members[0])
    const owner=dispatchOwner(r,t),recovery=owner==='planner'
    if(role===owner&&area===(owner==='inspector'?'quality':'production')){
      const actions=t.application?.actions||[]
      if(actions.length&&!needsStationSetup(r,t))work.push(card(lot.order+' · '+t.application.id,actions.map(a=>a.instruction).join(' / '),
        actions.map((a,i)=>task('execution-action',a.label,'business:'+t.token+'/'+i)).join('')+
        task('execution-action','登记失联','lost:'+t.token)))
      else work.push(dispatch(t))
    }
    else if(area==='production'&&['leader','operator','planner'].includes(role)&&role!==owner&&!transfers.has(recovery?owner+t.token:owner)){
      transfers.add(recovery?owner+t.token:owner)
      work.push(card(lot?.order+' · '+t.step,'已派工 #'+t.token+'，由'+roles[owner].name+'继续处理。',handoff(owner,t.token)))
    }
  }
  if(role==='operator'&&area==='production'){
    for(const t of r.pending_releases||[])work.push(card(t.machine,'工序已报工，等待设备释放。',task('release-resource','确认设备释放',t.token)))
  }
  if(area==='production')r.wip.forEach((w,i)=>{
    const actions=[]
    if(role==='planner'){
      w.constraints?.forEach((e,j)=>{
        if(e.policy==='hold'&&e.status==='expired')actions.push(task('clear-wait','复核 '+e.target,i+'-'+j))
      })
      if(w.phase==='processed')actions.push(task('execution-action','确认转序','move-next:'+w.exit_token+'/'+w.id))
      if(w.reason==='choice')actions.push(task('choose-step','登记执行决定',i))
    }
    if(role==='planner'&&w.rejection)actions.push(task('ops-task','确认首件整改','correct-first'))
    if(role==='operator'&&w.phase==='held'&&!w.rejection)actions.push(task('correct','整改复检',w.id))
    if(['leader','planner'].includes(role)&&w.phase==='waiting'&&w.issued==='no'&&!w.remaining&&w.qty>1)
      actions.push(task('split','拆批',w.id))
    if(actions.length)work.push(card(w.order+' · '+w.id,w.step+' × '+w.qty,actions.join('')))
  })
  if(area==='inventory'&&role==='warehouse')work.push(card('收货','登记批号、物料、数量和有效期。',task('receive','登记到料')))
  if(r.execution?.case_standard&&area===(role==='inspector'?'quality':'production')){
    r.execution.cases.forEach((c,i)=>(c.tasks||[]).forEach((t,j)=>{
      if(t.role!==role)return
      const p=casePage(r.execution.case_standard,t.stage)
      work.push(card(`${c.id} · ${t.serial} · ${p.title}`,`${t.actor} · ${c.reason} · ${decisions[t.proposal]||p.instruction}`,
        task('execution-action',p.title,`case-step:${i}/${j}`)))
    }))
  }
  if(r.execution&&area==='quality'&&role==='inspector'){
    r.execution.cases.forEach((c,i)=>{
      if(c.closed!==false||c.standard)return
      const step=!c.investigation?'investigate':!c.pending_checks.length?'close-case':''
      work.push(card(c.id+' · '+c.source,c.reason+(c.pending_checks.length?' · 待检 '+c.pending_checks.join('、'):''),
        step?task('execution-action',step==='investigate'?'登记调查':'确认结案',step+':'+i):''))
    })
  }
  if(r.execution&&((area==='production'&&role==='operator')||(area==='quality'&&role==='inspector'))){
    const records=[]
    r.execution.units.forEach((u,i)=>{
      if(u.scrapped)return
      const offer=(name,text)=>task('execution-action',text,name+':'+i)
      const pending=u.needs_check||u.holds.length
      const actions=role==='operator'?
        (u.parts.some(p=>!p.vacant&&!p.reference)?offer('confirm-part','确认安装件'):'')+
        (canRepair(r.execution,u)?(u.parts.some(p=>!p.vacant)?offer('remove-part','拆件'):'')+(u.parts.length?offer('replace-part','换件 / 补装'):''):''):
        pending&&!r.execution.case_standard?((u.needs_check||u.holds.some(id=>r.execution.cases.some(c=>c.id===id&&c.investigation)))?
          offer('recheck','登记复检'):'')+offer('scrap-unit','报废单件'):''
      if(actions)records.push(card(u.order+' · '+u.id+(u.uid?' / '+u.uid:''),u.sku+' · 装配版次 '+u.revision+
        (pending?' · 隔离中':' · 可交付')+' · '+u.parts.map(p=>p.sku+' / '+(p.uid||p.lot)).join('，'),actions))
    })
    if(records.length)work.push(role==='operator'?'<details class="ops-resources"><summary>装配确认与换件 · '+records.length+' 件</summary>'+records.join('')+'</details>':records.join(''))
  }
  if(area==='quality'&&role==='inspector')work.push(card('批次追溯','核对来源批和受影响的在制品、成品。',task('recall','召回与隔离')))
  if(role==='planner'&&area==='production'&&r.operations.jobs.some(j=>j.phase==='scheduled'))
    work.push(card('计划已接收','班组长核对作业数量和工艺后投放。',handoff('leader')))
  if(role==='inspector'&&area==='quality'&&!r.runs.length){
    const closed=r.operations.jobs.filter(j=>j.phase==='completed')
    if(closed.length)work.push(card('已完成 '+closed.length+' 张工单','查看派工、实测、入库和序列号。',task('desk','核对工单履历','runtime')))
  }
  if(area==='production'&&role==='operator'&&!work.length){
    if(!r.operations.jobs.length)work.push(card('等待作业计划','由计划员新建或接收工单，再由班组长投放到生产。',handoff('planner')))
    else work.push('<p class="desk-empty">暂无工位任务。满足齐套、在班和设备条件后，可在这里接单、开工和报工。</p>')
  }
  if(area==='production'&&role==='operator'&&r.operations.staged.some(x=>x.policy==='scan'&&!x.scanned&&x.token))
    work.push(card('核对来源批号','扫码确认物料后再开工。',task('ops-task','扫码投料','scan-material')))
  if(area==='quality'&&role==='operator')
    work.push(card('质量交接','检验读数与处置由质检员登记。',handoff('inspector')))
  if(area==='maintenance'&&role==='maintenance'&&r.operations.repairs.some(t=>t.phase==='review'))
    work.push(card('等待独立验收','须由具备验收资格且未参与本次维修的人员签署。',handoff('inspector')))
  if(area==='maintenance'||(area==='production'&&role==='leader'))work.push(resources(r,task,card))
  if(area==='production'&&role==='planner'&&!r.operations.jobs.length)
    work.push('<p class="desk-empty">暂无工单。请先确认主工艺、数量和交期。</p>')
  return work.join('')
}

function management(r,detailed){
  const {delivery:d,indicators:i,jobs}=r.operations
  if(!d)return '<p>未采集交付数据</p>'
  const total=d.commitments
  const coverage=total?'净可交达标 '+d.covered+' / '+total+' 单 · 未覆盖 '+(total-d.covered)+' 单':'暂无有效原单 · 达成率不适用'
  const facts={...i,delivery:d}
  const attention=registry.attention.filter(([group,key])=>facts[group][key]>0)
  const alerts=attention.map(([group,key,label,owner])=>`<li>${label} <b>${facts[group][key]}</b> · ${roles[owner].name}</li>`)
  const issues=detailed?jobs.filter(j=>j.phase!=='cancelled'&&j.uncovered_qty>0).map(j=>{
    const lot=r.wip.find(w=>w.order===j.id)
    const run=r.runs.find(t=>t.members.includes(lot?.id))
    const why=d.as_of_ms>j.due?'交期已过':j.phase==='scheduled'?'待投放':j.phase==='held'?'挂起':lot?.missing.length?'缺料':run?.state==='unknown'?'待核实':'待完成'
    const owner=why==='缺料'?'warehouse':why==='待投放'||why==='挂起'?'leader':why==='待完成'?'operator':'planner'
    const href='/?project='+encodeURIComponent(projectId)+'&product=runtime&job='+encodeURIComponent(j.id)
    return `<a href="${esc(href)}" class="read-job">${esc(j.id)} · ${why} · 缺 ${j.uncovered_qty} ${esc(j.unit)} · ${roles[owner].name}　查看履历 ↗</a>`
  }):[]
  return `<section class="delivery" data-alerts="${attention.length}" data-as-of="${d.as_of_ms}">
    <small>本生产日志累计 · 截至事件 #${r.seq} · 扣除撤单，补产计入原单</small>
    <h3>${coverage}</h3>
    ${total?'<progress aria-label="净可交达标" max="'+total+'" value="'+d.covered+'"></progress>':''}
    ${alerts.length?'<ul>'+alerts.join('')+'</ul>':'<p>该事件时点暂无待处理预警。</p>'}
    <small>${i.quality.readings?'累计超差 '+i.quality.out_of_spec+' / '+i.quality.readings+' 次读数':'尚未采集实测'} · 未设置班次目标，不计算班次达成率</small>
    ${issues.join('')}</section>`
}

export function bindRecordSearch(panel,previous,prior,focused){
  const input=panel.querySelector('#ops-query')
  if(!input)return
  const count=panel.querySelector('#ops-matches')
  const entries=[...panel.querySelectorAll('.ops-tables tbody tr')].map(row=>
    [row,[...row.cells].map(x=>x.textContent).join(' ').toLowerCase()])
  function filter(){
    const terms=input.value.trim().toLowerCase().split(/\s+/)
    let n=0
    for(const [row,text] of entries){
      row.hidden=!terms.every(word=>text.includes(word))
      if(!row.hidden)n++
    }
    count.textContent=n+' / '+entries.length+' 行'
  }
  if(prior&&previous?.area===area&&previous.role===role){
    input.value=prior.value
    if(focused){
      input.focus({preventScroll:true})
      input.setSelectionRange(prior.selectionStart,prior.selectionEnd)
    }
  }
  input.oninput=filter
  filter()
}

export function operationsProduct({run,mode},{task,table,card,stat,dispatch}){
  const r={...run.status,model:run.model,events:run.events,revision:run.revision,viewMode:mode}
  const spec=roles[role],o=r.operations
  const commands=new Set(spec.commands)
  if(role==='planner')orderChanges.forEach(c=>commands.add(c))
  if(role==='operator')commands.add('scan-material')
  const ctrl=(action,label,key)=>{
    if(workspace().production)return ''
    if(role==='planner'&&key==='schedule-job')return task(action,r.model.operations[0].schedules.every(x=>x.id==='ERP')?'接收 ERP 工单':'新建工单',key)
    return commands.has(key)?task(action,label,key):''
  }
  const nav=Object.entries(areas).map(([id,a])=>{
    const next=spec.areas.includes(id)?spec:roles[a.home]
    return `<button type="button" data-domain="${id}" aria-pressed="${area===id}">
      ${svg(icons[id])}<span>${a.name}<small>${next===spec?'':'切换至'}${next.name}</small></span></button>`
  }).join('')
  const choices=Object.entries(roles).map(([id,x])=>`<option value="${id}" ${id===role?'selected':''}>${x.name}</option>`).join('')
  const summary=id=>`<div class="desk-stats">${Object.entries(areas[id].indicators).map(
    ([key,label])=>stat(label,o.indicators[id][key])).join('')}</div>`
  const overview=[area,...Object.keys(areas).filter(id=>id!==area)].map(id=>`<h2>${areas[id].name}</h2>${summary(id)}`).join('')
  const detail=id=>operationsView(null,r,true,{ctrl,table,standalone:true},id)
  const flows=r.execution?.workflows||[]
  const history=flows.length?`<h2>流程履历</h2>`+table(['工单 / 批次','流程','状态','已办节点 / 人员 / 凭据','返回工序','复检凭据'],
    flows.map(w=>[w.job+' / '+w.lot,w.workflow,({open:'待办',closed:'已结案',verifying:'待复检',failed:'复检未通过'})[w.state],
      w.history.map(x=>x.id+' / '+x.actor+' / '+x.reference).join('，')||'—',w.resume,w.verification||'—'])):''
  const team=role==='leader'&&area==='production'?detail('resources'):''
  return `<section class="ops-workspace" data-area="${area}" data-role="${role}">
    <div class="ops-menu">
      ${workspace().production?'':workspace().drill?'<a class="drill-back" href="/?product=operations&amp;project='+encodeURIComponent(workspace().drill)+'">返回原项目</a>':'<button class="btn" data-act="drill">独立演练</button>'}
      <label for="ops-role">${workspace().production?'查看岗位':workspace().drill?'演练岗位':'工程操作岗位'}</label><select id="ops-role">${choices}</select>
      <div role="group" aria-label="四大制造运营领域">${nav}</div>
      ${workspace().drill?'':'<a target="_blank" rel="noopener" href="http://127.0.0.1:7313/?project='+encodeURIComponent(projectId)+'">登录岗位终端 ↗</a>'}
    </div>
    <div class="ops-content">
      <div class="eng-heading"><h2>${spec.title} · ${areas[area].name}${spec.commands.length?'':' · 只读'}</h2><small>${esc(o.enterprise)} / ${esc(o.site)}</small></div>
      ${spec.commands.length?receiptView(projectId,run.revision):''}
      ${role==='manager'?'':orderFollow(r,role,area,projectId,workspace().production)}
      ${['manager','supervisor'].includes(role)?management(r,role==='supervisor'):''}
      ${role==='manager'?overview:summary(area)+(workspace().production?'<p class="write-context">生产环境为只读视图。请登录岗位终端，核验身份后处理任务。</p>':assigned(r,task,card,dispatch))+'<div class="ops-query"><label for="ops-query">查询当前业务表格</label><input id="ops-query" type="search" placeholder="工单、批号、实物号、凭据或状态，可组合多个关键词"><small role="status" id="ops-matches"></small></div><div class="ops-tables">'+detail(area)+team+history+'</div>'}
    </div></section>`
}
