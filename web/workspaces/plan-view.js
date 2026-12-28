// Port of operations/plan.js. Keep external windows in input order and in their
// native timebase. There is no plant calendar in the current proposal contract.
import {action,badge,block,btn,choice,esc,flow,head,icon,note,pick,props,row,split,strip,switches,table,toolbar} from './shared.js'
const option=(id,label,value)=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`
const num=(k,label,v,min=0,max=Number.MAX_SAFE_INTEGER)=>`<label>${label}<input name="${k}" type="number" min="${min}" max="${max}" required value="${esc(v)}"></label>`
const tool=(key,label,i,disabled=false,cls='sub')=>action('plan',label,i,cls,key,disabled?'disabled':'')
export const catalog=m=>m.parts.filter(p=>m.recipes.some(r=>r.part===p.id))
const ranges=w=>`${w.start} – ${w.end} ms`
function editor(edit,m){
  const {job:j,index}=edit,routes=m.recipes.filter(r=>r.part===j.part),route=routes.find(r=>r.id===j.recipe)
  const product=m.parts.find(p=>p.id===j.part)
  const sel=(k,text,items,required=true)=>`<label>${text}<select name="${k}" ${required?'required':''}>${option('',required?'请选择':'未指定，保留待核',j[k])}${items.map(x=>option(x.id,x.label?`${x.id}　${x.label}`:x.id,j[k])).join('')}</select></label>`
  return `<form class="pl-editor">${head(index<0?'新建计划工单':'编辑计划工单',btn('plan','exitEdit',icon('X'),'ib','aria-label="取消"'))}
  <div class="fields">${sel('part','产品',catalog(m))}${sel('recipe','主工艺',routes,false)}</div>
  ${route?block('制造方法 · '+esc(route.id),flow(route.steps.map(x=>x.name||x.id))+props((product?.bom||[]).map(x=>[x.part,x.qty+' '+(m.parts.find(p=>p.id===x.part)?.unit||'')]))):note('选择产品、主工艺后核对制造方法和用料。')}
  <div class="fields"><label>工单号<input name="id" required maxlength="100" value="${esc(j.id)}"></label>${sel('schedule','作业计划',m.operations[0].schedules)}
  ${num('qty','需求量 '+esc(j.unit),j.qty,1,1000000)}${num('priority','优先级 0–100',j.priority,0,100)}${num('earliest','最早投放 ms',j.earliest)}${num('due','要求交期 ms',j.due)}</div>
  <small>相对计划起点，不是日历时间。选择工艺不等于生产批准。</small><div class="actions">${btn('plan','cancel','取消','sub')}<button class="primary" type="submit">${index<0?'加入计划':'应用修改'}</button></div></form>`
}
function compare(s){
  if(!s.saved||s.plans.length<2)return ''
  const ref=s.reference?.input,options=s.plans.filter(p=>p.ticket!==s.input.ticket)
  const summarize=j=>j?`${j.schedule}　${j.part} / ${j.recipe||'待核'}　${j.qty} ${j.unit}　优先级 ${j.priority}　${j.earliest}–${j.due} ms`:'未列入'
  return block('方案比选',ref?table(['工单','对照 '+esc(ref.title)+' / 代次 '+ref.generation,'当前 '+esc(s.input.title)+' / 代次 '+s.input.generation],
    [...new Set([...ref.jobs,...s.input.jobs].map(j=>j.id))].map(id=>row([esc(id),...[ref,s.input].map(p=>esc(summarize(p.jobs.find(j=>j.id===id))))])))+note(`原排程窗口：对照 ${ref.windows.length} 个，当前 ${s.input.windows.length} 个。仅比输入，不据此推断收益。`):'',pick('compare','对照方案',[['','选择对照方案'],...options.map(p=>[p.ticket,p.title+' / '+p.ticket.slice(0,8)])],ref?.ticket))
}
function exercise(s,project,current){
  if(!s.input.aps||!s.saved)return ''
  const blocked=!current||s.input.windows.length||s.report.pending||s.unconfirmed
  const choose=blocked?'':pick('exercise-scene','试制输入',[['','请选择独立场景'],...project.cases.map(c=>[c.id,c.title])],s.scene)+tool('exercise','运行履约推演','Play',!s.scene,'primary')
  const runs=s.runs.length?pick('flow-run','运行存档',[['','选择运行'],...s.runs.map(x=>[x.run,x.scene+' / '+x.run])],s.runId)+tool('evidence','查看原运行','History',!s.runId):''
  return block('隔离履约',note('使用原工单与场景中的来料、岗位决定和设备反馈。结果不写现场。')+`<div class="actions">${choose}${runs}${tool('refreshRuns','刷新存档','RotateCcw')}</div>`+
    (s.unconfirmed?note(`运行 ${esc(s.unconfirmed)} 结果未知。`,'warn')+tool('resolveFlow','核对运行结果','Search'):''))
}
function sheet(s,j,editable){
  const r=s.report?.jobs.find(x=>x.input.id===j.id)
  return head('工单依据',badge(editable?'草稿':'只读'),2)+strip(esc(j.id),esc(j.part)+'　'+esc(r?.label))+
    props([['计划数量',j.qty+' '+j.unit],['最早投放',j.earliest+' ms'],['要求交期',j.due+' ms'],['优先级',j.priority],['制造定义','工程代次 '+s.input.generation],['作业计划',j.schedule],['主工艺',j.recipe||'待核'],['来源',s.input.aps?.origin|| (s.imported?'文件输入':'计划方案')]])+
    (editable?`<div class="actions">${tool('cloneJob','复制建单','Plus')}${tool('edit','编辑','SquarePen')}${tool('remove','移出','Minus')}</div>`:'')+
    (!r?note('核对方案后显示工序与定额。'):r.issue?note(esc(r.issue),'warn'):block('制造方法',flow(r.steps),tool('method','工序与自制件','Route',false,'link'))+
    block('直接用料 · 每'+esc(j.unit),props(r.materials.map(m=>[m.part,m.qty+' '+m.unit]))+note('定额不是可用库存，不能据此断言齐套。')))
}
function method(s,j,m,current){
  const r=s.report.jobs.find(x=>x.input.id===j.id)
  return `<div class="method-body">${head('工序与自制件',tool('dismiss','关闭','X'))}${strip(esc(j.id),esc(j.recipe))}${flow(r.steps)}${block('直接用料与工艺目录',r.materials.map(x=>{
    const routes=current?m.recipes.filter(v=>v.part===x.part):[]
    return `<details><summary>${esc(x.part)}　${x.qty} ${esc(x.unit)}</summary>${routes.map(v=>block(esc(v.id),flow(v.steps.map(op=>op.name||op.id)))).join('')||note('未提供可查的制造方法。')}</details>`
  }).join('')||note('未列直接用料。'))}${note('只列同产品的工艺目录，不代表已选用自制件来源。')}</div>`
}
function conflicts(s){return `<div class="plan-issues">${(s.report?.windows||[]).map(({input:w,issue},i)=>issue?btn('slot',i,icon('TriangleAlert')+`<b>${esc(w.job)}　${esc(w.step)} / ${esc(w.asset)}　${ranges(w)}　${esc(issue)}</b><u>定位窗口</u>`,'plan-issue'):'').join('')}</div>`}
function gantt(s,j){
  const {windows,jobs}=s.input,group=s.group?'job':'asset',w=windows[s.slot]
  if(!windows.length)return [note('未提供外部排程。交期不是工序窗口，不推断设备空闲。'),head('排程依据','',2)+note('未提供所选工单的工序排程。')]
  const lo=Math.min(...windows.map(x=>x.start)),hi=Math.max(...windows.map(x=>x.end)),pct=t=>100*t/(hi-lo)
  const chart=`<div class="line minor"><b>${lo} – ${hi} ms</b><small>相对计划起点 · 原排程只读</small></div><div class="chart"><div class="axis"><b>${s.group?'工单':'设备'}</b>${Array.from({length:8},(_,i)=>`<small>${+(lo+(hi-lo)*i/8).toFixed(2)}</small>`).join('')}</div>`+
    [...new Set(windows.map(x=>x[group]))].map(k=>{
      const items=windows.filter(x=>x[group]===k),ends=[]
      // Parallel lanes only separate overlapping marks. Never change an assignment.
      const bars=items.map(x=>{
        let lane=ends.findIndex(t=>t<=x.start);if(lane<0)lane=ends.length;ends[lane]=x.end
        const i=windows.indexOf(x),issue=s.report?.windows[i]?.issue
        const label=esc(`${x.job}　${x.step} / ${x.asset}　${ranges(x)}${x.frozen?'　冻结':''}${issue?'　'+issue:''}`)
        return btn('slot',i,(x.frozen?'◆ ':'')+esc(s.group?x.asset:x.job),'bar'+(x.job===j?.id?' focus':'')+(issue?' conflict':''),`style="--o2-start:${pct(x.start-lo)}%;--o2-span:${pct(x.end-x.start)}%;--lane:${lane}" aria-label="${label}" title="${label}" aria-pressed="${w===x}"`)
      }).join('')
      return `<div class="track"><b>${esc(k)}</b><div class="slots" style="--lanes:${ends.length}">${bars}</div></div>`
    }).join('')+'</div><div class="legend"><b>◆ 冻结</b><span>同单工序</span><strong>选中工序</strong><span class="conflict-key">窗口冲突</span></div>'
  return [chart+conflicts(s)+block('计划范围',`<div class="actions">${jobs.map((x,i)=>choice('job',i,esc(x.id),jobs.indexOf(j),'sub')).join('')}</div>`)+table(['窗口','工单','工序','计划资源','开始 – 结束','约束'],windows.map((x,i)=>row([choice('slot',i,esc(x.id),s.slot,'name'),esc(x.job),esc(x.step),esc(x.asset),ranges(x),x.frozen?'冻结':'指定设备'],w===x))),
    head('排程依据',esc(w?.job||j?.id),2)+(w?strip(esc(w.step),esc(w.asset))+props([['要求窗口',ranges(w)],['约束',w.frozen?'冻结顺序与窗口':'指定设备'],['主工艺',w.recipe],['要求交期',j?j.due+' ms':null]])+note(esc(s.report?.windows[s.slot]?.issue||'窗口来自原计划，不是实绩。'))+block('同资源工单',windows.map((x,i)=>x.asset===w.asset?choice('slot',i,esc(x.job)+'　'+ranges(x),s.slot,'listbtn'):'').join('')):note('请选择计划窗口。'))]
}
export function planView(s,project,model,current){
  const input=s.input,{jobs,windows,aps}=input,j=jobs.find(x=>x.id===s.selected),sched=s.page==='windows'
  const blocked=!current||s.unknown,locked=s.saved||s.imported||s.unknown,canEdit=current&&!locked&&!s.edit
  const canCheck=jobs.length&&input.title.trim()&&!blocked&&!s.edit,create=!!model.operations[0]?.schedules.length
  const tabs=choice('plan','jobs','生产计划与工单',s.page)+choice('plan','windows','生产排程',s.page)
  const tools=tool('download','导出','FileDown',!jobs.length)+tool('trial','带入制造推演','GitBranch',!canCheck||!!windows.length||!!s.report?.pending)+tool('new','新建计划工单','Plus',!canEdit||!create,'primary')
  const archive=pick('archive','查阅已存方案',[['','查阅已存方案'],...s.plans.map(p=>[p.ticket,p.title+' / 代次 '+p.generation+' / '+p.ticket.slice(0,8)])],s.saved?input.ticket:'')
  const title=head(sched?'生产排程':'计划工单',sched?switches('group',['按资源','按工单'],s.group):`<div class="actions">${archive}${tool('blank','新建计划','Plus',!!s.edit||!!s.unknown)}</div>`)
  const basis=`<div class="plan-basis"><b>制造定义　${current?'模型 v'+esc(model.version):'原方案'}　工程代次 ${input.generation}</b><small>${esc(project.name)}　${s.saved?'已存方案 · 只读':s.imported?'外部需求':'本地提案'} · 未释放</small></div>`+
    `<div class="plan-basis options"><b>计划方案</b><input aria-label="方案名称" data-title maxlength="100" placeholder="输入方案名称" value="${esc(input.title)}" ${locked?'readonly':''}>`+
    (s.saved&&!windows.length&&!blocked?tool('copy','新建候选','Copy',false,'link'):'')+(!s.saved?tool('review','核对方案','Check',!canCheck)+tool('save',aps?'确认接收原单':'保存方案','Save',!canCheck):'')+
    (!s.edit&&!s.unknown?tool('import','读取 APS / 需求文件','FolderOpen')+'<input type="file" accept=".json" data-file hidden>':'')+'</div>'
  const notices=(!current?note('工程与方案依据不一致，只能查阅原记录。','warn'):'')+(!create?note('工程未提供作业计划，不能手工建单。'):'')+
    `<div role="status">${esc(s.busy||s.message)}</div>`+(s.error&&!s.edit&&!s.modal?`<div role="alert">${esc(s.error)}</div>`:'')+(s.unknown?tool('resolve','核对保存结果','Search'):'')+
    (s.report?.pending?note(`工单和窗口共 ${s.report.pending} 项待核。`,'warn'):'')+(s.report?.intake?tool('receipt','查看隔离接单回执','FileCode2'):'')
  const summary=`<div class="line minor"><small>${jobs.length} 张工单　/　${windows.length} 个窗口</small><small>${aps?`APS 原单　${esc(aps.origin)} / ${esc(aps.plan)}　修订 ${esc(aps.revision)}　${s.saved?'已接收至计划库':'尚未接收'}`:'相对计划起点 · ms'}</small></div>`
  const orders=()=>jobs.length?table(['工单 / 产品','主工艺','需求量','要求交期','排程核对'],jobs.map((x,i)=>{
    const r=s.report?.jobs[i],slots=s.report?.windows.filter(v=>v.input.job===x.id)||[]
    return row([choice('job',i,esc(x.id)+`<small>${esc(x.part)}　${esc(r?.label)}</small>`,jobs.indexOf(j),'name'),esc(x.recipe||'未指定'),`<b>${x.qty} ${esc(x.unit)}</b>`,`${x.due} ms<small>优先级 ${x.priority}</small>`,!r||r.issue?badge('待核','wait'):slots.some(v=>v.issue)?badge('窗口冲突','wait'):slots.length?badge('局部排程'):badge('未排程','wait')],x===j)
  }),'jobs'):strip('还没有计划工单','从产品目录建单，或读取 APS / 需求文件。')
  const products=canEdit&&create?block('产品目录',`<div class="catalog">${catalog(model).map((p,i)=>action('product-index',`<span><b>${esc(p.id)}</b><small>${esc(p.label)}　/　${model.recipes.filter(r=>r.part===p.id).length} 条工艺</small></span>`,'Plus','catalog-item',i)).join('')}</div>`,'<small>选产品新建</small>'):''
  const [main,side]=sched?gantt(s,j):[summary+orders()+conflicts(s)+compare(s)+exercise(s,project,current)+products+(j?block('工单的计划窗口',windows.some(x=>x.job===j.id)?flow(windows.filter(x=>x.job===j.id).map(x=>x.step+' '+ranges(x))):note('没有此单的外部工序排程，不按交期生成时间条。'),tool('openSchedule','查看排程','ChartGantt',false,'link')):'')+block('核对计划',note('接单试算不投放、不派工。含外部窗口的方案只核对输入。'),s.report?tool('export','导出核对记录','FileCode2',false,'link'):''),j?sheet(s,j,canEdit):head('工单依据','',2)+note('选择工单，核对主工艺和直接用料。')]
  const modal=s.edit?editor(s.edit,model):s.modal==='method'&&j?method(s,j,model,current):s.modal==='blank'?`<form data-blank>${head('新建空白计划')}<label>计划名称<input name="title" maxlength="100" required></label>${note('不复制已有工单、排程或资源占用。已存方案保留。')}<div class="actions">${btn('plan','dismiss','取消','sub')}<button type="submit" class="primary">建立计划</button></div></form>`:''
  return toolbar(tabs,tools)+split(title+basis+notices+main,side,'planning'+(sched?' schedule':''))+(modal?`<dialog aria-label="计划输入">${modal}<div role="alert">${esc(s.error)}</div></dialog>`:'')
}
