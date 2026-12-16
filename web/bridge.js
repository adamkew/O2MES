import {renderFactory,factoryFrame,factoryTree,factoryTables,factoryAction} from './factory.js'
import {workspace,isFactory,projects,api,request,scene} from './projects.js'
import {loadGoeteia} from '../.runtime/goeteia/rt/web.mjs'
import {createRouteGraph} from './graph.js'
import {createCharts} from './charts.js'
import { $, icon, svg, machine, esc, clock } from './ui.js'
import {jobsOf, tree, render, tables, equipment, jobDetails} from './views.js'

// Goeteia sends commands through these adapters. Only the controller
// chooses the active model, approves edits and changes the clock.
import {fields, readFields, traceOf, validationView, behaviorEditor, schemaView, traceView} from './modeling.js'
import {releaseView,elapsedArchive} from './releases.js'
let editBehavior,editRelease,modalRevision
let emit, graph, charts, view, modalJob, timer, liveResult, refreshing=false
const dialog=$('dialog')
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
  else if (!view) {
    $('boot').textContent=text+'　'
    const home=document.createElement('a')
    home.href='/?project=default'
    home.textContent='返回默认项目'
    $('boot').append(home)
  }
  else toast(text,true)
}
function prepareMode(target){
  clearInterval(polling)
  if(target!=='live')liveResult=null
  $('studio').classList.remove('expanded')
  $('search').value=''
  $('frame-info').textContent=''
}
function speed(duration){
  // One complete factory shift should be watchable in tens of seconds.
  const rates=[.1,.5,1,2,5,10,30,60,120,300,600,1200,2400]
  while(duration/rates.at(-1)>45000) rates.push(rates.at(-1)*2)
  const rate=duration>180000 ? rates.find(k=>duration/k<=45000) : (duration>0&&duration<2000 ? .1 : 1)
  for(const el of document.querySelectorAll('.player button,.player input,.player select'))el.disabled=!duration
  $('scrub').title=duration?'定位到仿真或回放时刻':'所有事件都发生在起点，请查看事件日志和工单'
  $('rate').innerHTML=rates.map(k=>`<option value="${k}" ${k===rate?'selected':''}>${k}×</option>`).join('')
  return rate
}
function draw(run,mode,tab,route,step) {
  const project=workspace()
  const live=mode==='live', factory=isFactory()
  $('studio').dataset.family=project.family
  $('project-name').textContent=project.name
  $('resource-label').textContent=factory?'工厂资源':'模型资源'
  $('scene').hidden=live||mode==='history'||project.cases.length===1
  $('scene').innerHTML=project.cases.map(c=>`<option value="${esc(c.id)}" ${c.id===project.selected?'selected':''}>${esc(c.title)}</option>`).join('')
  $('scene').title=scene().title+' · 选择项目场景'
  $('boot').hidden=true
  $('events-badge').textContent=run.events.length
  $('scrub').max=run.status.time_ms
  $('total').textContent=clock(run.status.time_ms)
  $('status').innerHTML=`${svg('CircleCheck')}${live?'生产 R'+run.revision+' · 等待现场回执':
    mode==='history'?(run.revision?'生产回放 R'+run.revision+' · 相对时间':'历史回放 · '+esc(run.scene)) :
    mode==='sim'?(run.id?'仿真记录 · '+esc(run.scene):'草稿预览'):'草稿已保存'}<i></i>${svg('GitBranch')}${esc(run.model.name)} v${run.model.version}`
  $('chart').hidden=!['gantt','load'].includes(tab)
  $('table').hidden=!$('chart').hidden
  if(factory){
    view={run,mode,tab,r:0,s:0,jobs:run.status.orders}
    renderFactory(view)
    factoryTables(view)
    if(!$('chart').hidden)charts.render(run,tab)
    if(live){charts.cursor(-1);factoryFrame(view,null)}
    return
  }
  const r=Math.max(0,Math.min(route,run.model.routes.length-1))
  const s=Math.max(0,Math.min(step,run.model.routes[r].steps.length-1))
  const jobs=jobsOf(run)
  view={run,mode,tab,r,s,jobs,planned:jobs}
  render(view)
  graph.draw(run.model.routes[r],s,traceOf(run,r))
  if (!$('chart').hidden) charts.render(run,tab)
  if (mode==='live') {
    charts.cursor(-1)
    graph.progress(new Map(view.jobs.filter(o=>(o.token||o.ticket)&&o.route===run.model.routes[r].id).map(o=>[o.step??o.stage,o.id])),run.status.blocked)
  }
}
function cursor(ms) {
  $('elapsed').textContent=clock(ms)
  $('scrub').value=ms
  $('scrub').style.setProperty('--pct',(ms/(+$('scrub').max||1))*100+'%')
  charts.cursor(view.mode==='model'?-1:ms)
}
// A missing row has not yet been released at the selected virtual time.
function frame(positions, batch) {
  const {run,tab,r,planned}=view
  view.batch=batch
  if(isFactory())factoryFrame(view,batch)
  else{
  view.jobs=positions ? planned.map(o=>positions.get(o.id)||{
    id:o.id,route:o.route,released_ms:o.released_ms,phase:'future'
  }) : planned
  const active=new Map()
  if(positions) for(const job of positions.values()){
    if((job.token||job.ticket) && job.route===run.model.routes[r].id){
      active.set(job.step??job.stage,[active.get(job.step??job.stage),job.id].filter(Boolean).join(', '))
    }
  }
  graph.progress(active,batch?.blocked)
  if(tab==='orders') tables(view)
  const counts=phase=>view.jobs.filter(x=>x.phase===phase).length
  $('frame-info').textContent=positions?`#${batch?.seq??0} · 加工 ${counts('running')} · 待决 ${counts('pending')} · 完工 ${counts('done')}`:'整次预览 · 播放查看过程'
  for(const el of document.querySelectorAll('#orders [data-act=job]')){
    const o=view.jobs[+el.dataset.arg]
    el.classList.toggle('executing',!!o?.token||!!o?.ticket)
    if(o)el.querySelector('small').textContent=positions?({pending:'待决策',future:'未投放',waiting:'等待',running:'执行中',held:'挂起',scrapped:'已报废',done:'已完工'})[o.phase]:o.route
  }
  }
  if(tab==='events'){
    const current=$('table').querySelector('tr.current')
    current?.classList.remove('current')
    if(batch){
      const row=$('table').querySelector('tbody')?.rows[batch.seq-1]
      row?.classList.add('current')
      row?.scrollIntoView({block:'nearest'})
    }
  }
}

function modal(title,body,ok,onSubmit,large=false){
  dialog.classList.toggle('large',large)
  dialog.classList.toggle('engineering',large&&!body.includes('textarea'))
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
  dialog.scrollTop=0
}
function runs(list) {
  modal('历史回放', list.length ? list.map(run=>`<button type="button" class="run" data-act="open-run" data-arg="${esc(run.id)}">
    ${svg('History')}<span><b>${esc(run.name)} · ${esc(run.scene)}</b><small>${new Date(run.created_ms).toLocaleString()} · ${run.seq} 条事件</small></span>
    ${clock(run.time_ms)} ${svg('ChevronRight')}</button>`).join('') :
    '<p>还没有保存的仿真记录。点击「运行仿真」后即可在这里回放。</p>')
}
const apply=(model,r=view.r,s=view.s)=>emit('apply',{input:{model},route:r,step:s,scenario:view.run.scenario})
const station=data=>readFields(view.run,'step',data)
const command=args=>emit('command',{id:crypto.randomUUID(),command:args,revision:modalRevision})

function action(name,arg){
  if (name==='close') return hide()
  if (!view) return
  if (Object.hasOwn(graph.tools,name)) return graph.tools[name]()
  const {run,mode,r,s,jobs}=view, live=mode==='live', edit=mode==='model'
  const studio=$('studio')
  if(live&&!dialog.open)modalRevision=run.revision
  switch(name){
    case 'bump':case 'confirm-publish':case 'confirm-rollback':return editRelease(name,arg)
    case 'schema':return modal('制造元模型',schemaView(run),null,null,true)
    case 'project':return projects(modal,fail,run)
    case 'collapse-left':case 'show-left':return studio.classList.toggle('no-left')
    case 'collapse-right':case 'show-right':return studio.classList.toggle('no-right')
    case 'expand':return studio.classList.toggle('expanded')
    case 'help':return modal('工作台使用帮助',`<h3>项目与建模</h3><p>点击顶部项目名切换、创建、复制或导入。模型与场景通过校验后保存到当前项目。生产只使用已发布的版本。</p>
      <h3>仿真和回放</h3><p>运行仿真后自动播放并保存记录。使用播放条、上一步、下一步或点击甘特图定位时刻。动态状态来自内核的命令批次，负载和追溯展示整次运行的结果。</p>
      <h3>现场回执</h3><p>生产不会自动完工。${isFactory()?'在当前派工里点选任务报工，在资源与人员中记录故障、保养和缺勤。':'在工单列表选择工单，按当前状态报工、处置或复核。'}</p>`)
    case 'dsl':case 'scenario':{
      const both=name==='dsl'
      return modal(both?'编辑模型和场景':'编辑仿真场景',
        (both?`<label>制造模型 · S-expression<textarea name="source" required spellcheck="false" rows="14">${esc(run.source)}</textarea></label>`:'')+
        `<label>${esc(scene().title)} · 时间单位 ms<textarea name="scenario" required rows="7" spellcheck="false">${esc(run.scenario)}</textarea></label>
         <label>另存场景（留空更新当前场景）<input name="sceneName" maxlength="100" placeholder="输入新场景名称"></label>`,
        '校验并应用',d=>{const title=d.sceneName.trim()
          emit('apply',{input:{source:both?d.source:run.source},scenario:d.scenario,route:0,step:0,
            ...(title?{selected:crypto.randomUUID(),new_title:title}:{})})},true)
    }
  }
  if(isFactory())return factoryAction(view,name,arg,{modal,command,apply,api,fail})
  const model=structuredClone(run.model),steps=model.routes[r].steps
  switch(name){
    case 'validation':
      modal('验证实验 · '+run.model.name,`<section id="report"></section>
        <p>使用当前草稿的同一场景运行两份模型。可粘贴基线 DSL，或选择示例对照。</p>
        <div class="engineering-heading">
          <button class="btn" type="button" data-act="baseline" data-arg="active">当前生产</button>
          <button class="btn" type="button" data-act="baseline" data-arg="review">返修回车削</button>
          <button class="btn" type="button" data-act="baseline" data-arg="retest">直接复检</button>
        </div>
        <label>基线模型（可选）<textarea name="baseline" spellcheck="false" rows="5"></textarea></label>`,
        '运行实验',d=>emit('experiment',d.baseline),true)
      dialog.classList.add('engineering')
      return emit('experiment','')
    case 'trace': return modal('转换追踪',traceView(run,r),null,null,true)
    case 'signal':
      if(live) return command(['signal',modalJob.id,modalJob.ticket,modalJob.actions[+arg]])
      return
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
        fields(run,'resource',res||{id:'',capacity:1},{locked:!edit?['id','capacity']:res?['id']:[]})+
        (live?'<p>停派只影响新工序，已派工的任务仍需回执。</p>':''),
        edit?'应用修改':live?(blocked?'恢复派工':'暂停派工'):null,d=>{
          if(live) return command([blocked?'unblock':'block',id])
          const values=readFields(run,'resource',d)
          if(res) Object.assign(res,values)
          else model.resources.push(values)
          apply(model)
        })
    }
  }
  if(!edit) return
  switch(name){
    case 'behavior': editBehavior=behaviorEditor(view,modal,apply);return
    case 'override-flow':case 'new-state':case 'remove-state':case 'new-flow':case 'remove-flow':return editBehavior(name,arg)
    case 'examples':
      return modal('载入示例',`<p>用示例替换建模草稿，可通过撤销恢复。生产版本保持不变。</p>
        ${[['review','轴件复核 · 返修回车削'],['retest','轴件复核 · 直接复检'],['base','启动模型与原始场景']].map(([id,label])=>`<button class="run" type="button" data-act="example" data-arg="${id}">${svg('Boxes')}${label}</button>`).join('')}`)
    case 'add-route':case 'add-step':{
      const route=name==='add-route'
      return modal(route?'新增工艺路线':'添加工序',
        (route?fields(run,'route',{}):'')+
        fields(run,'step',{id:'',resource:model.resources[0].id,duration:10000}),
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
  }
}

function emptyLive(base){
  if(isFactory())return liveResult={...base,events:[],frames:[],status:{mode:'live',orders:[],runs:[],wip:[],offline:[],materials:[],stock:[],trace:[],serial:0,reworked:0,scrap:0,time_ms:0,seq:-1,performance:{resources:[],queues:[]}}}
  return liveResult={...base,events:[],frames:[],status:{mode:'live',orders:[],blocked:[],time_ms:0,seq:0}}
}
// Reconcile against the authoritative snapshot. Catch up using a cursor even
// if multiple clients submitted commands between polls.
async function poll(done){
  if(refreshing || view?.mode!=='live') return
  refreshing=true
  try{
    const starting=liveResult
    const status=await api('/api/live',{query:'status'})
    if(starting!==liveResult) return
    if(!status.ok) return done(null)
    let base=starting
    if(status.revision!==base.revision){
      base=await api('/api/active')
      if(starting!==liveResult)return
      if(!base.ok||status.revision!==base.revision) return done(null)
      base.events=[]
      base.frames=[]
      if(dialog.open) {hide();toast('生产版本已切换，请重新核对工单。')}
    }
    if(isFactory()){
      if(base.status?.seq===status.seq&&base===starting)return done(base)
      const result=await api('/api/live',{query:'result',revision:status.revision})
      if(starting!==liveResult)return
      if(!result.ok)return done(null)
      const {events,model,...details}=result
      liveResult={...base,model,status:details,events,frames:[]}
      return done(liveResult)
    }
    let events=base.events
    if(status.seq<events.length) events=[]
    while(events.length<status.seq){
      const page=await api('/api/live',{query:'events',after:events.length,revision:status.revision})
      if(!page.ok||!page.events.length) return done(null)
      events=events.concat(page.events.slice(0,status.seq-events.length))
    }
    if(starting!==liveResult) return
    liveResult={...base,events,status}
    done(liveResult)
  } finally {refreshing=false}
}
function listen(dispatch){
  emit=dispatch
  graph=createRouteGraph($('graph'),i=>i>=0?emit('step',i):emit(view.mode==='model'?'behavior':'trace',''))
  charts=createCharts($('chart'),ms=>emit('seek',ms))
  new ResizeObserver(()=>charts.resize()).observe($('chart'))
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-act]')
    if(button) {e.preventDefault(); emit(button.dataset.act, button.dataset.arg??'')}
  })
  $('search').oninput=()=>view&&(isFactory()?factoryTree():tree(view))
  $('scene').onchange=e=>{
    const c=workspace().cases.find(c=>c.id===e.target.value)
    e.target.value=scene().id
    if(c&&c.id!==scene().id)emit('apply',{input:{source:view.run.source},scenario:c.scenario,selected:c.id,route:0,step:0})
  }
  $('scrub').oninput=e=>emit('seek',+e.target.value)
  $('rate').onchange=e=>emit('rate',+e.target.value)
  $('table').addEventListener('click',e=>{
    if(view.mode==='live'||view.tab!=='events')return
    const row=e.target.closest('tbody tr')
    if(row)emit('seek',view.run.events[row.sectionRowIndex].time_ms)
  })
  $('inspector').onsubmit=e=>{
    e.preventDefault()
    if(view.mode!=='model'||isFactory()) return
    const model=structuredClone(view.run.model)
    const route=model.routes[view.r], old=route.steps[view.s].id
    const changed=station(Object.fromEntries(new FormData(e.target)))
    route.steps[view.s]=changed
    for(const f of route.flows) for(const k of ['from','to']) if(f[k]===old) f[k]=changed.id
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
  elapsedArchive,
  releases(catalog){editRelease=releaseView(view.run,catalog,modal,apply,emit)},
  validation(data){
    if($('report')){
      $('report').innerHTML=validationView(data)
      $('problem').textContent=''
      $('report').parentElement.scrollTop=0
    }
  },
  baseline(data){const input=dialog.querySelector('[name=baseline]');if(input){input.value=data.source;emit('experiment',input.value)}},
  next(ms){return view.run.events.find(e=>e.time_ms>ms)?.time_ms??view.run.status.time_ms},
  previous(ms){return view.run.events.findLast(e=>e.time_ms<ms)?.time_ms??0},
  prepareMode,speed,request,setRate(rate){$('rate').value=rate},
  draftData(compiled,spec){return {source:compiled.source,scenario:spec.scenario,selected:spec.selected,new_title:spec.new_title,cases:spec.cases}},
  poll(done){
    clearInterval(polling)
    poll(done)
    polling=setInterval(()=>view.mode==='live'?poll(done):clearInterval(polling),2000)
  },
  acknowledge(ack){
    if(isFactory())return toast(ack.dispatches.length?`报工已记录，新增 ${ack.dispatches.length} 次派工`:'生产事件已记录')
    toast(ack.dispatches.length?ack.dispatches.map(d=>`${d.order} → ${d.resource} · token ${d.token}`).join('，'):'生产事件已记录')
  }
}
loadGoeteia('/studio.wasm').catch(err=>{
  $('boot').textContent='工作台加载失败，请使用支持 Wasm GC 的现代浏览器。'
  console.error(err)
})
