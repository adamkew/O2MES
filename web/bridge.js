import './studio.css'
import './ux.css'
import {remaining,stale} from './deadlines.js'
import {recordReceipt,actionKey,actions} from './actions.js'
import {hasPlayback,restorePlayback,restoreCursor,savePosition,drill,connectivity,disconnected,journal} from './ux-context.js'
import {masterData} from './master-data.js'
import {composition} from './composition.js'
import {unitStudio} from './unit-studio.js'
import {spaceStudio} from './space-studio.js'
import {standardWork} from './standard-work.js'
import {enterpriseGovernance} from './enterprise.js'
import {composeAction} from './compose-action.js'
import {designReview} from './case-designer.js'
import {documentAction} from './app-page.js'
import {businessDesigner} from './business-designer.js'
import {schemaEditor} from './engineering.js'
import {offerLocation,sourceLocator} from './compile-diagnostic.js'
import {engineeringReview} from './engineering-review.js'
import {captureEdit,draftData} from './draft-save.js'
import {showDesk,closeDesk,refreshDesk,initialDesk} from './desks.js'
import {switchArea,switchRole} from './operations-product.js'
import {shadowView} from './shadow.js'
import {forecast} from './forecast.js'
import {renderFactory,factoryFrame,factoryCursor,factoryTree,factoryTables,factoryAction,observeMachine} from './factory.js'
import {compareScenes,comparePlans} from './experiment.js'
import {updateRouteProgress} from './route-progress.js'
import {projectId,workspace,isFactory,projects,api,request,scene,observedAt} from './projects.js'
import {loadGoeteia} from '../.runtime/goeteia/rt/web.mjs'
import {createRouteGraph} from './graph.js'
import {createCharts} from './charts.js'
import { $, icon, svg, machine, esc, clock } from './ui.js'
import {jobsOf, tree, render, tables, equipment, jobDetails} from './views.js'

// Goeteia sends commands through these adapters. Only the controller
// chooses the active model, approves edits and changes the clock.
import {fields, readFields, traceOf, validationView, behaviorEditor, schemaView, traceView} from './modeling.js'
import {releaseView,elapsedArchive,restoreDraft} from './releases.js'
let editBehavior,editRelease,modalRevision
let emit, graph, charts, view, modalJob, timer, liveResult, refreshing=false
const dialog=$('dialog')
const hide=()=>dialog.close()
const canDismiss=()=>!$('modal-form')?.hasEdits?.()||confirm('有尚未保存的对象改动，放弃并关闭？')
dialog.addEventListener('cancel',e=>{if(!canDismiss())e.preventDefault()})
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
  else {
    const sheet=document.querySelector('.wb-unit [data-problem]')
    if(sheet)sheet.textContent=text
    else document.querySelector('.wb-assets')?.failed?.(text)
    toast(text,true)
  }
}
function panel(action){
  const bar=$('studio').classList
  if(action==='expand')bar.toggle('expanded')
  else if(action!=='tab')bar.remove('expanded')
  bar.toggle('analyzing',action==='tab'||action==='expand'||(action==='analysis'&&!bar.contains('analyzing')))
}
function prepareMode(target){
  closeDesk()
  if(target!=='live')connectivity(false)
  clearInterval(polling)
  if(target!=='live')liveResult=null
  $('studio').classList.remove('expanded','analyzing')
  $('search').value=''
  $('frame-info').textContent=''
}
function speed(duration){
  // One complete factory shift should be watchable in tens of seconds.
  const rates=[.1,.5,1,2,5,10,30,60,120,300,600,1200,2400]
  while(duration/rates.at(-1)>45000) rates.push(rates.at(-1)*2)
  const rate=duration>45000 ? rates.find(k=>duration/k<=45000) : (duration>0&&duration<2000 ? .1 : 1)
  for(const el of document.querySelectorAll('.player button,.player input,.player select'))el.disabled=!duration
  $('scrub').title=duration?'定位到仿真或回放时刻':'所有事件都发生在起点，请查看事件日志和工单'
  $('rate').innerHTML=rates.map(k=>`<option value="${k}" ${k===rate?'selected':''}>${k}×</option>`).join('')
  return rate
}
let cutoffTimer
function updateCutoff(){
  clearTimeout(cutoffTimer)
  if(view.mode!=='live'||!isFactory())return
  const {run}=view,form=$('modal-form')
  if(dialog.open&&form?.dataset.token){
    const reason=stale(run,+form.dataset.token,form.dataset.state)
    if(reason){
      $('problem').textContent=reason
      for(const b of form.querySelectorAll('button:not([data-act=close])'))b.disabled=true
    }
  }
  const next=Math.min(...run.status.runs.map(t=>remaining(run,t)).filter(n=>n>0))
  if(Number.isFinite(next))cutoffTimer=setTimeout(()=>{
    if(view.mode!=='live'||view.run!==run)return
    refreshDesk(view)
    document.querySelectorAll('#studio.live [data-act=dispatch-info],#studio.live [data-act=execution-action][data-arg^="attempt:"]').forEach(b=>{
      if(stale(run,+b.dataset.arg.split(':').at(-1))){
        b.textContent='回执已到期 · 核对时限'
        b.dataset.act='clock'
      }
    })
    if(disconnected())connectivity(true)
    updateCutoff()
  },Math.min(next+5,2147483647))
}
function draw(run,mode,tab,route,step) {
  restoreCursor(mode,emit)
  const project=workspace()
  const live=mode==='live', factory=isFactory()
  $('studio').dataset.family=project.family
  if(view?.mode!==mode)panel('fold')
  if(live&&factory)document.querySelector('[data-act=forecast]').hidden=!run.model.executions?.length
  $('project-name').textContent=project.name
  $('resource-label').textContent=factory?'工厂资源':'模型资源'
  $('scene').hidden=live||mode==='history'||project.cases.length===1
  $('scene').innerHTML=project.cases.map(c=>`<option value="${esc(c.id)}" ${c.id===project.selected?'selected':''}>${esc(c.title)}</option>`).join('')
  $('scene').title=scene().title+' · 选择项目场景'
  $('boot').hidden=true
  $('events-badge').textContent=run.events.length
  $('scrub').max=run.status.time_ms
  $('total').textContent=clock(run.status.time_ms)
  const runButton=document.querySelector('#studio [data-act=primary]')
  runButton.title=live?'提交生产指令':mode==='history'?'查看历史记录':'按当前草稿仿真并新增一条存档'
  $('status').innerHTML=`${svg('CircleCheck')}${live?'生产 R'+run.revision+' · 等待现场回执':
    mode==='history'?(run.revision?'生产回放 R'+run.revision+' · 相对时间':'历史回放 · '+esc(run.scene)) :
    mode==='sim'?(run.id?'仿真记录 · '+esc(run.scene):'草稿预览'):'草稿已保存'}<i></i>${svg('GitBranch')}${esc(run.model.name)} v${run.model.version}`
  $('chart').hidden=!['gantt','load'].includes(tab)
  $('table').hidden=!$('chart').hidden
  if(factory){
    view={run,mode,tab,r:0,s:0,jobs:run.status.orders}
    renderFactory(view,{modal,apply})
    updateCutoff()
    refreshDesk(view)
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
  refreshDesk(view)
  graph.draw(run.model.routes[r],s,traceOf(run,r))
  if (!$('chart').hidden) charts.render(run,tab)
  if (mode==='live') {
    charts.cursor(-1)
    graph.progress(new Map(view.jobs.filter(o=>(o.token||o.ticket)&&o.route===run.model.routes[r].id).map(o=>[o.step??o.stage,o.id])),run.status.blocked)
  }
}
let positionTimer
function cursor(ms) {
  clearTimeout(positionTimer)
  if(['sim','history'].includes(view.mode))positionTimer=setTimeout(savePosition,140)
  $('elapsed').textContent=clock(ms)
  $('scrub').value=ms
  $('scrub').style.setProperty('--pct',(ms/(+$('scrub').max||1))*100+'%')
  if(isFactory()&&view.mode!=='model')factoryCursor(ms)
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
  updateRouteProgress(view,batch)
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

// Keep the project, engineering selection and return focus in place. Only
// independent inspectors opened outside the workbench need a dialog.
function unitSheet(title,body,ok,onSubmit){
  const bench=document.querySelector('.wb')
  if(!bench||view.mode!=='model')return modal(title,body,ok,onSubmit,true)
  const form=document.createElement('form'),origin=document.activeElement,panel=$('desk-view'),pos=panel.scrollTop
  form.className='wb-unit'
  form.innerHTML=`<div class="nu-heading"><button type="button" data-return>返回工作台</button><h2>${esc(title)}</h2><span>${esc(workspace().name)} / 草稿 ${workspace().generation}</span>${ok?`<button type="submit">${esc(ok)}</button>`:''}</div>${body}<div role="alert" data-problem></div>`
  const close=()=>{
    if(!form.canLeave())return
    form.dispatchEvent(new Event('close'));form.remove();bench.inert=false;bench.hidden=false
    panel.scrollTop=pos;origin?.focus({preventScroll:true})
  }
  form.querySelector('[data-return]').onclick=close
  form.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();close()}}
  form.onsubmit=e=>{e.preventDefault();onSubmit?.()}
  form.canLeave=()=>!form.querySelector('.nu').inert&&(!form.hasEdits?.()||confirm('放弃本次尚未保存的单元设计？'))
  bench.hidden=true;bench.inert=true;bench.after(form);panel.scrollTop=0
  form.querySelector('[data-return]').focus()
  return form
}
function modal(title,body,ok,onSubmit,large=false){
  dialog.classList.toggle('large',large)
  dialog.classList.toggle('engineering',large&&!body.includes('textarea'))
  dialog.innerHTML=`<form id="modal-form"><div class="panel-title"><b>${esc(title)}</b>
    <button type="button" class="tool" data-act="close" title="关闭">${svg('X')}</button></div>
    <div class="modal-body">${view?.mode==='live'&&ok?'<p class="write-context">'+esc(workspace().name)+' · '+esc(journal(view.run.revision))+'</p>':''}${body}<div role="alert" id="problem"></div></div>
    ${ok?`<div class="modal-actions"><button type="button" data-act="close" class="btn">取消</button><button class="btn primary" type="submit">${ok}</button></div>`:''}
    </form>`
  const submit=$('modal-form').querySelector('[type=submit]')
  if(submit&&view?.mode==='live'&&currentAction?.tone==='danger'&&!$('clear-intent')){
    submit.classList.remove('primary')
    submit.dataset.tone='danger'
    submit.textContent='确认'+currentAction.label
  }
  $('modal-form').onsubmit=e=>{
    e.preventDefault()
    if (onSubmit) onSubmit(Object.fromEntries(new FormData(e.target)))
  }
  if(view?.mode==='live'&&ok&&disconnected())connectivity(true)
  if(!dialog.open) dialog.showModal()
  dialog.scrollTop=0
  return $('modal-form')
}
function runs(list,releases) {
  const production=releases.map(r=>`<button type="button" class="production-run" data-act="archive" data-arg="${r.revision}">
    ${svg('Database')}<span><b>生产 R${r.revision} · ${esc(r.name)}</b><small>发布于 ${new Date(r.created_ms).toLocaleString()} · 只读</small></span>
    ${svg('ChevronRight')}</button>`).join('')
  modal('历史回放','<h3>生产日志</h3>'+production+'<h3>仿真记录</h3>'+(list.length ? list.map(run=>`<button type="button" class="run" data-act="open-run" data-arg="${esc(run.id)}">
    ${svg('History')}<span><b>${esc(run.name)} · ${esc(run.scene)}</b><small>${new Date(run.created_ms).toLocaleString()} · ${run.seq} 条事件</small></span>
    ${clock(run.time_ms)} ${svg('ChevronRight')}</button>`).join('') :
    '<p>还没有保存的仿真记录。点击「运行仿真」后即可在这里回放。</p>'))
}
const apply=(model,r=view.r,s=view.s)=>emit('apply',{input:{model},route:r,step:s,scenario:view.run.scenario})
const station=data=>readFields(view.run,'step',data)
// A lost HTTP response leaves one unresolved intent in this tab. Retrying
// addresses the same project and release. Only a definitive reply clears it.
const intentKey=()=> 'mes-request:'+workspace().id
function command(args){
  const form=$('modal-form')
  if(dialog.open&&form?.dataset.token){
    const reason=stale(view.run,+form.dataset.token,form.dataset.state)
    if(reason)return fail(reason)
  }
  if(workspace().production)return fail('请登录岗位终端处理生产任务。')
  if(disconnected())return fail('连接中断，请恢复后核对最新状态。')
  const saved=JSON.parse(sessionStorage.getItem(intentKey())||'null')
  if(saved&&(saved.revision!==modalRevision||JSON.stringify(saved.command)!==JSON.stringify(args))){
    return showPending(saved)
  }
  emit('command',saved||{id:crypto.randomUUID(),command:args,revision:modalRevision})
}
function showPending(saved){
  modal('核对未决操作',`<p>生产版 R${saved.revision} · ${esc(saved.id)}</p>
    <p>${esc(saved.command.join(' · '))}</p><p>上次提交尚未收到回执。原样重试会沿用相同请求编号。</p>
    <button type="button" class="btn" id="clear-intent">已核对记录，清除本地待办</button>`,'用原编号重试',()=>emit('command',saved))
  $('clear-intent').onclick=()=>{sessionStorage.removeItem(intentKey());hide()}
}
function sendRequest(path,payload,done){
  const form=dialog.open&&$('modal-form')
  if(path==='/api/compile'&&isFactory()&&!workspace().production){
    const project=workspace(),expected=project.generation,finish=done
    payload={...payload,project:project.id,expected,action:'editor-check'}
    done=r=>{
      if(!r.ok)return finish(r)
      if(workspace()!==project||expected!==project.generation||r.project!==project.id||r.generation!==expected||r.comparison!=='independent')
        return finish({ok:false,error:'工程已变化，请保留输入并重新核对。'})
      if(!r.valid)return finish({ok:false,error:r.diagnostics.filter(x=>x.severity==='error').map(x=>x.message).join('；')})
      const warnings=r.analysis.findings.map(d=>d.path.map(x=>x[1]).join(' / ')+'：'+d.message)
      if(r.canUndo)warnings.push('独立保存会中断当前对象身份、规则继承与关联撤销。要保留这些关联，请取消并从“引用与变更”提交。')
      if(warnings.length&&!confirm(warnings.join('\n')+'\n仍要独立保存草稿？'))return finish({ok:false,stale:true})
      finish(r)
    }
  }
  if(path==='/api/compile'&&form){
    const project=workspace(),generation=project.generation,stamp=Symbol()
    form.compileStamp=stamp
    const current=()=>form.isConnected&&dialog.open&&form.compileStamp===stamp&&
      workspace()===project&&project.generation===generation
    const region=$('problem')
    region.textContent=''
    form.compileWatch?.abort()
    const watch=form.compileWatch=new AbortController()
    form.addEventListener('input',event=>{
      if(region.contains(event.target))return
      form.compileStamp=null;region.textContent='';watch.abort()
    },{signal:watch.signal})
    return request(path,payload,r=>{
      if(!current())return done({ok:false,stale:true})
      done(r)
      if(!r.ok&&r.diagnostic&&current()){
        const resolve=d=>payload.model?form.diagnosticLocator?.(d):sourceLocator(form.elements.namedItem('source'),payload.source,d)
        const rules=(r.diagnostic.rules||[]).map(d=>[d.name,resolve(d)]).filter(([,locate])=>locate)
        offerLocation(region,resolve(r.diagnostic),current,rules)
      }
    })
  }
  if(path==='/api/draft'&&form){
    const watch=new AbortController()
    const invalidate=()=>watch.abort()
    form.addEventListener('input',invalidate,{signal:watch.signal})
    dialog.addEventListener('close',invalidate,{signal:watch.signal})
    return request(path,payload,r=>{watch.abort();done(r)},()=>!watch.signal.aborted&&form.isConnected&&dialog.open)
  }
  if(path!=='/api/live'||!payload?.command)return request(path,payload,done)
  const key=intentKey()
  sessionStorage.setItem(key,JSON.stringify(payload))
  return request(path,payload,r=>{
    if(!r.offline)sessionStorage.removeItem(key)
    else connectivity(true)
    done(r)
    if(r.offline)showPending(payload)
  })
}

async function loadReference(action,id){
  const form=$('modal-form'),baseline=form.elements.baseline?.value
  form.reference=id
  const result=id==='active'?await api('/api/active'):id==='base'?{ok:true,project:workspace()}:await api('/api/workspace',null,id)
  if(!form.isConnected||!dialog.open||form.reference!==id||form.elements.baseline?.value!==baseline)return
  if(!result.ok)return fail(result.error)
  const source=result.project?result.project.initial:result.source
  if(action==='example')return emit('apply',{input:{source},scenario:result.project.script,route:0,step:0})
  form.elements.baseline.value=source
  emit('experiment',source)
}

let currentAction
function action(name,arg){
  currentAction=actions[actionKey(name,arg)]
  if (name==='close') return canDismiss()&&hide()
  if(name==='drill')return drill(modal,fail)
  if (!view) return
  if (Object.hasOwn(graph.tools,name)) return graph.tools[name]()
  const {run,mode,r,s,jobs}=view, live=mode==='live', edit=mode==='model'
  const studio=$('studio')
  if(live&&!dialog.open)modalRevision=run.revision
  const attempt=name==='dispatch-info'?+arg:name==='execution-action'&&/^(attempt|partial|lost|verify|reading|divert|business):/.test(arg)?+arg.split(':')[1].split('/')[0]:null
  if(live&&isFactory()&&attempt){
    const reason=stale(run,attempt)
    if(reason)return modal('派工 #'+attempt,'<p>'+reason+'</p><button type="button" class="btn" data-act="clock">核对时限</button>')
    const bound=(...args)=>{
      const f=modal(...args)
      f.dataset.token=attempt
      f.dataset.state=run.status.runs.find(t=>t.token===attempt).state
      updateCutoff()
      return f
    }
    return factoryAction(view,name,arg,{modal:bound,command,apply,api,fail})
  }
  switch(name){
    case 'bump':case 'confirm-publish':case 'confirm-rollback':return editRelease(name,arg)
    case 'forecast':return forecast(modal,fail)
    case 'app-step':if(live&&isFactory())return documentAction(run,arg,modal,command);return
    case 'business-designer':if(edit&&isFactory())return businessDesigner(run,modal,fail,
      (source,scenario)=>emit('apply',{input:{source},route:0,step:0,scenario}),name=>action(name,''));return
    case 'compose-action':if(edit&&isFactory()&&!workspace().production)return composeAction(run,modal,fail,
      next=>emit('language-committed',next));return
    case 'case-board':case 'standard-work':if(edit&&isFactory())return (name==='case-board'?designReview:standardWork)(run,modal,fail,
      (source,scenario)=>emit('apply',{input:{source},route:0,step:0,scenario}));return
    case 'unit-asset-save':{
      if(!edit||!isFactory()||workspace().production)return
      const trial=document.querySelector('.wb-assets')?.take?.()
      if(trial)emit('apply',{input:{source:trial.source},route:0,step:0,scenario:trial.scenario})
      return
    }
    case 'unit-studio':if(edit&&isFactory()&&!workspace().production)return unitStudio(run,arg,unitSheet,api,
      (source,scenario)=>emit('apply',{input:{source},route:0,step:0,scenario}));return
    case 'unit-history':if(isFactory())return unitStudio(run,'',unitSheet,api,null,mode);return
    case 'space-studio':if(edit&&isFactory()&&!workspace().production)return spaceStudio(run,arg,modal,
      (source,scenario)=>emit('apply',{input:{source},route:0,step:0,scenario}));return
    case 'coordination':case 'composition':{
      const project=workspace(),generation=project.generation
      if(edit&&isFactory()&&!project.production)return composition(run,arg,modal,api,
        (source,scenario)=>emit('apply',{input:{source},route:0,step:0,scenario}),
        ()=>workspace()===project&&project.generation===generation)
      return
    }
    case 'language':if(edit&&isFactory()&&!workspace().production)return engineeringReview(run,arg,modal,
      next=>emit('language-committed',next));return
    case 'master-data':if(edit&&isFactory())return masterData(run,modal,
      (model,scenario)=>emit('apply',{input:{model},route:0,step:0,scenario}),arg);return
    case 'enterprise-governance':if(edit&&isFactory())return enterpriseGovernance(run,modal,fail,apply);return
    case 'schema':return edit?schemaEditor(run,modal,apply,isFactory()&&!workspace().production?
      next=>emit('language-committed',next):null):modal('制造元模型',schemaView(run),null,null,true)
    case 'new-factory':return projects(modal,fail,run,true)
    case 'project':return projects(modal,fail,run)
    case 'compare-plans':
      if(isFactory()&&mode==='sim')return comparePlans({run,modal,api})
      return
    case 'compare-scenes':
      if(isFactory()&&mode==='sim')return compareScenes({run,cases:workspace().cases,modal,api})
      return
    case 'collapse-left':case 'show-left':return studio.classList.toggle('no-left')
    case 'collapse-right':case 'show-right':return studio.classList.toggle('no-right')
    case 'analysis':case 'fold':case 'expand':return panel(name)
    case 'help':return modal('工作台使用帮助',`<h3>从建模到现场</h3><p>在 Studio 建模、试验和发布。在 Runtime 监控已发布的项目，或从验证实验中核对草稿事件。在 Operations 选择生产、质量、库存、维护及演练岗位。提交会写入本项目生产日志。受控现场请登录岗位终端。</p>
      <h3>项目与建模</h3><p>点击顶部项目名切换、创建、复制或导入。模型与场景通过校验后保存到当前项目。生产只使用已发布的版本。</p>
      <h3>仿真和回放</h3><p>进入仿真分析自动预览，运行仿真才会保存记录。点击关键时刻或甘特图定位。工厂设备条表示本次占用区间的回放进度。右侧终态汇总整次结果，当前派工随时刻变化。用「对比场景」更改来料、返工或停机输入，查看交付差异。「方案对比」固定场景，修改物流、日历和节拍后并列预演。</p>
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
  if(isFactory())return factoryAction(view,name,arg,{modal,command,apply,api,fail,seek:ms=>emit('seek',ms),
    saveScenario:(scenario,title)=>emit('apply',{input:{source:run.source},scenario,route:0,step:0,selected:crypto.randomUUID(),new_title:title})})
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
    case 'example':case 'baseline':return loadReference(name,arg)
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
let queuedRefresh
async function poll(done,afterCommand=false){
  if(view?.mode!=='live')return
  if(refreshing){
    if(afterCommand)queuedRefresh=done
    return
  }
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
      if(base.status?.seq===status.seq&&base===starting){
        base.observation=observedAt(status)
        return done(base)
      }
      const result=await api('/api/live',{query:'result',revision:status.revision})
      if(starting!==liveResult)return
      if(!result.ok)return done(null)
      const {events,model,...details}=result
      liveResult={...base,model,status:details,events,frames:[],observation:observedAt(result)}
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
  } finally {
    refreshing=false
    if(queuedRefresh){
      const next=queuedRefresh
      queuedRefresh=null
      poll(next,true)
    }
  }
}
function listen(dispatch){
  emit=dispatch
  const warning=document.createElement('div')
  warning.id='connection-warning';warning.hidden=true;warning.setAttribute('role','alert')
  document.body.append(warning)
  window.addEventListener('pagehide',savePosition)
  const activeEditor=()=>document.querySelector('.wb-unit')||document.querySelector('.wb:not([hidden]) .wb-assets')
  window.addEventListener('beforeunload',e=>{
    const sheet=activeEditor()
    if(sheet?.hasEdits?.()){e.preventDefault();e.returnValue=true}
  })
  // Only user navigation adds history. Polls and cursor movements replace the current entry.
  const remember=()=>{
    const scroll=$('desk-view').scrollTop
    history.replaceState({...history.state,scroll},'',location.href)
    history.pushState(null,'',location.href)
  }
  window.addEventListener('popstate',()=>location.reload())
  document.addEventListener('click',e=>{
    const assets=activeEditor()
    if(assets&&e.target.closest('#desks button,[data-act=project],[data-task]:not([data-task=unit-asset-save])')&&assets.canLeave?.()===false){
      e.preventDefault();e.stopImmediatePropagation();return
    }
    if(e.target.closest('#desks button,#mode-strip [data-act=mode]:not([data-arg=history]),[data-ops-role],[data-domain],[data-task=desk],[data-leave],[data-act=open-run],[data-act=archive]'))remember()
  },true)
  document.addEventListener('click',e=>{
    if(e.target.closest('#trace-job,.read-job'))history.replaceState({...history.state,scroll:$('desk-view').scrollTop},'',location.href)
  },true)
  graph=createRouteGraph($('graph'),i=>i>=0?emit('step',i):emit(view.mode==='model'?'behavior':'trace',''))
  charts=createCharts($('chart'),ms=>emit('seek',ms))
  new ResizeObserver(()=>charts.resize()).observe($('chart'))
  $('desk-view').addEventListener('change',e=>{
    if(e.target.id==='resource-pick'){
      for(const row of $('desk-view').querySelectorAll('[data-resource-actions]'))row.hidden=row.dataset.resourceActions!==e.target.value
    }
    if(['runtime-job','ops-role'].includes(e.target.id))remember()
    if(e.target.id==='runtime-job'||e.target.id==='ops-job'){
      const url=new URL(location.href)
      url.searchParams.set('job',e.target.value)
      history.replaceState(history.state,'',url)
      refreshDesk(view)
      $(e.target.id)?.focus({preventScroll:true})
    }
    if(e.target.id==='ops-role'){
      switchRole(e.target.value)
      refreshDesk(view)
      $('ops-role')?.focus({preventScroll:true})
    }
  })
  document.addEventListener('click',e=>{
    const next=e.target.closest('#desk-view [data-follow-role]')
    if(next){
      remember()
      const {followRole,destination,followAction,key,sku}=next.dataset
      const job=next.closest('[data-job]').dataset.job
      const u=new URL(location.href)
      u.searchParams.set('job',job)
      history.replaceState(history.state,'',u)
      switchRole(followRole)
      switchArea(destination)
      refreshDesk(view)
      if(!followAction)return
      // Reuse the station's current action and modal. Never submit a transaction
      // from navigation or fall through to a different order after a refresh.
      const button=[...$('desk-view').querySelectorAll('[data-task]')].find(b=>
        b.dataset.task===followAction&&b.dataset.arg===key)
      if(!button)return toast('待办已更新，请核对工单和工位状态',true)
      button.click()
      const pick=followAction==='ops-task'?'job':sku?'sku':null
      if(!pick||!dialog.open)return
      const select=$('modal-form').elements.namedItem(pick)
      const wanted=sku||job
      if(!select||![...select.options].some(x=>x.value===wanted)){
        hide()
        return toast('这项任务已更新，请重新选择工单',true)
      }
      select.value=wanted
      select.dispatchEvent(new Event('change'))
      return
    }
    const profile=e.target.closest('#desk-view [data-ops-role]')
    if(profile){
      switchRole(profile.dataset.opsRole)
      refreshDesk(view)
      const target=profile.dataset.focusToken&&$('desk-view').querySelector('[data-task=dispatch-info][data-arg="'+profile.dataset.focusToken+'"]')
      if(target){target.focus();return}
      $('ops-role')?.focus({preventScroll:true})
      return
    }
    const area=e.target.closest('#desk-view [data-domain]')
    if(area){
      switchArea(area.dataset.domain)
      refreshDesk(view)
      $('desk-view').querySelector('[data-domain][aria-pressed=true]')?.focus({preventScroll:true})
      return
    }
    const task=e.target.closest('#desk-view [data-task]')
    if(task){
      e.preventDefault()
      if(task.dataset.leave)closeDesk()
      if(task.dataset.task==='back')refreshDesk(view)
      else emit(task.dataset.task,task.dataset.arg??'')
      return
    }
    const button=e.target.closest('[data-act]')
    if(button?.dataset.act==='desk'&&dialog.open)hide()
    if(button?.dataset.act==='tab')panel('tab')
    if(button) {e.preventDefault(); emit(button.dataset.act,['seek','watch'].includes(button.dataset.act)?Number(button.dataset.arg):button.dataset.arg??'')}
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
  if(!playing&&view)savePosition()
  if(playing){
    let last=performance.now()
    animation=setInterval(()=>{ const t=performance.now(); tick(t-last); last=t },50)
  }
}
let polling
window.studio={
  showDesk:key=>showDesk(key,view),
  icon,listen,animate,action,draw,cursor,frame,emptyLive,toast,runs,close:hide,error:fail,
  elapsedArchive,restoreDraft,
  initialShadow:()=>!!new URLSearchParams(location.search).get('shadow'),
  initialDesk,restorePlayback:()=>restorePlayback(emit,msg=>modal('无法恢复回放','<p>'+esc(msg)+'</p>')),
  openPreview:()=>!hasPlayback()&&isFactory()&&new URLSearchParams(location.search).get("view")==="scene",
  firstWork:()=>observeMachine(new URLSearchParams(location.search).get('machine'))??-1,
  shadow(catalog){shadowView(modal,catalog.sessions)},
  releases(catalog){editRelease=releaseView(view.run,catalog,modal,apply,emit)},
  validation(data){
    if($('report')){
      $('report').innerHTML=validationView(data)
      $('problem').textContent=''
      $('report').parentElement.scrollTop=0
    }
  },
  next(ms){return view.run.events.find(e=>e.time_ms>ms)?.time_ms??view.run.status.time_ms},
  previous(ms){return view.run.events.findLast(e=>e.time_ms<ms)?.time_ms??0},
  prepareMode,speed,request:sendRequest,setRate(rate){$('rate').value=rate},
  captureEdit(spec){return captureEdit(workspace(),spec)},draftData,
  historyData(target,head){
    const data=draftData(target,captureEdit(workspace(),target))
    if(head.linkedPrior===target.source){
      data.inverseOf=head.source
      data.redo=head.linkedOperation==='undo'
    }
    return data
  },
  poll(done,afterCommand=false){
    clearInterval(polling)
    const update=r=>{connectivity(!r);done(r);if(!r)connectivity(true)}
    // Do not expose the next station action against the pre-command state.
    // An in-flight periodic read may predate the acknowledgement.
    const form=afterCommand&&dialog.open&&$('modal-form')
    if(form){
      for(const b of form.querySelectorAll('button'))b.disabled=true
      $('problem').textContent='回执已确认，正在核对现场状态…'
    }
    poll(r=>{
      update(r)
      if(form&&form.isConnected&&dialog.open)hide()
    },afterCommand)
    polling=setInterval(()=>view.mode==='live'?poll(update):clearInterval(polling),2000)
  },
  acknowledge(ack,payload){
    if(isFactory()){
      return toast(recordReceipt(projectId,ack,payload))
    }
    toast(ack.dispatches.length?ack.dispatches.map(d=>`${d.order} → ${d.resource} · token ${d.token}`).join('，'):'生产事件已记录')
  }
}
loadGoeteia('/studio.wasm').catch(err=>{
  $('boot').textContent='工作台加载失败，请使用支持 Wasm GC 的现代浏览器。'
  console.error(err)
})
