import {esc} from './ui.js'
import {api,workspace} from './projects.js'
import {mountUnitAssets} from './unit-assets.js'
import {engineeringIndex,ancestry,matchesPrefix} from './workbench-model.js'
import {engineering} from './workbench-engineering.js'
import {option,report} from './workbench-report.js'
import registry from '../adapters/operations.json' with {type:'json'}
import './workbench.css'

const tabs={engineering:'制造工程',trial:'仿真验证',roles:'制造运营',runtime:'运行监控',history:'分析追溯'}
const titles={engineering:'工程对象',trial:'试制验证',roles:'制造工作台',runtime:'运行监控',history:'分析追溯',standards:'标准与治理',assets:'制造单元资产'}
// Workstation controls and facts share one workspace. The authenticated
// terminal is independent of the read-only role selector used in trials.

// Each mount owns one project/source. Live refreshes can retain filters but not
// results. A detached mount cannot display a late preview in another version.
export function mountWorkbench(root,view,desk,task,previous,readiness){
  const {run,mode}=view,live=mode==='live',q=new URLSearchParams(location.search)
  const same=previous?.desk===desk&&previous.mode===mode&&previous.revision===run.revision
  const index=live?null:engineeringIndex(run.model)
  const engineeringDesk=!live&&desk==='dev'
  const available=Object.keys(tabs).filter(k=>engineeringDesk||['runtime','roles','history'].includes(k))
  const tools=root.parentElement.querySelector('.wb-console')
  const station=tools?.querySelector('.ops-workspace')?.dataset.role
  const opsMenu=tools?.querySelector('.ops-menu')
  const role=station||q.get('role'),assets=engineeringDesk&&!workspace().production
  const initial=q.get('panel'),start=available.includes(initial)||initial==='assets'&&assets?initial:engineeringDesk?'engineering':desk==='floor'?'roles':'runtime'
  const jobParam=q.get('job'),jobChanged=same&&jobParam!==previous.jobParam
  const state={desk,mode,revision:run.revision,index,tab:same?previous.tab:start,
    fx:same?previous.fx:{scope:'all',query:'',panel:'events',key:'',token:null},asset:same?previous.asset:'',
    role:station||(same?previous.role:Object.hasOwn(registry.roles,role)?role:'operator'),
    jobParam,job:same&&!jobChanged?previous.job:jobParam,lot:same&&!jobChanged?previous.lot:'',
    query:same?previous.query:'',folded:same?previous.folded:new Set(),key:index?.initial.key}
  if(index){
    if(same&&index.nodes.has(previous.key))state.key=previous.key
    if(!same)for(const n of index.nodes.values())if(n.type==='place'||n.type==='recipe')state.folded.add(n.key)
  }
  const times=live?[]:[...new Set(run.events.map(e=>e.time_ms))].filter(t=>t<run.status.time_ms)
  const through=q.get('through')
  const requested=through!=null&&/^\d+$/.test(through)&&Number.isSafeInteger(Number(through))&&Number(through)<=run.status.time_ms
  if(requested&&Number(through)<run.status.time_ms&&!times.includes(Number(through)))times.push(Number(through))
  times.sort((a,b)=>a-b)
  let snapshot=run,at='',waiting=false,error='',request=0
  let routeObserver
  function draw(focus){
    routeObserver?.disconnect()
    const scroll=root.querySelector('.wb-scroll')?.scrollTop??0
    const offsets=['.fx-rail','.fx-center','.fx-info','.fx-queue'].map(k=>[k,root.querySelector(k)?.scrollTop||0])
    const timed=!live&&!['engineering','standards','assets'].includes(state.tab)
    const sample=timed?snapshot:run
    const picker=timed?`<label>试制时点<select data-pick="time">${option('','期末 '+run.status.time_ms+' ms',at)}${times.map(t=>option(String(t),t+' ms',at)).join('')}</select></label>`:''
    const active=['standards','assets'].includes(state.tab)?'engineering':state.tab
    const tab=(key,label)=>`<button type="button" data-tab-name="${key}" aria-pressed="${active===key||state.tab===key}">${label}</button>`
    const header=`<div class="wb-bar"><div class="wb-tabs" role="group" aria-label="工作目的">${available.map(k=>tab(k,tabs[k])).join('')}</div>
      <h1>${titles[state.tab]}</h1><small>${live?'现场 R'+esc(run.revision)+(workspace().production||desk==='engine'?' / 只读':' / 开发环境'):'草稿预演 / 不影响生产'}　v${esc(run.model.version)}</small>
      <div class="wb-context">${picker}${assets?tab('assets','单元资产'):''}${engineeringDesk?tab('standards','标准与治理')+task('back','工艺图','',true):desk==='floor'?task('desk','查看运行记录','runtime'):''}${live&&tools?'<button type="button" data-console>查看'+(desk==='floor'?'岗位作业':'执行依据')+'</button>':''}${live&&desk==='floor'?task('mode','现场控制台','live',true):''}${!live&&state.tab==='engineering'?task('mode','预演草稿','sim',true)+task('mode','历史回放','history'):''}</div></div>`
    let body
    if(run.status.seq<0||timed&&waiting)body='<p role="status">正在读取内核快照…</p>'
    else if(timed&&error)body=`<p role="alert">${esc(error)} 请重新选择时点。</p>`
    else if(state.tab==='engineering')body=engineering(state,run.model,task)
    else if(state.tab==='assets'&&assets)body='<section class="wb-assets"></section>'
    else body=`<section class="wb-report">${state.tab==='history'&&state.returnRow?'<button type="button" data-fx-back>返回原任务</button>':''}${report(state,sample,live,task,sample!==run)}</section>`
    root.toggleAttribute('data-partial',timed&&!!at)
    root.innerHTML=header+body
    const ready=root.querySelector('.readiness')
    if(ready)readiness(ready,run)
    if(tools){
      tools.hidden=state.tab!==(desk==='floor'?'roles':'runtime')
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
    if(focus){
      const element=[...root.querySelectorAll('[data-'+focus[0]+']')].find(el=>el.getAttribute('data-'+focus[0])===focus[1])
      element?.focus({preventScroll:true})
      if(focus[0]==='object'||focus[0]==='fx-row')element?.scrollIntoView({block:'nearest'})
      if(focus[0]==='fx-search')element?.setSelectionRange(state.fx.query.length,state.fx.query.length)
    }
    const line=root.querySelector('.fx-route')
    if(line){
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
    if(!['engineering','standards','assets'].includes(state.tab))draw(['pick','time'])
  }
  root.onclick=e=>{
    const button=e.target.closest('button')
    if(!button)return
    const {object,fold,tabName}=button.dataset
    if(button.hasAttribute('data-console')){
      state.tab=desk==='floor'?'roles':'runtime';draw()
      tools.scrollIntoView({block:'start'});tools.querySelector('select,button')?.focus({preventScroll:true});return
    }
    if(tabName){
      if(state.tab===tabName)return
      if(root.querySelector('.wb-assets')?.canLeave?.()===false)return
      state.tab=tabName;state.returnRow=false;draw(['tab-name',tabName])
    }
    const {fxScope,fxRow,fxToken,fxPanel,fxTrace,fxBack}=button.dataset,fx=state.fx
    if(fxScope){fx.scope=fxScope;fx.token=null;fx.key='';draw(['fx-scope',fxScope])}
    if(fxRow){fx.key=fxRow;fx.token=null;draw(['fx-row',fxRow])}
    if(fxToken!=null){fx.key=root.querySelector('[data-fx-row][aria-pressed=true]')?.dataset.fxRow;fx.token=Number(fxToken);draw(['fx-token',fxToken])}
    if(fxPanel){fx.panel=fxPanel;draw(['fx-panel',fxPanel])}
    if(fxTrace){
      fx.key=root.querySelector('[data-fx-row][aria-pressed=true]').dataset.fxRow
      ;[state.job,state.lot]=JSON.parse(fxTrace);state.returnRow=true;state.tab='history';draw(['fx-back',''])
    }
    if(fxBack!=null){state.tab='roles';state.returnRow=false;draw(['fx-row',fx.key])}
    if(fold){
      if(state.folded.has(fold))state.folded.delete(fold)
      else state.folded.add(fold)
      draw(['fold',fold])
    }
    if(object){
      state.key=object
      if(!button.closest('.wb-tree'))state.query=''
      for(const n of ancestry(index.nodes.get(object)))state.folded.delete(n.key)
      draw(['object',object])
    }
  }
  root.oninput=e=>{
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
    if(key==='time')return preview(value)
    if(key==='route'&&index&&value){
      const node=index.nodes.get(value);if(!node)return
      state.key=value;state.query='';for(const n of ancestry(node))state.folded.delete(n.key)
      draw(['object',value]);return
    }
    if(!['job','lot','role'].includes(key)||!value&&key!=='lot')return
    if(key==='job')state.lot=''
    if(key==='role'){
      state.fx.key='';state.fx.token=null
    }
    state[key]=value
    draw(['pick',key])
  }
  if(!live&&through!=null&&['roles','trial','runtime','history'].includes(state.tab)){
    if(requested)preview(Number(through)===run.status.time_ms?'':String(Number(through)))
    else {at=through||'invalid';error='时点无效或超出试制区间。';draw()}
  }else draw(same?previous.focus:null)
  return state
}
