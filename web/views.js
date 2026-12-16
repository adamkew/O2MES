// Native form and table adapters. Only compiler-accepted models enter the view.
import { $, esc, svg, seconds, clock, machine, op } from './ui.js'
import { fields, traceOf, terminal } from './modeling.js'
import { orderColor } from './charts.js'
import { machineIcon } from './machines.js'

const phases={pending:'待决策',future:'未投放',waiting:'等待派工',running:'执行中',held:'挂起',scrapped:'已报废',done:'已完工'}
const eventNames={signaled:'业务决定',released:'投放工单',dispatched:'派工',completed:'工序完成',blocked:'暂停派工',unblocked:'恢复派工',failed:'加工失败',retried:'重新排队',scrapped:'报废'}
const equipment={lathe:'数控车床',mill:'加工中心',inspect:'检测设备',robot:'工业机械臂',pack:'包装设备',stock:'物料托盘'}
const colorDot = i => `<i class="color-dot" style="background:${orderColor(i)}"></i>`
const control = (action,icon,title,disabled=false)=>`<button class="tool" data-act="${action}" title="${title}" aria-label="${title}" ${disabled?'disabled':''}>${svg(icon)}</button>`
const opDuration = steps => seconds(steps.reduce((sum,s)=>sum+s.duration,0))
export const jobsOf=run=>{
  const jobs=new Map(run.status.orders.map(o=>[o.id,o]))
  return run.events.filter(e=>e.event[0]==='released').map(e=>jobs.get(e.event[1]))
}

export function tree({run,mode,r,jobs}) {
  const {routes,resources}=run.model
  const query=$('search').value.toLowerCase()
  function group(title,id,items,render,add) {
    const open = query || !$(id) || $(id).open
    const rows=items.map((item,i)=>item.id.toLowerCase().includes(query) ? render(item,i):'').join('')
    if(!rows && query) return ''
    return `<details id="${id}" ${open?'open':''}>
      <summary>${svg('ChevronDown')}${title}<em>${items.length}</em>
        ${mode==='model' && add?control(add,'Plus','新增'+title):''}</summary>
      ${rows || '<small class="empty">暂无工单</small>'}</details>`
  }
  $('tree').innerHTML=group('工艺路线','routes',routes,(route,i)=>
    `<button data-act="route" data-arg="${i}" class="row ${i===r?'active':''}">${svg('Workflow')}<span>${esc(route.id)}</span></button>`,'add-route')+
    group('设备资源','resources',resources,(res,i)=>
      `<button class="row device" data-act="resource" data-arg="${i}">
       <span class="small-machine">${machineIcon(machine(res.id))}</span><span>${esc(res.id)}</span>
       <small>× ${res.capacity}</small></button>`,'add-resource')+
    group(mode==='live'?'生产工单':'仿真工单','orders',jobs,(job,i)=>
      `<button class="row" data-act="job" data-arg="${i}">${colorDot(i)}<span>${esc(job.id)}</span>
       <small>${esc(job.route)}</small></button>`,mode==='model'?'scenario':'') || '<div class="empty">无匹配资源</div>'
}
export function inspector({run,mode,r,s}) {
  const edit = mode==='model'
  const {steps} = run.model.routes[r]
  const step=steps[s]
  const nodes=traceOf(run,r)
  const incoming=nodes.filter(n=>n.edges.some(e=>e.to===step.id)).map(n=>n.id)
  const edges=nodes.find(n=>n.id===step.id).edges
  const resource=run.model.resources.find(res=>res.id===step.resource)
  const jobs=run.status.orders.filter(o=>o.token && o.step===step.id && o.route===run.model.routes[r].id)
  $('inspector').innerHTML=`<div class="panel-title"><b>工序属性</b>${control('collapse-right','PanelRightClose','收起属性栏')}</div>
    <div class="properties">
    <div class="prop-heading"><span class="badge">${op(s)}</span><strong>${esc(step.id)}</strong>
      ${edit?control('delete-step','Trash2','删除工序',steps.length===1):''}</div>
    <form id="step-form">
      <fieldset ${edit?'':'disabled'}>${fields(run,'step',step)}</fieldset>
      <div class="property-info"><div>并行容量 <strong>${resource.capacity}</strong></div>
      <div>前置工序 <strong>${esc(incoming.join('、')||'无')}</strong></div></div>
      ${edit?`<div class="edit-actions">${control('prev-step','ArrowLeft','前移工序',!s)}
       ${control('move-step','ArrowRight','后移工序',s===steps.length-1)}
       <button type="submit" class="btn save">${svg('Check')} 应用修改</button></div>`:''}
    </form>
    <div class="property-info edge-list">
      <div><b>执行路径</b>${edit?control('behavior','SquarePen','编辑行为'):''}</div>
      ${edges.map(e=>`<div><span>${esc(e.label)} →</span><strong>${esc(terminal(e.to))}</strong></div>`).join('')}
      <button class="btn" data-act="trace">${svg('GitBranch')} 转换追踪</button>
    </div>
    ${mode==='live'?`<div class="property-info">
        <div>资源状态 <strong>${run.status.blocked.includes(step.resource)?'已停派':'可派工'}</strong></div>
        <button data-act="resource" data-arg="${run.model.resources.indexOf(resource)}" class="btn">管理资源</button>
        ${jobs.map(j=>`<button class="btn" data-act="job" data-arg="${jobsOf(run).indexOf(j)}">${esc(j.id)} · 提交回执</button>`).join('')}
       </div>`:''}
    </div>`
}
export function tables({run,tab,jobs,mode}) {
  const events=tab==='events'
  const titles=events?['序号','时间','事件','工单 / 资源','明细','请求 ID']:['工单','工艺路线','状态','当前工序','投放时间','完工时间']
  const time=ms=>ms==null?'—':mode==='live'?new Date(ms).toLocaleTimeString():seconds(ms)+' s'
  const rows=events?run.events.map(({seq,time_ms,event:[kind,id,...args],request_id})=>
    [seq,time(time_ms),eventNames[kind],id,args.join(' · '),request_id]):
    jobs.map(o=>[o.id,o.route,phases[o.phase],o.stage||o.step||'—',time(o.released_ms),time(o.ended_ms)])
  $('table').innerHTML=`<table><thead><tr>${titles.map(t=>`<th>${t}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((row,i)=>`<tr ${events?'':`data-act="job" data-arg="${i}"`}>
    ${row.map((cell,j)=>`<td>${!events&&!j?colorDot(i):''}${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>
    ${!rows.length?'<div class="empty">暂无数据</div>':''}`
}

export function render(v) {
  const {mode,r,run,tab,jobs}=v, route=run.model.routes[r]
  $('boot').hidden=true
  $('title').innerHTML=`${svg('Workflow')}<b>${esc(route.id)}</b><small>${route.steps.length} 道工序 · ${opDuration(route.steps)} s</small>`
  tree(v)
  inspector(v)
  $('events-badge').textContent=run.events.length
  $('scrub').max=run.status.time_ms
  $('total').textContent=clock(run.status.time_ms)
  $('status').innerHTML=`${svg('CircleCheck')}${mode==='live'?'生产 R'+run.revision+' · 等待现场回执':mode==='history'?(run.revision?'生产回放 R'+run.revision+' · 相对时间':'已校验历史事件'):'模型校验通过'}<i></i>${svg('GitBranch')}v${run.model.version}`
  $('summary').innerHTML=`${svg('Layers')}${run.model.routes.length} 条路线 <i></i> ${run.model.resources.length} 台设备 <i></i> ${run.status.seq} 条事件`
  $('live-footer').textContent=`现场流 · ${jobs.filter(o=>o.phase==='running').length} 执行中，${jobs.filter(o=>o.phase==='waiting').length} 等待派工，${jobs.filter(o=>o.phase==='done').length} 已完工`
  $('chart').hidden=!['gantt','load'].includes(tab)
  $('table').hidden=!$('chart').hidden
  if (!$('table').hidden) tables(v)
}

export function jobDetails(job,live) {
  const canReport=live && job.phase==='running', held=live && job.phase==='held'
  return `<div class="property-info">
    ${[['工艺路线',job.route],['状态',phases[job.phase]],['工序',job.step],['人工状态',job.stage],['设备',job.resource],['派工 token',job.token],['失败原因',job.failure]]
      .map(([k,v])=>v?`<div>${k}<strong>${esc(v)}</strong></div>`:'').join('')}</div>
    ${job.exhausted?.length?`<p class="diagnosis warning">已达次数上限，再次触发 ${esc(job.exhausted.join('、'))} 将报废。</p>`:''}
    ${live&&job.ticket?`<div class="modal-actions">${job.actions.map((k,i)=>`<button type="button" class="btn" data-act="signal" data-arg="${i}">${esc(k)}</button>`).join('')}</div>`:''}
    ${canReport?'<label>失败原因（报告失败时必填）<input name="reason" maxlength="100"></label>':''}
    ${canReport||held ? `<div class="modal-actions">
    <button class="btn" data-act="report" data-arg="${held?'scrap':'fail'}">${held?'报废':'报告失败'}</button>
    <button class="btn primary" data-act="report" data-arg="${held?'retry':'complete'}">${held?'重新排队':'确认工序完成'}</button></div>`:''}`
}
export {equipment}
