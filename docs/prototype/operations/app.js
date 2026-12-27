import {btn,ib,icon,choice,show,dialog,action,archiveLabel,note} from './shared.js'
import {planSource,planPage,planTools,planInput,planFocus,planAction,reviewJump,restoreReview} from './plan.js'
import {recordSource,recordTools,recordAction,executionPage,analysisPage,recordContext,capture,restore,openDesk,openWatch} from './records.js'
import {scenarioTools,scenarioSource,scenariosPage,scenarioAction,enterScenario,reportJump,returnReport} from './scenarios.js'

import {engineering,project,explainIDE} from './engineering.js'

const pages={
  engineering:['制造工程','Boxes',[]],
  plan:['生产计划','ChartGantt',['生产计划与工单','生产排程'],planPage,planAction],
  execute:['制造执行','ClipboardList',['岗位工作台','运行监控'],executionPage,recordAction],
  analyze:['制造分析','Activity',['绩效分析','质量与异常','追溯调查'],analysisPage,recordAction],
  simulate:['制造推演','GitBranch',['推演场景','虚拟运行','结果对比'],scenariosPage,scenarioAction]
}
const app=document.querySelector('#app'),stack=[],scrolls=new Map()
let listTarget,previousDesk
const entry=location.hash.slice(1)
const desk=['production','quality','stock','equipment','inbox','alerts','handover'].find(name=>entry==='execute/'+name)
const watchEntry=entry==='execute/monitor'
const analysisTabs=['analyze','analyze/quality','analyze/trace']
const studyEntry=analysisTabs.indexOf(entry)
let page=desk||watchEntry?'execute':studyEntry>=0?'analyze':Object.hasOwn(pages,entry)?entry:'plan',tab=studyEntry>=0?studyEntry:Number(watchEntry)
if(desk==='production')recordAction('work','1')
else if(desk)recordAction('area',desk)
const key=()=>page+':'+tab
const watching=()=>page==='execute'&&tab===1
function pushSource(focus,view=capture()){
  stack.push({page,tab,focus,view,y:window.scrollY,pos:scrolls.get(key()),listTarget})
}
function remember(){scrolls.set(key(),[...app.querySelectorAll('[data-scroll],.grid,.chart,.history,.stations')].map(el=>[el.scrollTop,el.scrollLeft]))}
const selector=el=>el.dataset.field?`[data-field="${el.dataset.field}"]`:`[data-go="${el.dataset.go}"][data-id="${el.dataset.id}"]`
function render(focus,reset=false,side=false){
  const [name,,tabs,draw]=pages[page],plan=page==='plan',sim=page==='simulate'
  const ide=page==='engineering'
  app.className=ide?'engineering':page==='execute'&&!tab?'execution':''
  const source=ide?'':plan?planSource():sim?scenarioSource():recordSource()
  const tools=plan?planTools():sim?scenarioTools(tab):recordTools(page,tab)
  const title=plan?'教学计划 · 未释放':sim?'仿真环境 · 不影响现场':archiveLabel+' · 只读'
  document.title=name+' · O2MES 离线评审'
  app.innerHTML=`<header><div class="logo">${icon('Box')}O2MES</div><div class="source">${icon(sim?'GitBranch':'Factory')}${source}</div><nav aria-label="专业工作区">${Object.entries(pages).map(([id,[label,i]])=>btn('page',id,icon(i)+label,'',id===page?'aria-current="page"':'')).join('')}</nav>${ib('help','使用说明','CircleHelp')}</header>`
  engineering(ide)
  if(ide){app.querySelector('nav [aria-current]').focus({preventScroll:true});return}
  app.insertAdjacentHTML('beforeend',`<div class="toolbar"><div class="tabs">${tabs.map((label,i)=>choice('tab',i,label,tab)).join('')}</div><div class="actions">${stack.length?action('back','返回'+(['execute','analyze'].includes(stack.at(-1).page)?pages[stack.at(-1).page][2][stack.at(-1).tab]:pages[stack.at(-1).page][0]),'ArrowLeft','sub'):''}${tools}</div></div>
  ${draw(tab)}<footer>${icon('ShieldCheck')}${title}<span>离线评审　刷新不保留输入</span></footer>`)
  if(reset)scrolls.delete(key())
  const pos=scrolls.get(key())||[]
  app.querySelectorAll('[data-scroll],.grid,.chart,.history,.stations').forEach((el,i)=>{if(pos[i])el.scrollTo(pos[i][1],side&&el.matches('aside')?0:pos[i][0])})
  const aside=app.querySelector('aside')
  const request=app.querySelector('.request-log')
  if(request&&(reset||focus?.includes('relatedLot')||['prev','next','frame','jumpRecord','scenario','replayLog'].some(go=>focus?.includes(`data-go="${go}"`)||focus?.includes(`data-field="${go}"`)))){
    const hit=request.querySelector('[aria-pressed=true]')
    request.scrollTop=hit?hit.offsetTop-request.clientHeight/2:0
    aside.scrollTop=0
  }
  aside.insertAdjacentHTML('afterbegin',action('backList','返回列表','ArrowLeft','sub back-list'))
  if(side)listTarget=focus
  if(reset||focus?.includes('data-go="production"'))listTarget=null
  if(watching()&&focus?.includes('data-go="watchRow"')){
    const bar=app.querySelector('.chart [aria-pressed=true]')
    if(bar){
      const chart=bar.closest('.chart')
      chart.scrollTop=bar.closest('.track').offsetTop-chart.querySelector('.axis').offsetTop-chart.clientHeight/2
      chart.scrollLeft=bar.offsetLeft-chart.clientWidth/2
    }
  }
  const marked=app.querySelector(':is(.schedule-check,.planning) .bar[aria-pressed=true]')
  if(marked&&focus&&!focus.includes('windowBar')){
    const chart=marked.closest('.chart'),box=chart.getBoundingClientRect(),item=marked.getBoundingClientRect()
    if(item.left<box.left+chart.querySelector('.axis b').offsetWidth||item.right>box.right)chart.scrollLeft+=item.left-box.left-chart.clientWidth/2
  }
  if(page==='analyze'&&focus?.includes('data-go="plotReading"')){
    const selected=app.querySelector('.reading-list tr.selected'),grid=selected?.closest('.grid')
    if(grid)grid.scrollTop+=selected.getBoundingClientRect().top-grid.getBoundingClientRect().top-grid.clientHeight/2
  }
  for(const item of app.querySelectorAll('.replay-chain [aria-pressed=true],.replay-lanes [aria-pressed=true],.replay-facts tr.selected,.sim-log tr:has(.replay-link[aria-pressed=true])')){
    const box=item.closest('[data-scroll],.grid'),r=item.getBoundingClientRect(),b=box.getBoundingClientRect()
    if(r.left<b.left||r.right>b.right)box.scrollLeft+=r.left-b.left-(b.width-r.width)/2
    if(r.top<b.top+(box.querySelector('thead')?.offsetHeight||0)||r.bottom>b.bottom)box.scrollTop+=r.top-b.top-(b.height-r.height)/2
  }
  const scene=app.querySelector('.setup-list [aria-pressed=true]')
  if(scene){
    const list=scene.parentElement
    list.scrollTop+=scene.getBoundingClientRect().top-list.getBoundingClientRect().top-(list.clientHeight-scene.offsetHeight)/2
  }
  const el=focus&&app.querySelector(focus)
  if(el?.disabled&&el.closest('.replay-controls'))app.querySelector('[data-field=frame]').focus({preventScroll:true})
  if(el&&!el.disabled){el.focus({preventScroll:true});el.scrollIntoView({block:'nearest',inline:'nearest'})}
  const stage=app.querySelector('.stations [aria-pressed=true]')
  if(stage){
    const strip=stage.parentElement
    const steps=[...strip.querySelectorAll('.station')]
    const count=Math.max(1,Math.round(strip.clientWidth/stage.offsetWidth))
    const first=steps[Math.max(0,steps.indexOf(stage)-Math.floor((count-1)/2))]
    strip.scrollLeft=first.offsetLeft-steps[0].offsetLeft
  }
  const event=app.querySelector('.stock-event[aria-pressed=true]')
  if(event){
    const strip=event.parentElement
    if(event.offsetLeft<strip.scrollLeft||event.offsetLeft+event.offsetWidth>strip.scrollLeft+strip.clientWidth)strip.scrollLeft=event.offsetLeft-(strip.clientWidth-event.offsetWidth)/2
  }
  const pin=app.querySelector('.eq-pin[aria-pressed=true]')
  if(pin){
    const map=pin.closest('.eq-map')
    map.scrollLeft=pin.offsetLeft-map.clientWidth/2
  }
  if(stage||app.querySelector('.stock,.equipment,.journal')){
    const entry=app.querySelector('.register button[aria-pressed=true]')
    if(entry&&!entry.matches(':focus')){
      const grid=entry.closest('.grid'),box=grid.getBoundingClientRect(),record=entry.getBoundingClientRect()
      if(record.top<box.top+grid.querySelector('thead').offsetHeight||record.bottom>box.bottom)grid.scrollTop+=record.top-box.top-grid.clientHeight/2
    }
  }
  if(side&&matchMedia('(max-width:900px)').matches){const aside=app.querySelector('aside');aside.tabIndex=-1;aside.focus({preventScroll:true});aside.scrollIntoView({block:'start'})}
}
function navigate(target,index=0,focus,reset=true){listTarget=null;page=target;tab=index;history.replaceState(null,'','#'+(watching()?'execute/monitor':page==='analyze'?analysisTabs[tab]:page));render(focus||`[data-go=tab][data-id="${tab}"]`,reset)}
function resumeSource(){
  const prev=stack.pop()
  restore(prev.view);scrolls.set(prev.page+':'+prev.tab,prev.pos)
  navigate(prev.page,prev.tab,prev.focus,false);listTarget=prev.listTarget;window.scrollTo(0,prev.y)
}
function handle(el){
  const go=el.dataset.go||el.dataset.field,id=el.dataset.field?el.value:el.dataset.id
  const focus=selector(el);remember()
  if(go==='work'&&id==='0')listTarget=null
  if(page==='simulate'&&tab===1&&(go==='scenario'||go==='back'||go==='tab'&&id==='0'||go==='page'&&id!==page&&id!=='engineering'))returnReport()
  switch(go){
    case 'close':return dialog.close()
    case 'traceSerial':case 'traceNode':case 'traceVisit':case 'traceHit':{
      const group=el.closest('table')?.className
      recordAction('tracePush',{focus:group?`.${group} ${focus}`:focus,view:capture(),pos:scrolls.get(key()),y:window.scrollY,listTarget})
      recordAction(go,id);render('[data-go=tracePrevious]',true);return
    }
    case 'tracePrevious':{
      const prev=capture().selection.tracePast
      restore(prev.view);scrolls.set(key(),prev.pos);listTarget=prev.listTarget
      render(prev.focus);window.scrollTo(0,prev.y);return
    }
    case 'watchLocate':{
      const chart=app.querySelector('.watch .chart')
      const bar=chart.querySelector('[aria-pressed=true]')
      if(bar){bar.focus({preventScroll:true});bar.scrollIntoView({block:'center',inline:'center'})}
      return
    }
    case 'watchOpen':{
      pushSource(focus);openWatch(id);return navigate('execute',0,'[data-go=back]')
    }
    case 'deskGo':{
      if(id==='monitor'||id==='analysis'){
        pushSource(focus)
        return id==='monitor'?navigate('execute',1):navigate('analyze')
      }
      openDesk(id,{focus,pos:scrolls.get(key()),y:window.scrollY,listTarget})
      render('article [data-go=deskBack]',true)
      return
    }
    case 'deskBack':{
      const prev=capture().selection.deskSource
      restore(prev.view);scrolls.set(key(),prev.pos);listTarget=prev.listTarget
      render(prev.focus);window.scrollTo(0,prev.y);return
    }
    case 'consumption':{
      recordAction('proof','1');render('.proof [data-go=proof][data-id="1"]')
      app.querySelector('.proof').scrollIntoView({block:'nearest'});return
    }
    case 'lotVisit':{
      const lot=el.dataset.lot
      dialog.close()
      if(app.querySelector('.journal'))openDesk('operation',{focus:'aside [data-go=lotSheet]',pos:scrolls.get(key()),y:window.scrollY,listTarget})
      recordAction('visit',id);recordAction('member',lot);recordAction('production','operation')
      return render('[data-go=production][data-id=operation]',true)
    }
    case 'backList':{
      const item=(listTarget&&app.querySelector(listTarget))||app.querySelector('article button[aria-pressed=true]')||app.querySelector('.tabs [aria-pressed=true]')
      item.focus();item.scrollIntoView({block:'center'});return
    }
    case 'project':return project(id)
    case 'help':if(page==='engineering')return explainIDE();return show('离线评审 · 数据来源',`<p>制造工程与其他工作区可直接切换，本页保留各自输入。生产计划使用五组模型样本，D 厂含人工给定的外部计划示例。E 为通用电子对照。</p><p>执行与分析使用精密传动组件厂 P20、S01 两份存档，不是计划厂的现场。岗位切换不授予权限。推演可以保留、复制和导出条件，不能生成新的运行结果。</p>${note('各工作区来源单独标识。所有本页提案刷新后丢失，需保留请先导出。')}`)
    case 'page':{
      if(page===id)return
      if(id==='engineering'){
        previousDesk={page,tab,y:window.scrollY}
        return navigate(id)
      }
      if(page==='engineering'&&previousDesk?.page===id){
        navigate(id,previousDesk.tab,focus,false)
        window.scrollTo(0,previousDesk.y);return
      }
      if(stack.at(-1)?.page===id)return resumeSource()
      stack.length=0;return navigate(id)
    }
    case 'reportBack':case 'tab':
      if(page==='simulate'&&tab===1&&(go==='reportBack'||id==='2')){
        const saved=returnReport()
        if(saved){
          scrolls.set('simulate:2',saved.pos);navigate('simulate',2,saved.focus,false)
          listTarget=saved.listTarget;window.scrollTo(0,saved.y);return
        }
      }
      if(stack.at(-1)?.page===page&&stack.at(-1).tab===+id&&tab!==+id){
        if(stack.at(-1).view.index===capture().index)return resumeSource()
        stack.length=0
      }
      return navigate(page,+id,focus,false)
    case 'reviewBack':return restoreReview(origin=>{
      scrolls.set('plan:'+origin.tab,origin.pos)
      navigate('plan',origin.tab,origin.focus,false);listTarget=origin.listTarget;window.scrollTo(0,origin.y)
    })
    case 'locateOp':
      planAction('op',id)
      return navigate('plan',1,`.bar[data-go=op][data-id="${id}"]`)
    case 'openSchedule':return navigate('plan',1)
    case 'openJobs':return navigate('plan')
    case 'setupWindow':
      scenarioAction('hitWindow',id);return navigate('simulate',1,`[data-go=windowBar][data-id="${id}"]`)
    case 'runTab':return navigate('simulate',1)
    case 'comparisonTab':return navigate('simulate',2)
    case 'compareWindow':case 'reportWindow':case 'rulerWindow':{
      const index=go==='rulerWindow'?id.split(':')[1]:id
      reportJump(index,{pos:scrolls.get(key()),focus,y:window.scrollY,listTarget})
      const target=`[data-go=windowBar][data-id="${index}"]`
      navigate('simulate',1,target);listTarget=target;return
    }
    case 'validate':case 'investigate':{
      pushSource(focus)
      if(watching())openWatch(go)
      if(go==='investigate'){recordAction('traceStart');return navigate('analyze',2)}
      enterScenario(page==='plan'?{plan:planInput()}:recordContext(),page==='plan'?planFocus(tab===1):null);return navigate('simulate')
    }
    case 'back':return resumeSource()
  }
  if(['stage','adjacent','member'].includes(go)&&app.querySelector('.journal')){
    openDesk('operation',{focus,pos:scrolls.get(key()),y:window.scrollY,listTarget})
    recordAction(go,id);render('article [data-go=deskBack]',true);return
  }
  if(go==='adjacent'){recordAction(go,id);render(`[data-go=stage][data-id="${id}"]`,false,true);return}
  if(page==='analyze'&&(go==='trace'||go==='reading'&&tab!==1))pushSource(focus)
  const before=go==='reading'&&page==='execute'?capture():null
  const intent=page==='analyze'&&go==='visit'?'perfVisit':page==='simulate'&&tab===2&&go==='scenario'?'candidate':go
  const result=pages[page][4](intent,id)
  if(result==='modal')return
  if(go==='trace'){recordAction('traceStart');return navigate('analyze',2)}
  if(go==='reading'&&page==='execute'){
    pushSource(focus,before);return navigate('analyze',1)
  }
  if(go==='reading'&&page==='analyze'&&tab!==1)return navigate('analyze',1)
  const reset=['replayFollow','replayView','replayPath','relatedLot','replayLot','replayMachine','reportTopic','reportScope','reportOrder','reportKind','reportReveal','candidate','simAsset','simDay','perfMode','perfStep','analysisKind','analysisSpec','qualityReset','traceClear','scope','watchArea','watchMachine','watchClear','plant','planSet','archive','openInbox','deskKind','deskClear','scenario','work','reset','area','filter','production','qTab','qReset','qStep','qLot','stockTab','stockBin','stockClear','stockLocate','eqClear','eqTab','eqUsage','eqLocate','eqPlace','eqId'].includes(go)
  if(['plant','planSet','archive'].includes(go))scrolls.clear()
  if(go==='archive'&&page==='analyze')while(stack.at(-1)?.page==='analyze')stack.pop()
  const side=['replayLog','reportItem','reportJob','simWindow','hitWindow','windowBar','perfVisit','plotReading','watchRow','watchBar','watchIssue','job','op','deskPick','reading','visit','movement','stage','measure','eqVisit','eqRead'].includes(go)
  let target=focus
  if(go==='scene'&&matchMedia('(max-width:900px)').matches)target='[data-go=runTab]'
  if(go==='reportOrder')target='[data-field=reportScope]'
  if(go==='reportReveal')target='[data-go=reportItem][aria-pressed=true]'
  if(go==='work')target=id==='1'?'[data-go=production][data-id=job]':'.register [aria-pressed=true],.stock-event[aria-pressed=true],.stock:not(:has(.register [aria-pressed=true])) [data-go=stockLocate]'
  if(go==='deskClear'&&id==='locate')target='.journal [aria-pressed=true]'
  if(go==='watchClear')target=id==='locate'?'.watch tbody [aria-pressed=true]':'#watchFind input'
  if(go==='traceClear')target='#traceFind input'
  if(['replayFollow','replayPath','relatedLot'].includes(go))target='[data-field=replayLot]'
  if(go==='lotBack')target=`[data-go="relatedLot"][data-id="${result.via}"]`
  if(go==='simPin'&&!id)target='[data-field=frame]'
  if(go==='openInbox')target='.queue [aria-pressed=true],.queue [data-go=duties]'
  if(go==='eqLocate')target='.eq-pin[aria-pressed=true]'
  if(go==='eqUsage')target='[data-go=eqTab][data-id=usage]'
  if(go==='eqBack')target='.equipment .register [aria-pressed=true]'
  if(go==='stockLocate')target=`[data-go=movement][data-id="${id}"]`
  render(target,reset,side&&!(go==='measure'&&el.closest('.ruler')))
  if(go==='reportTopic'||go==='reportKind'||go==='reportReveal'||go==='reportLocate'){
    const item=app.querySelector('.report .grid [aria-pressed=true]')
    if(item){const grid=item.closest('.grid');grid.scrollTop+=item.getBoundingClientRect().top-grid.getBoundingClientRect().top-grid.clientHeight/2}
  }
  if(go==='qVisit'||go==='qRead')app.querySelector('.ruler')?.scrollIntoView({block:'nearest'})
}
document.addEventListener('click',event=>{
  const row=event.target.closest('tbody tr')
  const el=event.target.closest('[data-go]')||(row&&!row.closest('.trace-edges,.trace-hits')&&row.querySelector('button'))
  if(el)handle(el)
})
app.addEventListener('change',e=>{if(e.target.dataset.field)handle(e.target)})
app.addEventListener('submit',e=>{
  const id=e.target.id
  if(id==='jumpRecord'){e.preventDefault();return handle(e.target.querySelector('[data-go=jumpRecord]'))}
  if(!['watchFind','find','traceFind'].includes(id))return
  e.preventDefault();recordAction(id==='watchFind'?id:id==='traceFind'?'traceQuery':'query',e.target.elements.query.value.trim());render(`#${id} input`,true)
})
document.addEventListener('reviewJump',({detail})=>{
  const {schedule,index}=detail
  reviewJump(detail,{tab,focus:selector(document.activeElement),pos:scrolls.get(key()),listTarget,y:window.scrollY})
  const target=`[data-go=${schedule?'op':'job'}][data-id="${index}"]`
  navigate('plan',Number(schedule),target);listTarget=target
})
document.addEventListener('planCreated',()=>navigate('plan',0,'[data-go=new]'))
document.addEventListener('saved',e=>navigate('plan',0,`[data-go=job][data-id="${e.detail}"]`))
document.addEventListener('sceneSaved',()=>navigate('simulate'))
document.addEventListener('optionSaved',()=>{
  if(page==='simulate'){
    if(stack.at(-1)?.page==='plan')return resumeSource()
    stack.length=0;return navigate('plan',0,'[data-field=planOption]')
  }
  render('[data-field=planOption]')
})
render()
