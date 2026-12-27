import {archives,esc,btn,pick,props,show,action,choice,head,block,table,row,split,strip,note,download,rawEvent,stamp} from './shared.js'
import {planInput,otherPlans,planChanged,fromScene} from './plan.js'
import {orderChanges} from './plan-options.js'
import {conditionText,editScenario,preparation} from './scenario-input.js'
import {comparisonReport,reportAction} from './comparison.js'
import {runPage,runAction,startReplay,stopLabel,hitTable,intersections} from './sim-run.js'

// Inputs never contain playback position, comparison selection or a simulated outcome.
const scenarios=[],views=[]
let selected=0
const current=()=>scenarios[selected]
const origin=c=>c.plan?c.plan.plant+' / '+c.plan.title+' · r'+c.plan.revision+' / '+c.plan.proposal.name:c.source+' / '+c.job
const changed=c=>c.plan&&planChanged(c.plan)
const archived=index=>{
  const a=archives[index]
  return {archive:index,source:a.test,job:a.job.id,boundary:a.events.at(-1).seq}
}
const scenarioOptions=()=>scenarios.map((c,i)=>[String(i),c.name])
export const scenarioTools=tab=>(tab===1&&views[selected]?.fromReport?action('reportBack','返回对比','ArrowLeft','sub'):'')+action('newScenario','新建场景')
export function reportJump(id,origin){
  const s=views[selected]
  s.fromReport={origin,window:s.window,asset:s.asset,day:s.day}
  runAction(current(),s,'hitWindow',id)
}
export function returnReport(){
  const s=views[selected]
  if(!s?.fromReport)return null
  const {origin,...view}=s.fromReport
  Object.assign(s,view);s.fromReport=null
  return origin
}
export const scenarioSource=()=>current()?pick('scenario','选择推演场景',scenarioOptions(),String(selected)):'独立实验'
function add(input,baseline='',originFocus=null,replayAnchor=null){
  returnReport()
  selected=scenarios.length;scenarios.push(input)
  // The focus is local to this immutable plan snapshot, never a simulation input.
  const window=originFocus?.window??null
  views.push({frame:0,anchor:null,machine:'',asset:'',day:input.plan?.windows[window]?.date||'',window,originFocus,baseline})
  startReplay(input,views[selected],replayAnchor)
}
function uniqueName(prefix){
  let n=scenarios.length+1
  while(scenarios.some(c=>c.name===prefix+n))n++
  return prefix+n
}
export function enterScenario(ctx,originFocus){
  add({...ctx,name:uniqueName('验证 '+(ctx.job||ctx.plan?.title||'工单集合')+' · '),assumption:'保持原条件',details:'',stop:null},'',originFocus)
}
function editor(copy=false,base='plan',response=false){
  const c=copy?current():null
  const sources=c?[{key:base,label:origin(c),input:c}]:[
    ...[planInput(),...otherPlans()].map((plan,i)=>({key:i?'draft:'+i:'plan',input:{plan},label:(i?'':'当前 · ')+origin({plan})})),
    ...archives.map((a,i)=>({key:String(i),input:archived(i),label:a.test+' · 原档案回放'}))]
  editScenario({copy:c,sources,base,response,name:uniqueName('场景 '),taken:name=>scenarios.some(x=>x.name===name),
    save:(input,anchor)=>add(input,c?String(selected):'',c?views[selected].originFocus:null,anchor)})
}
const responds=c=>c.response||(c.assumption==='加班'?c:null)
const canRespond=c=>c.plan&&(c.stop||c.condition&&!c.condition.sku&&c.assumption!=='加班')
function responseAction(c){
  return canRespond(c)?action('respond',c.response?'调整加班应对':'保留风险并增加加班','Plus','sub'):''
}
function transfer(c){
  if(!c.plan?.jobs.length||!responds(c))return ''
  if(changed(c))return note('需求已变，不能带回旧措施。请按新需求重建场景。','warn')
  if(JSON.stringify(c.plan)!==JSON.stringify(planInput()))return note('请先在生产计划打开来源方案：'+esc(origin(c))+'。不能写入其他方案。','warn')
  return action('takeMeasure','带回计划另存候选','ArrowLeft','sub')
}
function side(c){
  return head('实验条件',action('exportScene','导出','FileCode2','link'),2)+strip(esc(c.name),esc(origin(c)))+props([
    ['改变条件',c.assumption],c.response&&['拟议加班',esc(conditionText(c.response))],c.stop&&['停机输入',stopLabel(c)],c.condition&&['条件输入',esc(conditionText(c))],['数据来源',c.plan?'计划输入':'试制档案'],['制造版本',c.plan?'模型 v'+c.plan.model:'存档模型 v'+archives[c.archive].manifest.model],['现场截面','未连接'],['分支结果','未运行']
  ])+(c.details?note(esc(c.details)):'')+(changed(c)?note('当前工厂或计划版本已变，仍保留原始输入。','warn'):'')+block('场景操作',action('clone','复制并改变条件','Plus','sub')+note('保留原输入和计划约束。场景不释放计划、不改变实绩。'))
}
function archivedResults(){
  return block('独立试制档案',note('两份档案的需求不同，不能按耗时排名。以下不是新假设的结果。')+
    table(['试制档案','订单','需求','合格数','期末时间','访问次数'],archives.map((a,i)=>row([btn('openArchive',i,a.test,'name'),a.job.id+' / '+a.job.part,a.job.qty+' '+a.job.unit,a.job.good+' '+a.job.unit,stamp(a.end),a.job.resource_actuals.length])),'old-results'))
}
function start(tab){
  const plan=planInput()
  const sources=table(['基准','范围','用途'],[
    row([btn('fromBase','plan',esc(plan.title),'name'),esc(plan.plant),`${plan.jobs.length} 张工单　${plan.windows.length} 个计划窗口`]),
    ...archives.map((a,i)=>row([btn('fromBase',i,a.test,'name'),a.job.id+'　'+a.job.part,'回放原试制过程']))
  ])
  return split(head(['推演场景','虚拟运行','结果对比'][tab])+strip('如果制造条件改变，哪些安排需要复核？','不必先建工单。新建场景可选择本页任一计划及其制造版本，或打开档案回放原始过程。')+block('选择推演基准',sources)+block('准备推演条件','<p>核对制造定义、起始状态与计划范围，再复制场景对照一项变更。支持停机、缺勤、缺料、到货延期、插单与加班假设。仅停机可核对已列窗口的重叠。</p>'),head('实验边界','',2)+note('现场截面和受信仿真内核未连接。不能恢复在制、推算交期或生成分支结果。','warn')+block('开始实验',action('newScenario','创建第一个场景')),'lab')
}
function setup(c){
  const list=`<div class="setup-list" data-scroll="scenes">${scenarios.map((x,i)=>choice('scene',i,`<b>${esc(x.name)}</b><small>${esc(origin(x))}　${x.assumption}${x.response?' + 加班':''}</small>`,selected,'listbtn')).join('')}</div>`
  const p=c.plan
  const focus=views[selected].originFocus,w=p?.windows[focus?.window]
  const context=focus?`<div class="plan-origin"><b>原选工单　${esc(focus.job)} / ${esc(focus.recipe)}</b>${w?`<span>${w.step}　${w.asset}　${w.start} – ${w.end}</span>`:''}<small>保留整份计划，未按关注对象缩减范围。</small></div>`:''
  const data=p?context+block('带入的计划工单',p.jobs.length?table(['工单','产品与工艺','数量','交期'],p.jobs.map(j=>row([esc(j.id),j.sku+' / '+j.recipe,j.qty+' '+j.unit,esc(j.end.replace('T',' '))],focus?.job===j.id))):note('没有工单输入。'),`<small>${p.windows.length} 个窗口　${p.windows.filter(w=>w.frozen).length} 个冻结</small>`):block('带入的档案',props([['原档案',c.source],['工单',c.job],['原选派工',c.visit?'#'+c.visit:'未指定'],['成员批次',c.member||'未指定'],['测量记录',c.reading?'#'+c.reading:'未指定'],['回放位置',views[selected].anchor?'记录 #'+views[selected].anchor:'第 '+(views[selected].frame+1)+' 笔请求'],['档案期末','#'+c.boundary]]))
  const actions=`<div class="actions setup-actions">${action('runTab',p?'核对计划窗口':'回放试制记录','History','primary')}${action('comparisonTab','对照场景输入','Layers','sub')}${action('clone','复制并改变条件','Plus','sub')}${responseAction(c)}</div>`
  const status=changed(c)?note('原计划已变化。保留的是原场景快照，请从新修订重新创建场景。','warn'):''
  const rail=head('本页场景　'+scenarios.length,action('exportScene','导出','FileCode2','link'),2)+list+block('当前输入',props([['假设',c.assumption],c.response&&['拟议加班',esc(conditionText(c.response))],c.stop&&['停机输入',stopLabel(c)],c.condition&&['条件输入',esc(conditionText(c))],['可查内容',p?'原计划和输入差异':'历史记录和输入差异']])+note('不改变原始数据，不向现场下发指令。'))
  return split(head(esc(c.name),'<span class="badge wait">仅输入 · 未运行</span>')+status+preparation(c,stopLabel(c))+actions+data,rail,'lab setup')
}
const anchor=c=>[c.visit&&`派工 #${c.visit}`,c.member,c.reading&&`测量 #${c.reading}`].filter(Boolean).join(' / ')||'未指定'
function comparison(c,s){
  const other=s.baseline===''?null:scenarios[+s.baseline]
  const choices=[['','原始条件（不附加假设）'],...scenarioOptions().filter(([id])=>+id!==selected)]
  const controls=`<div class="line pair"><div>参照${pick('baseline','选择参照场景',choices,s.baseline)}</div><div>当前${pick('candidate','选择当前场景',scenarioOptions(),String(selected))}</div></div>`
  const same=!other||(c.plan?JSON.stringify(c.plan)===JSON.stringify(other.plan):!other.plan&&c.archive===other.archive&&c.boundary===other.boundary)
  const left=other||{...c,assumption:'保持原条件',details:'',stop:null,condition:null,response:null}
  const overlap=x=>!x.stop?'未设时段':x.plan.windows.some(w=>w.date===x.stop.date&&w.asset===x.stop.asset)?`${intersections(x).length} 个窗口`:'未提供当日设备窗口'
  const rows=[['来源',esc(origin(left)),esc(origin(c))],['假设',left.assumption,c.assumption],['停机时段',stopLabel(left)||'—',stopLabel(c)||'—'],['说明',esc(left.details)||'—',esc(c.details)||'—']]
  if(c.response||left.response)rows.push(['加班应对',...[left,c].map(x=>x.response?esc(conditionText(x.response)+'　'+x.response.details):'—')])
  if(c.plan&&left.plan){
    for(const [key,label] of [['name','计划方案'],['measure','方案措施'],['requires','待落实']])rows.push([label,esc(left.plan.proposal[key]),esc(c.plan.proposal[key])])
  }
  if(c.condition||left.condition)rows.push(['条件输入',esc(conditionText(left))||'—',esc(conditionText(c))||'—'])
  if(!c.plan||!left.plan)rows.splice(1,0,['查证对象',left.plan?'—':anchor(left),c.plan?'—':anchor(c)])
  if(c.plan||left.plan)rows.splice(1,0,['计划范围',...[left,c].map(x=>x.plan?`${x.plan.jobs.length} 张工单 / ${x.plan.windows.length} 个窗口`:'—')])
  if(same&&(c.stop||left.stop))rows.push(['停机重叠',overlap(left),overlap(c)])
  const diff=block('哪些输入发生了变化？',table(['核对项','参照输入','当前输入'],rows.map(r=>row(r,r[1]!==r[2])),'sim-diff'))
  const scope=c.plan?(c.condition?.sku||left.condition?.sku?'原计划相同，插单需求另列，以下仅核对原计划。':'同一份计划输入。'):anchor(left)===anchor(c)?'同一档案和查证对象。':'同一档案，查证对象不同。'
  const proof=same?note(scope+'尚无现场基准与分支结果，不能计算交付时间差或推荐方案。'):note('基准不同。计划、版本或运行档案不一致，不能计算方案差值。','warn')
  const affected=same&&c.stop?block('当前停机与计划窗口的交集',hitTable(c,'compareWindow'),'<small>静态核对，不代表延期</small>'):''
  const report=same?comparisonReport(c,s,left):{body:'',detail:''}
  const overview=same&&c.plan?`<div class="report-pair">${[left,c].map((x,i)=>`<div><b>${i?'当前':'参照'}　${x.assumption}${x.response?' + 加班':''}</b><small>${stopLabel(x)||esc(conditionText(x))||esc(x.details)||'无附加时段'}</small>${x.response?`<small>加班：${esc(conditionText(x.response))}</small>`:''}</div>`).join('')}</div>`:''
  const selectedFacts=report.detail?head('核对依据','',2)+report.detail:''
  const status=changed(c)?note('来源计划已变化，以下仍为原场景快照。','warn'):''
  const changes=!same&&c.plan&&left.plan&&left.plan.source===c.plan.source&&left.plan.title===c.plan.title?orderChanges(left.plan,c.plan):''
  const offer=transfer(c)
  return split(head('结果对比',offer||'<span class="badge wait">输入对照 · 未运行</span>')+controls+status+overview+proof+changes+report.body+affected+diff+archivedResults(),selectedFacts+side(c),'lab report')
}
export function scenariosPage(tab){
  const c=current(),s=views[selected]
  if(!c)return start(tab)
  if(tab===1)return runPage(c,s,side(c))
  return tab===2?comparison(c,s):setup(c)
}
export function scenarioAction(go,id){
  if(go.startsWith('report')||go==='archiveEvidence')return reportAction(current(),views[selected],go,id)
  if(go==='openArchive'){
    const a=archives[+id]
    show(a.test+' · 档案期末',props([['工单',a.job.id],['工艺',a.job.recipe],['数量',a.job.qty+' '+a.job.unit],['交期',stamp(a.job.due)]])+rawEvent(a.events.at(-1)));return 'modal'
  }
  if(['newScenario','clone','fromBase'].includes(go)){editor(go==='clone',go==='fromBase'?id:'plan');return 'modal'}
  if(go==='respond'&&canRespond(current())){editor(true,'plan',true);return 'modal'}
  if(go==='takeMeasure'){
    const c=current(),x=responds(c)
    if(!x||!c.plan?.jobs.length)return
    return fromScene(c.plan,{name:c.name,risk:c.response?c.assumption+'　'+(stopLabel(c)||conditionText(c)):'',action:'加班　'+conditionText(x),
      riskInput:c.response?{assumption:c.assumption,stop:c.stop,condition:c.condition,details:c.details}:null,
      proposed:{assumption:x.assumption,condition:x.condition,details:x.details},validation:'not-run'})
  }
  if(go==='candidate'){
    const previous=views[selected].baseline
    views[+id].baseline=previous===id?String(selected):previous
    selected=+id;return
  }
  if(go==='scene'||go==='scenario'){selected=+id;return}
  if(go==='baseline'){views[selected].baseline=id;return}
  if(go==='exportScene'){download('scenario',{status:'input-only',...current()});return 'modal'}
  if(current()){
    const s=views[selected]
    if(s.report&&!s.fromReport&&['simWindow','windowBar','hitWindow'].includes(go)){
      const w=current().plan.windows[+id]
      s.report.window=+id;s.report.job=current().plan.jobs.findIndex(j=>j.id===w.id)
      s.report.resource=null;s.report.resourceKind=''
    }
    return runAction(current(),s,go,id)
  }
}
