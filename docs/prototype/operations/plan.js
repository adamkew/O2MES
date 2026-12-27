import {methodPreview,showMethod,windowIssue,windowWarning} from './methods.js'
import {reviewEntry,openReview} from './readiness.js'
import {plants,openingPlant} from '../production-plan/fixtures.js'
import {catalogs,esc,btn,icon,badge,pick,props,dialog,show,action,choice,switches,head,block,table,row,split,strip,flow,note,download,unique} from './shared.js'

import {optionBar,optionAction,optionInput,optionExists,optionJobs} from './plan-options.js'

// Externally specified planning inputs for layout review. These are not computed assignments or results.
const samples={D:{revision:'APS-06 / 01',day:'2026-06-03',jobs:[
  ['WO-061','D-H',8,'D-H-R1','08:00','16:00','常规'],['WO-062','D-F',2,'D-F-R1','08:30','13:00','紧急'],['WO-063','D-R',3,'D-R-R1','10:00','16:00','常规']],
  // Partial windows only; hours from 08:00. Explicit constraints, not operation durations.
  windows:[['WO-061','三轴系落箱','M36','合箱台',0,1,true],['WO-062','三轴系落箱','M36','合箱台',1,1.75,true],['WO-063','三轴系落箱','M36','合箱台',2,3],
    ['WO-061','垫组调整','M38','轴向调整台',1,2],['WO-062','垫组调整','M38','轴向调整台',2,2.5],['WO-063','垫组调整','M38','轴向调整台',3,3.75],
    ['WO-061','空载磨合','M42','磨合台',3,4.5],['WO-062','空载磨合','M42','磨合台',4.5,5],['WO-063','空载磨合','M42','磨合台',5,6],
    ['WO-061','负载试验','M43','试车台',4.5,6.75],['WO-062','负载试验','M43','试车台',6.75,7.25],['WO-063','负载试验','M43','试车台',7.25,8]]}}
const hh=t=>String(8+Math.floor(t)).padStart(2,'0')+':'+String(t%1*60).padStart(2,'0')
const date=t=>esc(t.replace('T',' '))
const get=(xs,id)=>xs.find(x=>x.id===id)
function planFor(p,title){
  const input=title?null:samples[p.id],catalog=catalogs[p.id]
  const definition=catalog.source+'@'+catalog.version
  const jobs=(input?.jobs||[]).map(([id,sku,qty,recipe,start,end,priority])=>({id,sku,qty,recipe,start:input.day+'T'+start,end:input.day+'T'+end,priority,source:input.revision,notes:'',definition,unit:get(catalog.products,sku).unit}))
  const windows=(input?.windows||[]).map(([id,step,asset,label,start,end,frozen])=>({id,step,asset,label,start:hh(start),end:hh(end),frozen:!!frozen,date:input.day}))
  return {title:title||input?.revision||'本地计划 01',input,catalog,definition,demands:jobs,get jobs(){return optionJobs(this,snapshot)},windows,current:jobs[0]?.id,op:0,mode:0,source:p,rev:0}
}
const stores=new Map(plants.map(p=>[p.id,planFor(p)]))
const collections=new Map([...stores].map(([key,plan])=>[key,[plan]]))
let s=stores.get(openingPlant)
const plans=()=>collections.get(s.source.id)
const basis=()=>`<div class="plan-basis"><b>制造定义　教学模型 v${s.catalog.version}</b><small>${s.catalog.source}　仅此版本，未接入生产发布</small></div>`
function newPlan(){
  show('新建空白计划',`<form>${basis()}<label>计划名称<input name="title" required maxlength="36" placeholder="例如：六月补充需求"></label>${note('在'+s.source.name+'起草，不复制已有工单、排程或资源占用。原计划保留在本页。')}<p role="alert"></p><div class="actions">${btn('close','','取消','sub')}<button class="primary">建立计划</button></div></form>`)
  const f=dialog.querySelector('form')
  f.onsubmit=e=>{
    e.preventDefault();const title=f.elements.title.value.trim()
    if(!title||plans().some(p=>p.title===title)){f.querySelector('[role=alert]').textContent='请填写本站不重复的计划名称。';f.elements.title.focus();return}
    s=planFor(s.source,title);plans().push(s);stores.set(s.source.id,s);dialog.close();document.dispatchEvent(new Event('planCreated'))
  }
}
const selected=()=>get(s.jobs,s.current)
const product=j=>get(s.catalog.products,j.sku)
const route=j=>get(product(j).routes,j.recipe)
export const planSource=()=>pick('plant','切换计划工厂',plants.map(p=>[p.id,p.id+'　'+p.name]),s.source.id)
export const planTools=()=>(s.review?action('reviewBack','返回核对','ArrowLeft','sub'):'')+action('export','导出','FileCode2','sub')+action('validate','带入制造推演','GitBranch','sub')+action('new','新建计划工单')
function snapshot(p){return structuredClone({plant:p.source.name,title:p.title,source:p.catalog.source,model:p.catalog.version,definition:p.definition,revision:p.rev,aps:p.input?.revision||null,jobs:p.demands,windows:p.windows})}
export const planInput=()=>optionInput(s,snapshot)
export function fromScene(input,scene){
  if(!planChanged(input)&&JSON.stringify(planInput())===JSON.stringify(input))return optionAction(s,snapshot,'optionNew',null,scene)
  show('无法带回',note('请先打开场景对应的生产计划和方案；需求已变时请重新建场景。','warn'));return 'modal'
}
// Reading an alternative baseline must not change the planner's active document.
export const otherPlans=()=>[...collections.values()].flat().filter(p=>p!==s).map(p=>optionInput(p,snapshot))
export function planChanged(input){
  const original=[...collections.values()].flat().find(p=>p.catalog.source===input.source&&p.title===input.title)
  return !original||!optionExists(original,snapshot,input)
}
const planned=j=>s.windows.filter(w=>w.id===j.id)
const selectedWindow=()=>s.windows[s.op]?.id===s.current?s.windows[s.op]:null
export function planFocus(schedule){
  const job=selected(),w=schedule&&selectedWindow()
  return job?{job:job.id,recipe:job.recipe,window:w?s.op:null}:null
}
function conflicts(){
  const alerts=s.windows.flatMap((w,i)=>{
    const issue=windowIssue(get(s.jobs,w.id),w)
    return issue?[btn('locateOp',i,`${icon('TriangleAlert')}<span><b>${esc(w.id)}　${issue}</b></span><u>定位窗口</u>`,'plan-issue')]:[]
  })
  return alerts.length?`<div class="plan-issues">${alerts.join('')}</div>`:''
}
function sheet(j){
  const p=product(j),r=route(j)
  return strip(esc(j.id),esc(j.sku)+'　'+esc(p.label))+props([['计划数量',j.qty+' '+p.unit],['最早投放',date(j.start)],['要求交期',date(j.end)],['优先级',j.priority],['制造定义',esc(j.definition)],['主工艺',j.recipe],['来源',j.source||'本页提案']])+(j.notes?note(esc(j.notes)):'')+
    `<div class="actions">${action('copy','复制建单','Plus','sub')}${!j.source?action('edit','编辑','Settings2','sub'):''}</div>`+
    block('制造方法',flow(r.steps.map(op=>op.name)),action('route','工序与自制件','Route','link'))+
    block('直接用料 · 每'+p.unit,props(p.bom.map(([id,name,q,u])=>[name,q+' '+u]))+note('未接入放行库存与占用，不能据定额断言齐套。'))
}
function jobsPage(){
  const j=selected()
  const body=head('计划工单',`<div class="actions">${pick('planSet','选择生产计划',plans().map((p,i)=>[String(i),p.title]),String(plans().indexOf(s)))}${action('newPlan','新建计划','Plus','sub')}</div>`)+basis()+optionBar(s,snapshot)+`<div class="line minor"><small>${s.jobs.length} 张工单　/　${s.jobs.filter(j=>!j.source).length} 张本地提案</small><small>${s.input?'外部排程样本':'本地计划'}　修订 ${s.rev}</small></div>`+
    (j?table(['工单 / 产品','主工艺','需求量','要求交期','排程核对'],s.jobs.map(x=>row([choice('job',s.jobs.indexOf(x),esc(x.id)+'<small>'+x.sku+'　'+product(x).label+'</small>',s.jobs.indexOf(j),'name'),x.recipe,`<b>${x.qty} ${product(x).unit}</b>`,date(x.end)+'<small>'+x.priority+'</small>',planned(x).some(w=>windowIssue(x,w))?badge('窗口冲突','wait'):x.source?badge('局部排程','cool'):badge('未排程','wait')],x===j)),'jobs'):
    strip('还没有计划工单','选用下方产品，填写工艺版本、数量和交期。在本页起草，不会投放。'))+
    conflicts()+(j?reviewEntry(s):'')+block('产品目录',`<div class="catalog">${s.catalog.products.map(p=>action('from',`<span><b>${p.id}</b><small>${p.label}　/　${p.routes.length} 条工艺</small></span>`,'Plus','catalog-item',p.id)).join('')}</div>`, '<small>选产品新建</small>')+
    (j?block('工单的计划窗口',planned(j).length?flow(planned(j).map(w=>w.step+' '+w.start))+'<small>只列外部示例指定的工序，未列工序不代表可以跳过。</small>':note('没有此单的外部工序排程，不按交期生成时间条。'),action('openSchedule','查看排程','ChartGantt','link')):'')+
    block('核对计划',note('提案仅保留在当前页面。已安排工单只读，复制时不复制资源占用。'),action('checklist','查看输入范围','ListFilter','link'))
  return split(body,head('工单依据',j?badge(j.source?'只读':'草稿','cool'):'',2)+(j?sheet(j):note('产品来自 '+s.catalog.source+'。选定产品后可查看工艺要求。')),'planning')
}
function gantt(){
  const w=selectedWindow(),j=selected(),has=!!w
  const labels=unique(s.windows.map(x=>s.mode?x.id:x.asset))
  const chart=`<div class="chart"><div class="axis"><b>${s.mode?'工单':'设备'}</b>${Array.from({length:8},(_,i)=>`<small>${hh(i)}</small>`).join('')}</div>${labels.map(k=>{
    const events=s.windows.filter(x=>(s.mode?x.id:x.asset)===k)
    return `<div class="track"><b>${k}<small>${s.mode?get(s.jobs,k).sku:events[0].label}</small></b><div class="slots">${events.map(x=>{
      const {id,step,asset:m,start,end,frozen:lock}=x
      const i=s.windows.indexOf(x),[,,,,a,b]=s.input.windows[i]
      const issue=windowIssue(get(s.jobs,id),x)
      const text=`${id}　${step}　${m}　${start}–${end}${lock?'　冻结':''}${issue?'　窗口冲突':''}`
      return btn('op',i,(lock?'◆ ':'')+(s.mode?m:b-a<1?id.slice(-3):id),'bar'+(j.id===id?' focus':'')+(issue?' conflict':''),`style="--start:${a*12.5}%;--span:${(b-a)*12.5}%" aria-label="${text}" title="${text}" aria-pressed="${has&&x===w}"`)
    }).join('')}</div></div>`
  }).join('')}</div>`
  const body=head('生产排程',switches('group',['按资源','按工单'],s.mode))+optionBar(s,snapshot)+(s.input?
    `<div class="line minor"><b>${s.input.day}　08:00 – 16:00</b><small>${s.input.revision}　教学输入 · 仅部分工序</small></div>`+chart+`<div class="legend"><b>◆ 冻结</b><span>同单工序</span><strong>选中工序</strong><span class="conflict-key">窗口冲突</span></div>`+conflicts():
    note('当前计划未提供外部排程。可返回工单页建单，不能根据交期倒推工序。'))+
    block('计划范围',s.jobs.length?`<div class="actions">${s.jobs.map((job,i)=>choice('job',i,esc(job.id)+(job.source?'':' · 未排程'),s.jobs.indexOf(j),'sub')).join('')}</div>`:'未选择工单',action('openJobs','返回工单','ArrowLeft','link'))+
    (has?table(['工序','计划资源','开始','结束','约束'],planned(j).map(x=>row([choice('op',s.windows.indexOf(x),x.step,s.op,'name'),x.asset+' '+x.label,x.start,x.end,x.frozen?'冻结':'指定设备'],x===w))):'')
  return split(body,head('排程依据',j?esc(j.id):'',2)+(has?strip(w.step,w.asset+'　'+w.label)+props([['要求窗口',w.start+' – '+w.end],['约束',w.frozen?'冻结顺序与窗口':'指定设备'],['产品',j.sku],['主工艺',j.recipe],['要求交期',date(j.end)]])+(windowWarning(j,w)||note('窗口来自外部计划样本，不是加工实绩或仿真结果。'))+`<div class="actions">${action('route','核对制造方法','Route','link')}${action('checkWindow','核对资源','Wrench','sub')}</div>`+block('同资源工单',s.windows.map((x,i)=>x.asset===w.asset?choice('op',i,x.id+'　'+x.start+' – '+x.end,s.op,'listbtn'):'').join('')):note('未提供所选工单的工序排程。','warn'))+block('计划验证',note('带入整份计划，保留原序、资源和冻结条件，不自动调序。')),'planning schedule')
}
export const planPage=tab=>tab?gantt():jobsPage()
function form(original,editing,sku){
  const j=original||{},value=key=>esc(j[key]||'')
  show(editing?'编辑计划工单':'新建计划工单',`<form id="job"><small>${s.source.name}　/　${esc(s.title)}　/　计划基准 ${esc(s.definition)}（教学）</small>${planInput().proposal.origin?note('此处修改整份计划需求。保存后使用新修订的原安排，不沿用候选工艺或措施。','warn'):''}
    <div class="fields"><label>产品<select name="sku" required><option value="">请选择产品</option>${s.catalog.products.map(p=>`<option value="${p.id}">${p.id}　${p.label}</option>`).join('')}</select></label>
    <label>主工艺<select name="recipe" required></select></label></div><div id="preview" aria-live="polite"></div>
    <div class="fields"><label>工单编号<input name="id" required maxlength="36" placeholder="输入唯一工单号" value="${editing?value('id'):''}" ${editing?'readonly':''}></label><label id="qty">需求数量<input type="number" name="qty" min="1" max="1000000" required value="${value('qty')}"></label>
    <label>最早投放<input name="start" type="datetime-local" required value="${value('start')}"></label><label>要求交期<input name="end" type="datetime-local" required value="${value('end')}"></label>
    <label>优先级<select name="priority"><option>常规</option><option>优先</option><option>紧急</option></select></label><label>特殊要求（待核实）<input name="notes" maxlength="160" value="${value('notes')}" placeholder="例如：允许分批交付"></label></div>
    <p role="alert"></p><div class="actions">${btn('close','','取消','sub')}<button class="primary">${editing?'保存修改':'加入计划'}</button></div></form>`)
  const f=dialog.querySelector('form'),el=f.elements
  el.sku.value=sku||j.sku||'';el.priority.value=j.priority||'常规'
  function preview(){
    const p=get(s.catalog.products,el.sku.value)
    f.querySelector('#preview').innerHTML=methodPreview(p,s.catalog,el.recipe.value)
    f.querySelector('#qty').firstChild.data='需求数量'+(p?'（'+p.unit+'）':'')
  }
  function options(){
    const p=get(s.catalog.products,el.sku.value)
    el.recipe.innerHTML='<option value="">请选择工艺</option>'+(p?p.routes.map(r=>`<option>${r.id}</option>`).join(''):'')
    if(p?.routes.length===1)el.recipe.value=p.routes[0].id
    preview()
  }
  options();if(j.recipe){el.recipe.value=j.recipe;preview()}
  el.sku.onchange=options;el.recipe.onchange=preview
  f.onsubmit=e=>{
    e.preventDefault();let job=Object.fromEntries(new FormData(f));job.id=job.id.trim();job.qty=Number(job.qty)
    const fail=(msg,name)=>{f.querySelector('[role=alert]').textContent=msg;el.namedItem(name).focus()}
    if(!job.id||s.demands.some(x=>x.id===job.id&&(!editing||x!==original)))return fail('请填写不重复的工单编号。','id')
    if(el.end.valueAsNumber<=el.start.valueAsNumber)return fail('要求交期须晚于最早投放。','end')
    if(!route(job))return fail('请重新选择适用工艺。','recipe')
    job.unit=product(job).unit;job.definition=editing?original.definition:s.definition
    if(editing)s.demands[s.demands.indexOf(original)]=job;else s.demands.push(job)
    s.review=null;s.current=job.id;s.op=-1;s.rev++;dialog.close();document.dispatchEvent(new CustomEvent('saved',{detail:s.demands.indexOf(job)}))
  }
}
export function reviewJump({state,index,schedule},origin){
  s.review={state,origin,job:s.current,op:s.op,previous:s.review}
  planAction(schedule?'op':'job',index)
}
export function restoreReview(navigate){
  const {state,origin,job,op}=s.review
  s.current=job;s.op=op;s.review=s.review.previous
  navigate(origin)
  openReview(s,state.mode,null,state)
}
export function planAction(go,id){
  if(go==='planOption'||go.startsWith('option'))return optionAction(s,snapshot,go,id)
  const j=selected()
  switch(go){
    case 'ready':openReview(s,+id);return 'modal'
    case 'checkWindow':openReview(s,1,selectedWindow());return 'modal'
    case 'newPlan':newPlan();return 'modal'
    case 'planSet':s=plans()[+id];stores.set(s.source.id,s);break
    case 'plant':s=stores.get(id);return 'plant'
    case 'job':
      if(j===s.jobs[+id])break
      s.current=s.jobs[+id].id;s.op=s.windows.findIndex(x=>x.id===s.current);break
    case 'group':s.mode=+id;break
    case 'op':s.op=+id;s.current=s.windows[s.op].id;break
    case 'new':case 'from':form(null,false,id);return 'modal'
    case 'copy':form(j,false);return 'modal'
    case 'edit':form(get(s.demands,j.id),true);return 'modal'
    case 'route':showMethod(j,product(j),route(j),s.catalog);return 'modal'
    case 'export':download('plan-input',{status:'draft-not-released',...planInput()});return 'modal'
    case 'checklist':show('计划输入范围',props([['工厂',s.source.name],['工单',s.jobs.length],['外部计划版本',s.input?.revision||'未提供'],['外部工序窗口',s.windows.length],['在制及预留','未接入'],['现场日历','未接入']])+note('产品与工艺取自教学模型。示例工序窗口为独立输入，不代表正式 APS 排程。特殊要求只作备注。')+'<a href="../production-plan/index.html" target="_blank" rel="noopener">另看首版五厂齐套算例（不带入本计划）</a>');return 'modal'
  }
}
