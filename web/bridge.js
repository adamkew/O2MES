import {loadGoeteia} from '../.runtime/goeteia/rt/web.mjs'
import {createRouteGraph} from './graph.js'
import {createCharts} from './charts.js'
import { $, icon, svg, machine, esc, clock } from './ui.js'
import {jobsOf, tree, render, tables, equipment, stepFields, jobDetails} from './views.js'

// Goeteia sends commands through these adapters. Only the controller
// chooses the active model, approves edits and changes the clock.
let emit, graph, charts, view, modalJob, timer, liveResult, refreshing=false
const dialog=$('dialog')
const key=base=>'mes.draft.'+JSON.stringify(base)
const hide=()=>dialog.close()
function toast(text,error=false){
  const el=$('notice')
  el.textContent=text
  el.hidden=false
  el.classList.toggle('error',error)
  clearTimeout(timer)
  timer=setTimeout(()=>el.hidden=true,3600)
}
function fail(text){
  if(dialog.open) $('problem').textContent=text
  else if (!view) $('boot').textContent=text
  else toast(text,true)
}
async function api(path,body) {
  try {
    const response=await fetch(path, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
    return await response.json()
  } catch {
    return {ok:false,offline:true,error:'无法连接内核，请检查服务状态。执行结果未知时请先核对事件。'}
  }
}
function draw(run,mode,tab,route,step) {
  const r=Math.max(0,Math.min(route,run.model.routes.length-1))
  const s=Math.max(0,Math.min(step,run.model.routes[r].steps.length-1))
  const jobs=jobsOf(run)
  view={run,mode,tab,r,s,jobs,planned:jobs}
  render(view)
  graph.draw(run.model.routes[r],s)
  if (!$('chart').hidden) charts.render(run,tab)
  if (mode==='live') {
    charts.cursor(-1)
    graph.progress(new Map(view.jobs.filter(o=>o.token&&o.route===run.model.routes[r].id).map(o=>[o.step,o.id])),run.status.blocked)
  }
}
function cursor(ms) {
  $('elapsed').textContent=clock(ms)
  $('scrub').value=ms
  $('scrub').style.setProperty('--pct',(ms/(+$('scrub').max||1))*100+'%')
  charts.cursor(ms)
}
// A missing row has not yet been released at the selected virtual time.
function frame(positions, batch) {
  const {run,tab,r,planned}=view
  view.jobs=positions ? planned.map(o=>positions.get(o.id)||{
    id:o.id,route:o.route,released_ms:o.released_ms,phase:'future'
  }) : planned
  const active=new Map()
  if(positions) for(const job of positions.values()){
    if(job.token && job.route===run.model.routes[r].id){
      active.set(job.step,[active.get(job.step),job.id].filter(Boolean).join(', '))
    }
  }
  graph.progress(active,batch?.blocked)
  if(tab==='orders') tables(view)
  if(tab==='events'){
    const current=$('table').querySelector('tr.current')
    current?.classList.remove('current')
    if(batch) $('table').querySelector('tbody').rows[batch.seq-1]?.classList.add('current')
  }
}

function modal(title,body,ok,onSubmit,large=false){
  dialog.classList.toggle('large',large)
  dialog.innerHTML=`<form id="modal-form"><div class="panel-title"><b>${esc(title)}</b>
    <button type="button" class="tool" data-act="close" title="关闭">${svg('X')}</button></div>
    <div class="modal-body">${body}<div role="alert" id="problem"></div></div>
    ${ok?`<div class="modal-actions"><button type="button" data-act="close" class="btn">取消</button><button class="btn primary" type="submit">${ok}</button></div>`:''}
    </form>`
  $('modal-form').onsubmit=e=>{
    e.preventDefault()
    if (onSubmit) onSubmit(Object.fromEntries(new FormData(e.target)))
  }
  if(!dialog.open) dialog.showModal()
}
function runs(list) {
  modal('历史回放', list.length ? list.map(run=>`<button type="button" class="run" data-act="open-run" data-arg="${esc(run.id)}">
    ${svg('History')}<span><b>${esc(run.name)}</b><small>${new Date(run.created_ms).toLocaleString()} · ${run.seq} 条事件</small></span>
    ${clock(run.time_ms)} ${svg('ChevronRight')}</button>`).join('') :
    '<p>还没有保存的仿真记录。点击「运行仿真」后即可在这里回放。</p>')
}
const apply=(model,r=view.r,s=view.s)=>emit('apply',{input:{model},route:r,step:s,scenario:view.run.scenario})
const station=data=>({id:data.step.trim(),resource:data.device,duration:Math.round(Number(data.duration)*1000)})
const command=args=>emit('command',{id:crypto.randomUUID(),command:args})

function action(name,arg){
  if (name==='close') return hide()
  if (!view) return
  if (Object.hasOwn(graph.tools,name)) return graph.tools[name]()
  const {run,mode,r,s,jobs}=view, live=mode==='live', edit=mode==='model'
  const model=structuredClone(run.model), steps=model.routes[r].steps
  const studio=$('studio')
  switch(name){
    case 'help':
      return modal('工作台使用帮助',`<h3>工艺建模</h3><p>点击工序卡片编辑属性，拖动画布上的设备调整位置，用左右箭头更改工序顺序。DSL 可同时编辑模型和仿真场景。草稿保存在本浏览器。</p>
      <h3>仿真分析与历史回放</h3><p>运行仿真会保存一份独立记录。点选甘特图或拖动时间轴，查看对应时刻的在制工单。时间由事件日志决定。</p>
      <h3>生产执行</h3><p>生产服务使用启动时的模型，独立于建模草稿。投单后从工单列表报告完工或失败，不会按时长自动完工。</p>`)
    case 'project':
      return modal(run.model.name,`<p>模型版本 v${model.version} · ${model.routes.length} 条路线 · ${model.resources.length} 台设备</p>
        <label>当前模型<textarea readonly rows="10">${esc(run.source)}</textarea></label>
        <div class="modal-actions"><button type="button" data-act="export" class="btn">${svg('ArrowDownToLine')} 导出模型</button>
        <button type="button" data-act="export-scenario" class="btn">导出场景</button></div>`)
    case 'export': case 'export-scenario': {
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([name==='export'?run.source:run.scenario],{type:'text/plain'}))
      a.download=name==='export'?'plant.scm':'scenario.scm'
      a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000); return
    }
    case 'collapse-left':case 'show-left': return studio.classList.toggle('no-left')
    case 'collapse-right':case 'show-right':return studio.classList.toggle('no-right')
    case 'expand':return studio.classList.toggle('expanded')
    case 'job':
      modalJob=jobs[+arg]
      return modal('工单 · '+modalJob.id,jobDetails(modalJob,live))
    case 'release':
      if(live) modal('投放生产工单',`<label>工单编号<input required name="order" placeholder="输入唯一工单号" maxlength="100"></label>
        <label>工艺路线<select name="route">${model.routes.map((route,i)=>`<option ${i===r?'selected':''}>${esc(route.id)}</option>`).join('')}</select></label>
        <p>提交后将写入生产库并按资源容量派工。</p>`,'确认投放',d=>command(['release',d.order.trim(),d.route]))
      return
    case 'report': {
      if(!live) return
      const args=[arg,modalJob.id]
      if(modalJob.token) args.push(modalJob.token)
      if(arg==='fail'){
        const reason=dialog.querySelector('[name=reason]').value.trim()
        if(!reason) return fail('请填写失败原因')
        args.push(reason)
      }
      return command(args)
    }
    case 'resource':case 'add-resource':{
      const res=model.resources[+arg] && name==='resource'?model.resources[+arg]:null
      const id=res?.id||'', blocked=run.status.blocked.includes(id)
      return modal(res?equipment[machine(id)]+' · '+id:'新增设备资源',
        `<label>资源编号<input name="id" required maxlength="100" value="${esc(id)}" ${res?'readonly':''}></label>
        <label>并行容量<input type="number" name="capacity" min="1" required value="${res?.capacity||1}" ${edit?'':'readonly'}></label>`+
        (live?'<p>停派只影响新工序，已派工的任务仍需回执。</p>':''),
        edit?'应用修改':live?(blocked?'恢复派工':'暂停派工'):null,d=>{
          if(live) return command([blocked?'unblock':'block',id])
          if(res) res.capacity=+d.capacity
          else model.resources.push({id:d.id.trim(),capacity:+d.capacity})
          apply(model)
        })
    }
  }
  if(!edit) return
  switch(name){
    case 'add-route':case 'add-step':{
      const route=name==='add-route'
      return modal(route?'新增工艺路线':'添加工序',
        (route?'<label>路线名称<input required name="route"></label>':'')+
        stepFields({id:'',resource:model.resources[0].id,duration:10000},model.resources),
        '确认添加',d=>{
          if(route){
            model.routes.push({id:d.route.trim(),steps:[station(d)]})
            apply(model,model.routes.length-1,0)
          }else{
            steps.splice(s+1,0,station(d))
            apply(model,r,s+1)
          }
        })
    }
    case 'delete-step':
      if(steps.length>1) modal('删除工序',`<p>从当前草稿移除「${esc(steps[s].id)}」？</p>`,'确认删除',()=>{
        steps.splice(s,1); apply(model,r,Math.min(steps.length-1,s))
      })
      return
    case 'prev-step':case 'move-step':{
      const t=s+(name==='prev-step'?-1:1)
      if(steps[t]) { [steps[s],steps[t]]=[steps[t],steps[s]]; apply(model,r,t) }
      return
    }
    case 'dsl':case 'scenario':{
      const both=name==='dsl'
      return modal(both?'编辑工艺 DSL':'仿真场景',
       (both?`<label>工艺模型 · S-expression<textarea name="source" spellcheck="false" rows="14">${esc(run.source)}</textarea></label>`:'')+
       `<label>仿真场景 · 时间单位 ms<textarea name="scenario" rows="7" spellcheck="false">${esc(run.scenario)}</textarea></label>`,
       '校验并应用',d=>emit('apply',{input:{source:d.source||(!both?run.source:'')},scenario:d.scenario,route:0,step:0}),true)
    }
  }
}

function emptyLive(base){
  return liveResult??={...base,events:[],status:{mode:'live',orders:[],blocked:[],time_ms:0,seq:0}}
}
// Reconcile against the authoritative snapshot. Catch up using a cursor even
// if multiple clients submitted commands between polls.
async function poll(done){
  if(refreshing || view?.mode!=='live') return
  refreshing=true
  try{
    const status=await api('/api/live',{query:'status'})
    if(!status.ok) return done(null)
    let events=liveResult.events
    if(status.seq<events.length) events=[]
    while(events.length<status.seq){
      const page=await api('/api/live',{query:'events',after:events.length})
      if(!page.ok||!page.events.length) return done(null)
      events=events.concat(page.events.slice(0,status.seq-events.length))
    }
    liveResult={...liveResult,events,status}
    done(liveResult)
  } finally {refreshing=false}
}
function listen(dispatch){
  emit=dispatch
  graph=createRouteGraph($('graph'),i=>emit('step',i))
  charts=createCharts($('chart'),ms=>emit('seek',ms))
  new ResizeObserver(()=>charts.resize()).observe($('chart'))
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-act]')
    if(button) {e.preventDefault(); emit(button.dataset.act, button.dataset.arg??'')}
  })
  $('search').oninput=()=>view&&tree(view)
  $('scrub').oninput=e=>emit('seek',+e.target.value)
  $('rate').onchange=e=>emit('rate',+e.target.value)
  $('inspector').onsubmit=e=>{
    e.preventDefault()
    if(view.mode!=='model') return
    const model=structuredClone(view.run.model)
    model.routes[view.r].steps[view.s]=station(Object.fromEntries(new FormData(e.target)))
    apply(model)
  }
}
let animation
function animate(playing,tick){
  clearInterval(animation)
  if(playing){
    let last=performance.now()
    animation=setInterval(()=>{ const t=performance.now(); tick(t-last); last=t },50)
  }
}
let polling
window.studio={
  icon,listen,animate,action,draw,cursor,frame,emptyLive,toast,runs,close:hide,error:fail,
  next(ms){return view.run.events.find(e=>e.time_ms>ms)?.time_ms??view.run.status.time_ms},
  cache(base,data){try{localStorage.setItem(key(base),JSON.stringify(data))}catch{toast('本地存储不可用，草稿仅本次有效',true)}},
  recall(base){try{return JSON.parse(localStorage.getItem(key(base)))}catch{return null}},
  async request(path,body,callback){callback(await api(path,body))},
  poll(done){
    clearInterval(polling)
    poll(done)
    polling=setInterval(()=>view.mode==='live'?poll(done):clearInterval(polling),2000)
  },
  acknowledge(ack){
    toast(ack.dispatches.length?ack.dispatches.map(d=>`${d.order} → ${d.resource} · token ${d.token}`).join('，'):'生产事件已记录')
  }
}
loadGoeteia('/studio.wasm').catch(err=>{
  $('boot').textContent='工作台加载失败，请使用支持 Wasm GC 的现代浏览器。'
  console.error(err)
})
