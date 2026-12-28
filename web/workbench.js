import {esc,table} from './ui.js'
import {api,workspace} from './projects.js'
import {mountUnitAssets} from './unit-assets.js'
import {engineeringIndex,ancestry,matchesPrefix} from './workbench-model.js'
import {engineering} from './workbench-engineering.js'
import {option,report} from './workbench-report.js'
import registry from '../adapters/operations.json' with {type:'json'}
import './workbench.css'
import {mountPlanning} from './planning.js'
import {frame} from './workspaces/frame.js'
import {positions,restore} from './workspaces/shared.js'
import {newLab,runBranch} from './workspaces/lab.js'
import './workspaces/prototype.css'
import './workspaces/drawing.css'
import './workspaces/integration.css'
import {newSelection,changeEvidence,jobEvidence,flowReport} from './job-evidence.js'

const tabs={engineering:'制造工程',plan:'生产计划',roles:'制造执行',history:'制造分析',trial:'制造推演'}
const timedTabs=['roles','runtime','trial','history']
const titles={engineering:'工程对象',plan:'生产计划与工单',flow:'工单履约推演',intake:'计划接单试算',trial:'试制验证',roles:'制造工作台',runtime:'运行监控',history:'分析追溯',standards:'标准与治理',assets:'制造单元资产'}
// Workstation controls and facts share one workspace. The authenticated
// terminal is independent of the read-only role selector used in trials.

// Each mount owns one project/source. Live refreshes can retain filters but not
// results. A detached mount cannot display a late preview in another version.
export function mountWorkbench(root,view,desk,task,previous,readiness){
  const {run,mode}=view,live=mode==='live',q=new URLSearchParams(location.search)
  const same=previous?.desk===desk&&previous.mode===mode&&previous.revision===run.revision
  const index=live?null:engineeringIndex(run.model)
  const engineeringDesk=!live&&desk==='dev'
  const available=Object.keys(tabs).filter(k=>engineeringDesk?k!=='plan'||!workspace().production:['roles','history'].includes(k))
  const tools=root.parentElement.querySelector('.wb-console')
  const station=tools?.querySelector('.ops-workspace')?.dataset.role
  const opsMenu=tools?.querySelector('.ops-menu')
  const role=station||q.get('role'),assets=engineeringDesk&&!workspace().production
  const initial=q.get('panel'),start=available.includes(initial)||initial==='runtime'||initial==='assets'&&assets?initial:engineeringDesk?'engineering':desk==='floor'?'roles':'runtime'
  const jobParam=q.get('job'),jobChanged=same&&jobParam!==previous.jobParam
  root.classList.toggle('o2',assets)
  const state={desk,mode,revision:run.revision,index,professional:assets,
    study:same?previous.study:{tab:q.has('through')||q.has('job')?2:0,mode:0,filter:0},flat:same?previous.flat:0,zoom:same?previous.zoom:1,
    lab:same&&previous.basis===run.source&&previous.script===run.scenario?previous.lab:newLab(),basis:run.source,script:run.scenario,
    tab:same?previous.tab:start,intake:same?previous.intake:null,
    flow:same?previous.flow:null,facts:same?previous.facts:null,returnPlan:same?previous.returnPlan:'receipt',
    fx:same?previous.fx:{area:'home',scope:'all',query:'',panel:'events',key:'',token:null},asset:same?previous.asset:'',
    role:station||(same?previous.role:Object.hasOwn(registry.roles,role)?role:'operator'),
    jobParam,job:same&&!jobChanged?previous.job:jobParam,lot:same&&!jobChanged?previous.lot:'',
    query:same?previous.query:'',folded:same?previous.folded:new Set(),key:index?.initial.key}
  if(index){
    if(same&&index.nodes.has(previous.key))state.key=previous.key
    if(same&&previous.basis!==run.source&&index.nodes.has(run.engineeringFocus)){
      state.key=run.engineeringFocus;state.query=''
      for(const n of ancestry(index.nodes.get(state.key)))state.folded.delete(n.key)
    }
    if(!same)for(const n of index.nodes.values())if(n.type==='place'||n.type==='recipe')state.folded.add(n.key)
  }
  const times=live?[]:[...new Set(run.events.map(e=>e.time_ms))].filter(t=>t<run.status.time_ms)
  const through=q.get('through')
  const requested=through!=null&&/^\d+$/.test(through)&&Number.isSafeInteger(Number(through))&&Number(through)<=run.status.time_ms
  if(requested&&Number(through)<run.status.time_ms&&!times.includes(Number(through)))times.push(Number(through))
  times.sort((a,b)=>a-b)
  let snapshot=run,at='',waiting=false,error='',request=0
  let routeObserver,priorSection
  const offsetsByTab=new Map()
  function draw(focus){
    if(!root.isConnected)return
    if(assets&&priorSection)offsetsByTab.set(priorSection,positions(root))
    priorSection=state.tab+(state.facts?':inspect':'')
    routeObserver?.disconnect()
    const scroll=root.querySelector('.wb-scroll')?.scrollTop??0
    const offsets=['.fx-rail','.fx-center','.fx-info','.fx-queue'].map(k=>[k,root.querySelector(k)?.scrollTop||0])
    const timed=!live&&timedTabs.includes(state.tab)
    const sample=timed?snapshot:run
    const picker=timed?`<label>试制时点<select data-pick="time">${option('','期末 '+run.status.time_ms+' ms',at)}${times.map(t=>option(String(t),t+' ms',at)).join('')}</select></label>`:''
    const active=({standards:'engineering',assets:'engineering',runtime:'roles',intake:'trial',flow:'trial'})[state.tab]||state.tab
    const planContext=['plan','intake','flow'].includes(state.tab)
    const inspectable=['roles','history'].includes(state.tab)
    const inspecting=inspectable&&state.facts
    const tab=(key,label)=>`<button type="button" data-tab-name="${key}" aria-pressed="${active===key||state.tab===key}">${label}</button>`
    const header=assets?'':`<div class="wb-bar"><div class="wb-tabs" role="group" aria-label="工作目的">${available.map(k=>tab(k,tabs[k])).join('')}</div>
      ${active==='roles'?`<div class="wb-actions" role="group" aria-label="制造执行"><button type="button" data-tab-name="station" aria-pressed="${state.tab==='roles'}">岗位工作台</button>${tab('runtime','运行监控')}</div>`:''}
      ${inspectable?`<button type="button" data-facts>${inspecting?'返回原记录':'按工单核对凭据'}</button>`:''}
      <h1>${titles[state.tab]}</h1><small>${state.tab==='flow'?'隔离存档 / 非现场':live?'现场 R'+esc(run.revision)+(workspace().production||desk==='engine'?' / 只读':' / 开发环境'):'草稿预演 / 不影响生产'}　v${esc(state.tab==='flow'?state.flow.report.manifest.model:run.model.version)}</small>
      <div class="wb-context">${picker}${assets&&!planContext?tab('assets','单元资产'):''}${engineeringDesk&&!planContext?tab('standards','标准与治理')+task('back','工艺图','',true):desk==='floor'?task('desk','查看运行记录','runtime'):''}${live&&tools?'<button type="button" data-console>查看'+(desk==='floor'?'岗位作业':'执行依据')+'</button>':''}${live&&desk==='floor'?task('mode','现场控制台','live',true):''}${!live&&state.tab==='engineering'?task('mode','预演草稿','sim',true)+task('mode','历史回放','history'):''}</div></div>`
    let body
    if(state.tab==='plan')body='<section class="wb-plan"></section>'
    else if(state.tab==='flow')body=flowReport(state.flow.report,state.flow.selection)
    else if(state.tab==='intake'){
      const {input,manifest,intake}=state.intake
      body=`<section class="wb-report"><div class="wb-actions"><button type="button" data-tab-name="plan-return">返回原方案</button><strong>${esc(input.title)}</strong></div>
        <p>隔离接单回执 · ${esc(input.project)} / 工程代次 ${input.generation} / 模型 v${manifest.model}</p>
        ${table(['工单','产品','工艺','数量','请求','仿真事件'],intake.map(({event:e,request_id,seq})=>[e[2],e[3],e[9],e[5]+' '+e[4],request_id,'#'+seq]))}
        <p>内核已在独立试算中接收上述工单。未投放、未派工，不代表现场接单、可用库存或交付承诺。</p></section>`
    }
    else if(run.status.seq<0||timed&&waiting)body='<p role="status">正在读取内核快照…</p>'
    else if(timed&&error)body=`<p role="alert">${esc(error)} 请重新选择时点。</p>`
    else if(inspecting)body=`<section class="wb-report">${jobEvidence({...sample.status,events:sample.events},state.facts)}</section>`
    else if(state.tab==='engineering')body=engineering(state,run.model,task)
    else if(state.tab==='assets'&&assets)body='<section class="wb-assets"></section>'
    else {
      const content=report(state,sample,live,task,sample!==run)
      body=assets?content:`<section class="wb-report">${state.tab==='history'&&state.returnRow?'<button type="button" data-fx-back>返回原任务</button>':''}${content}</section>`
    }
    root.toggleAttribute('data-partial',timed&&!!at)
    root.innerHTML=assets?frame({state,active,project:workspace(),run,sample,picker,body,task,inspecting,partial:!!at,loading:run.status.seq<0||timed&&(waiting||error)}):header+body
    if(state.tab==='plan')mountPlanning(root.querySelector('.wb-plan'),workspace(),run,api,(result,job,trigger)=>{
      state.returnPlan=trigger||'receipt'
      if(result.kind==='isolated-fulfillment'){
        state.flow={report:result,selection:newSelection(job)};state.tab='flow'
      }else{state.intake=result;state.tab='intake'}
      draw(['tab-name','plan-return'])
      root.closest('#desk-view')?.scrollTo(0,0)
    })
    if(assets)restore(root,offsetsByTab.get(priorSection))
    if(focus?.[0]==='object'){
      const step=root.querySelector('.process-line [aria-pressed=true]')
      if(step)step.parentElement.scrollLeft+=step.getBoundingClientRect().left-step.parentElement.getBoundingClientRect().left+(step.clientWidth-step.parentElement.clientWidth)/2
    }
    const ready=root.querySelector('.readiness')
    if(ready)readiness(ready,run)
    if(tools){
      tools.hidden=!!inspecting||state.tab!==(desk==='floor'?'roles':'runtime')
      if(!live&&(waiting||at||error))tools.remove()
      else if(tools.hidden||desk==='engine')root.parentElement.append(tools)
      else if(desk==='floor'){
        const rail=root.querySelector('.fx-rail'),center=root.querySelector('.fx-center')
        if(!rail){
          if(station)root.querySelector('[data-pick=role]')?.closest('label')?.remove()
          if(opsMenu)tools.querySelector('.ops-workspace').prepend(opsMenu)
          root.parentElement.append(tools)
        }else{
          if(opsMenu){
            rail.querySelector('[data-pick=role]').closest('label').remove()
            rail.append(opsMenu)
          }
          if(root.querySelector('[data-fx-row]'))center.append(tools)
          else center.prepend(tools)
        }
      }
    }
    if(focus?.[0]?.startsWith('fx-'))for(const [k,y] of offsets){const v=root.querySelector(k);if(v)v.scrollTop=y}
    const pane=root.querySelector('.wb-assets')
    if(pane)mountUnitAssets(pane,run,state,task)
    const tree=root.querySelector('.wb-scroll')
    if(tree)tree.scrollTop=scroll
    if(focus?.[0]==='route-step'){
      root.querySelector('.process-line [aria-pressed=true]')?.focus({preventScroll:true})
      root.querySelector('.wb-tree [aria-pressed=true]')?.scrollIntoView({block:'nearest'})
    }else if(focus){
      const element=[...root.querySelectorAll('[data-'+focus[0]+']')].find(el=>el.getAttribute('data-'+focus[0])===focus[1])
      element?.focus({preventScroll:true})
      if(focus[0]==='object'||focus[0]==='fx-row')element?.scrollIntoView({block:'nearest'})
      if(focus[0]==='fx-search')element?.setSelectionRange(state.fx.query.length,state.fx.query.length)
    }
    const line=root.querySelector('.fx-route')
    if(line&&root.querySelector('[data-fx-pages]')){
      const current=line.querySelector('[aria-pressed=true]'),pages=root.querySelector('[data-fx-pages]')
      const bounds=()=>{
        const end=line.scrollWidth-line.clientWidth
        pages.hidden=end<=0
        pages.firstElementChild.disabled=line.scrollLeft<=0
        pages.lastElementChild.disabled=line.scrollLeft>=end-1
      }
      line.onscroll=bounds
      pages.onclick=e=>{
        const direction=e.target.closest('button')?.dataset.fxScroll
        if(direction)line.scrollLeft+=Number(direction)*line.clientWidth*.8
      }
      const position=()=>{
        if(current)line.scrollLeft=current.offsetLeft-line.offsetLeft-line.clientWidth/2+current.clientWidth/2
        else line.scrollLeft=line.scrollWidth
        bounds()
      }
      position();routeObserver=new ResizeObserver(position);routeObserver.observe(line)
    }
  }
  async function preview(value){
    const id=++request
    at=value;error='';waiting=!!value;snapshot=run
    const url=new URL(location.href)
    if(at)url.searchParams.set('through',at);else url.searchParams.delete('through')
    if(url.searchParams.has('panel')||at)url.searchParams.set('panel',state.tab)
    history.replaceState(history.state,'',url)
    draw(['pick','time'])
    if(!value)return
    const trial=await api('/api/preview',{source:run.source,scenario:run.scenario,through_ms:Number(value)})
    if(id!==request||!root.isConnected)return
    waiting=false
    if(trial.scenario===run.scenario&&matchesPrefix(run,trial,Number(value)))snapshot=trial
    else error=trial.error||'预演与当前事件记录不一致，未显示期末数据。'
    if(timedTabs.includes(state.tab))draw(['pick','time'])
  }
  const selection=()=>state.tab==='flow'?state.flow.selection:state.facts
  function origin(){
    if(state.facts)return {job:state.facts.job,lot:state.facts.lot,asset:state.facts.machine}
    if(state.tab==='history')return {job:state.job,lot:state.lot}
    if(state.tab==='engineering'){
      const node=index.nodes.get(state.key)
      return {object:node.label,asset:node.type==='asset'?node.obj.id:null}
    }
    const data=root.querySelector('[data-dispatch-context]')?.dataset.dispatchContext
    return data?JSON.parse(data):{}
  }
  const inspect=()=>{
    const {job,lot}=origin()
    return {...newSelection(job),lot:lot||''}
  }
  root.onsubmit=e=>{
    if(e.target.hasAttribute('data-lab-edit')){
      e.preventDefault()
      const data=Object.fromEntries(new FormData(e.target)),lab=state.lab
      if(!data.name.trim()){lab.error='请输入场景名称。';return draw()}
      lab.scenario={...data,name:data.name.trim(),start:Number(data.start),duration:Number(data.duration)}
      lab.editing=false;lab.result=null;lab.error='';return draw(['lab','run'])
    }
    if(!e.target.hasAttribute('data-evidence-search'))return
    e.preventDefault();changeEvidence(selection(),'query',new FormData(e.target).get('key').trim());draw()
    root.querySelector('[data-evidence-search] input')?.focus()
  }
  root.onkeydown=e=>{
    const target=e.target.closest('[data-geometry]')
    if(target&&['Enter',' '].includes(e.key)){e.preventDefault();target.dispatchEvent(new MouseEvent('click',{bubbles:true}))}
    if(e.key==='Escape'&&root.querySelector('.pl-editor'))root.querySelector('[data-plan=cancel]')?.click()
  }
  root.onclick=e=>{
    const button=e.target.closest('button,[data-geometry]')
    if(!button)return
    const d=button.dataset,object=d.object||d.geometry,fold=d.fold,tabName=d.tabName
    const study=state.study,lab=state.lab
    if(d.engReturn!=null)return root.querySelector('nav [data-tab-name=engineering]').click()
    if(d.helpOpen!=null)return root.querySelector('[data-workspace-help]').showModal()
    if(d.helpClose!=null)return root.querySelector('[data-workspace-help]').close()
    if(button.closest('[data-workspace-help]'))root.querySelector('[data-workspace-help]').close()
    if(d.backList!=null){
      const page=button.closest('.wb-plan')||root
      const origin=page.dataset.origin&&page.querySelector(page.dataset.origin)
      const dest=origin||page.querySelector('article button');dest?.focus();dest?.scrollIntoView({block:'center'});return
    }
    if(d.routePanel!=null){state.routePanel=+d.routePanel;return draw(['route-panel',d.routePanel])}
    if(d.flat!=null){state.flat=+d.flat;return draw(['flat',d.flat])}
    if(d.zoom!=null){state.zoom=d.zoom==='reset'?1:Math.max(.5,Math.min(3,state.zoom+(d.zoom==='in'?.25:-.25)));return draw(['zoom',d.zoom])}
    if(d.toLab!=null){
      state.fromLab={tab:state.tab,facts:state.facts,origin:origin()}
      state.tab='trial';state.facts=null;lab.tab=0
      return draw(['lab-tab','0'])
    }
    if(d.labBack!=null){
      const {tab,facts}=state.fromLab
      state.tab=tab;state.facts=facts;state.fromLab=null;return draw(['to-lab',''])
    }
    if(d.labTab!=null){lab.tab=+d.labTab;return draw(['lab-tab',d.labTab])}
    if(d.lab==='edit'){
      lab.tab=0;lab.editing=true;lab.error=''
      if(!lab.draft.asset&&state.fromLab?.origin.asset)lab.draft.asset=state.fromLab.origin.asset
      draw();return root.querySelector('[data-lab-edit] input')?.focus()
    }
    if(d.lab==='cancel'){lab.editing=false;lab.error='';return draw(['lab','edit'])}
    if(d.lab==='run'&&!at)return runBranch(lab,run,api,draw)
    if(d.studyTab!=null){state.facts=null;study.tab=+d.studyTab;return draw(['study-tab',d.studyTab])}
    if(d.perf!=null){study.mode=+d.perf;return draw(['perf',d.perf])}
    if(d.visit!=null){study.visit=d.visit;return draw(['visit',d.visit])}
    if(d.readingFilter!=null){study.filter=+d.readingFilter;return draw(['reading-filter',d.readingFilter])}
    if(d.reading!=null){study.reading=+d.reading;study.filter=0;draw(['reading',d.reading]);root.querySelector('[data-reading][aria-pressed=true]')?.scrollIntoView({block:'nearest'});return}
    if(d.decisionFilter!=null){state.fx.onlyDecisions=!state.fx.onlyDecisions;return draw(['decision-filter','1'])}
    if(d.areaOpen){
      if(d.areaOpen==='monitor')return root.querySelector('[data-tab-name=runtime]').click()
      if(['inbox','home','alerts','handover'].includes(d.areaOpen)){
        state.facts=null;state.fx.area=d.areaOpen;state.fx.scope='all';state.fx.onlyDecisions=false
      }else{
        state.facts??=inspect();changeEvidence(state.facts,'area',d.areaOpen)
      }
      return draw(['area-open',d.areaOpen])
    }
    if(button.hasAttribute('data-facts')){
      if(state.facts)state.facts=null
      else{
        state.facts=assets?inspect():newSelection(state.tab==='history'?state.job:root.querySelector('[data-fx-row][aria-pressed=true]')?.dataset.fxJob)
        state.facts.area='trace'
      }
      return draw(['facts',''])
    }
    if(button.dataset.evidence){changeEvidence(selection(),'area',button.dataset.evidence);return draw(['evidence',button.dataset.evidence])}
    if(button.hasAttribute('data-console')){
      state.tab=desk==='floor'?'roles':'runtime';draw()
      tools.scrollIntoView({block:'start'});tools.querySelector('select,button')?.focus({preventScroll:true});return
    }
    if(tabName){
      const target=tabName==='station'?'roles':tabName==='plan-return'?'plan':tabName
      if(state.tab===target)return
      if(root.querySelector('.wb-assets')?.canLeave?.()===false)return
      state.tab=target;state.returnRow=false;state.facts=null;state.fromLab=null
      if(target==='history'&&at)state.study.tab=2
      if(engineeringDesk){
        const url=new URL(location.href)
        url.searchParams.set('panel',target)
        history.replaceState(history.state,'',url)
      }
      draw(tabName==='plan-return'?['plan',state.returnPlan]:['tab-name',tabName])
      if(tabName==='plan-return')root.querySelector(`[data-plan=${state.returnPlan}]`)?.scrollIntoView({block:'nearest'})
    }
    const {fxScope,fxRow,fxToken,fxPanel,fxTrace,fxBack}=button.dataset,fx=state.fx
    if(fxScope){fx.scope=fxScope;fx.token=null;fx.key='';draw(['fx-scope',fxScope])}
    if(fxRow){fx.key=fxRow;fx.token=null;draw(['fx-row',fxRow])}
    if(fxToken!=null||d.decisionToken!=null){fx.key=root.querySelector('[data-fx-row][aria-pressed=true]')?.dataset.fxRow;fx.token=Number(fxToken??d.decisionToken);draw(['fx-token',String(fx.token)])}
    if(d.investigate!=null){
      const target=root.querySelector('[data-fx-trace]');if(!target)return
      ;[state.job,state.lot]=JSON.parse(target.dataset.fxTrace)
      state.returnRow=true;state.tab='history';Object.assign(study,{tab:1,filter:0,reading:+d.investigate});return draw(['reading',d.investigate])
    }
    if(fxPanel){fx.panel=fxPanel;draw(['fx-panel',fxPanel])}
    if(fxTrace){
      fx.key=root.querySelector('[data-fx-row][aria-pressed=true]').dataset.fxRow
      ;[state.job,state.lot]=JSON.parse(fxTrace);state.study.tab=2;state.returnRow=true;state.tab='history';draw(['fx-back',''])
    }
    if(fxBack!=null){state.tab='roles';state.returnRow=false;state.facts=null;draw(['fx-row',fx.key])}
    if(fold){
      if(state.folded.has(fold))state.folded.delete(fold)
      else state.folded.add(fold)
      draw(['fold',fold])
    }
    if(object){
      state.key=object
      if(!button.closest('.wb-tree'))state.query=''
      for(const n of ancestry(index.nodes.get(object)))state.folded.delete(n.key)
      draw([button.closest('.process-line')?'route-step':'object',object])
    }
  }
  root.oninput=e=>{
    if(e.target.closest('[data-lab-edit]'))state.lab.draft[e.target.name]=e.target.value
    if(e.target.hasAttribute('data-fx-search')&&!e.isComposing){state.fx.query=e.target.value;state.fx.token=null;return draw(['fx-search',''])}
    if(!e.target.hasAttribute('data-search')||e.isComposing)return
    state.query=e.target.value
    const pos=e.target.selectionStart
    draw(['search',''])
    root.querySelector('[data-search]').setSelectionRange(pos,pos)
  }
  root.oncompositionend=e=>root.oninput(e)
  root.onchange=e=>{
    const key=e.target.dataset.pick,value=e.target.value
    const pick=e.target.dataset.evidencePick
    if(pick){changeEvidence(selection(),pick,value);return draw(['evidence-pick',pick])}
    if(key==='time')return preview(value)
    if(key==='route'&&index&&value){
      const node=index.nodes.get(value);if(!node)return
      state.key=value;state.query='';for(const n of ancestry(node))state.folded.delete(n.key)
      draw(['object',value]);return
    }
    if(!['job','lot','role'].includes(key)||!value&&key!=='lot')return
    if(key==='job'||key==='lot'){state.study.reading=null;state.study.visit=null}
    if(key==='job')state.lot=''
    if(key==='role'){
      state.fx.key='';state.fx.token=null
    }
    state[key]=value
    draw(['pick',key])
  }
  if(!live&&through!=null&&timedTabs.includes(state.tab)){
    if(requested)preview(Number(through)===run.status.time_ms?'':String(Number(through)))
    else {at=through||'invalid';error='时点无效或超出试制区间。';draw()}
  }else draw(same?previous.focus:null)
  return state
}
