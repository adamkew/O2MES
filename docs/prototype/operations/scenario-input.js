import {archives,catalogs,esc,btn,dialog,show,unique,stamp,note} from './shared.js'
import {ledger} from './readiness.js'
import {windowIssue} from './methods.js'

const conditions=['保持原条件','设备停机','人员缺勤','缺料','到货延期','插单','加班','其他条件']
const options=pairs=>pairs.map(([id,label])=>`<option value="${esc(id)}">${esc(label)}</option>`).join('')
const select=(name,label,pairs,placeholder='请选择')=>`<label>${label}<select name="${name}">${options([['',placeholder],...pairs])}</select></label>`
const input=(name,label,type,attrs='')=>`<label>${label}<input type="${type}" name="${name}" ${attrs}></label>`
const date=s=>s.replace('T',' ')
const byId=(items,id)=>items.find(x=>x.id===id)
const version=p=>Object.values(catalogs).find(k=>k.source===p.source&&k.version===p.model&&p.definition===k.source+'@'+k.version)
const counts=p=>`${p.jobs.length} 张工单　${p.windows.length} 个窗口　${p.windows.filter(w=>w.frozen).length} 个冻结`
const archiveRange=a=>`原档案 #${a.events[0].seq} – #${a.events.at(-1).seq}　期末 ${stamp(a.end)}`
const resources=catalog=>{
  const kinds=new Map()
  for(const part of [...catalog.products,...catalog.components])for(const r of part.routes)for(const op of r.steps)for(const x of op.needs)kinds.set(x.name,x.kind)
  return {machines:catalog.assets.filter(x=>kinds.get(x.pool)==='machine'),skills:[...kinds].filter(([,kind])=>kind==='skill').map(([name])=>name)}
}
function choices(p){
  const catalog=p&&version(p)
  if(!catalog)return null
  const all=catalog.products.flatMap(x=>x.routes.flatMap(r=>r.requirements.materials))
  const materials=[...new Map(all.map(x=>[x.id,x])).values()]
  return {...resources(catalog),materials,products:catalog.products}
}
export function conditionText(c){
  const x=c.condition
  if(!x)return ''
  if(x.skill)return `${x.skill}　${x.count} 人　${date(x.start)} 至 ${date(x.end)}`
  if(x.material)return `${x.material}　${x.qty} ${x.unit}　${c.assumption==='缺料'?'短缺时点':'原到货'} ${date(x.start)}${x.end?'　'+(c.assumption==='缺料'?'预计补料':'推迟至')+' '+date(x.end):''}`
  return `${x.sku} / ${x.recipe}　${x.qty} ${x.unit}　${x.priority}　最早 ${date(x.start)}　交期 ${date(x.end)}`
}
function fieldsFor(kind,p,choices){
  if(!choices)return kind===conditions[0]?'':'<small>只能记录文字假设。档案回放不会应用假设。</small>'
  const {machines,skills,materials,products}=choices
  const time=(name,label)=>input(name,label,'datetime-local')
  const quantity=label=>`<label><span data-quantity>${label}</span><input name="qty" type="number" min="1" step="1"></label>`
  let content='',help=''
  if(kind==='设备停机'){
    const listed=unique(p.windows.map(w=>w.asset))
    const assets=[...machines].sort((a,b)=>Number(listed.includes(b.id))-Number(listed.includes(a.id)))
    content=select('asset','停机设备',assets.map(x=>[x.id,`${x.id}　${x.pool}${listed.includes(x.id)?' · 有窗口':''}`]),'仅记录文字假设')+input('day','停机日期','date')+input('start','开始时间','time')+input('end','结束时间','time')
    help='按工厂当地时间填写同日时段。只核对已列设备窗口，不重排。'
  }else if(kind==='人员缺勤'||kind==='加班'){
    content=select('skill','技能组',skills.map(id=>[id,id]))+input('count',kind+'人数','number','min="1" step="1"')+time('start','开始时间')+time('end','结束时间')
    help='按技能组记录人数和当地时段，不替代出勤、人员资格或加班批准。'
  }else if(kind==='缺料'||kind==='到货延期'){
    const shortage=kind==='缺料'
    content=select('material','物料',materials.map(m=>[m.id,`${m.id}　${m.label}（${m.unit}）`]))+quantity('数量')+time('start',shortage?'短缺时点':'原定到货')+time('end',shortage?'预计补料（可留空）':'推迟至')
    help='仅记录假设数量，不能视为现场净缺口或已放行库存。'+(shortage?'':'未选择物料时可只填文字说明。')
  }else if(kind==='插单'){
    content=select('sku','新增产品',products.map(x=>[x.id,x.id+'　'+x.label]))+select('recipe','拟用主工艺',[],'先选产品')+quantity('新增数量')+select('priority','优先级',['常规','优先','紧急'].map(v=>[v,v]))+time('start','最早投放')+time('end','要求交期')
    help='新增需求单独列示，不生成正式工单，不并入原排程。工艺适用性待核实。'
  }
  return content?`<div class="fields ${kind==='设备停机'?'stop-fields':''}">${content}</div><small>${help}</small>`:''
}
function parse(kind,v,list,details,fail){
  const {asset,day,start,end,skill,material,sku,recipe,priority}=v
  const qty=Number(v.qty),count=Number(v.count)
  const result={stop:null,condition:null}
  if(kind===conditions[0])return result
  const text=()=>details?result:fail('请说明假设的对象与条件。','details')
  if(!list||kind==='其他条件')return text()
  if(kind==='设备停机'){
    if(!asset)return day||start||end?fail('请选择停机对象。','asset'):text()
    if(!day)return fail('请选择停机日期。','day')
    if(!start||!end||start>=end)return fail('请填写同日停机时段，结束须晚于开始。',start?'end':'start')
    result.stop={asset,date:day,start,end};return result
  }
  if(kind==='人员缺勤'||kind==='加班'){
    if(!skill)return fail('请选择技能组。','skill')
    if(!Number.isSafeInteger(count)||count<1)return fail('人数必须为正整数。','count')
    result.condition={skill,count,start,end}
  }else if(kind==='插单'){
    const product=byId(list.products,sku)
    if(!product)return fail('请选择新增产品。','sku')
    if(!byId(product.routes,recipe))return fail('请确认拟用主工艺。','recipe')
    if(!priority)return fail('请选择插单优先级。','priority')
    if(qty>1000000)return fail('插单数量不能超过 1,000,000。','qty')
    result.condition={sku,recipe,priority,qty,unit:product.unit,start,end}
  }else{
    if(!material&&kind==='到货延期'&&!v.qty&&!start&&!end)return text()
    const item=byId(list.materials,material)
    if(!item)return fail('请选择物料。','material')
    result.condition={material,qty,unit:item.unit,start,end}
  }
  if('qty' in result.condition&&(!Number.isSafeInteger(qty)||qty<1))return fail('数量必须为正整数。','qty')
  if(!start)return fail('请填写起始时间。','start')
  if(!end&&kind!=='缺料')return fail('请填写结束时间或交期。','end')
  if(end&&end<=start)return fail('结束时间或交期须晚于起始时间。','end')
  return result
}
function preview(c){
  const p=c.plan,a=!p&&archives[c.archive]
  return p?`<b>教学模型 v${p.model}　${esc(p.definition)}</b><span>${counts(p)}　修订 r${p.revision}</span><small>随计划固定版本。现场截面未连接，不按空厂起算。</small>`:
    `<b>${a.test}　存档模型 v${a.manifest.model}　${a.job.id}</b><span>${archiveRange(a)}</span><small>只定位原请求，不恢复历史截面或生成新分支。</small>`
}
// Draft fields are namespaced by the selected source and condition; no hidden values are submitted.
export function editScenario({copy,sources,base,name,taken,save,response=false}){
  const optionsByKey=new Map(sources.map(x=>[x.key,x]))
  const source=copy?`<div class="fixed-base"><b>固定基准</b>　${esc(sources[0].label)}</div>`:`<label>推演基准<select name="base">${options(sources.map(x=>[x.key,x.label]))}<option disabled>当前现场截面（未连接）</option></select></label>`
  show(response?'保留原风险 · 增加加班应对':copy?'复制并改变一项条件':'新建推演场景',`<form id="scenarioForm" novalidate><label>场景名称<input name="name" maxlength="48" value="${esc(name)}"></label>${source}<div class="setup-preview" aria-live="polite"></div><div class="setup-start"></div><label>变更假设<select name="assumption">${options(conditions.map(x=>[x,x]))}</select></label><div class="setup-fields"></div><label>条件说明<textarea name="details" maxlength="240" placeholder="补充对象、约束或要核对的问题"></textarea></label><div class="setup-submit"><p role="alert"></p><div class="actions"><small>仅本页保留，不启动仿真</small>${btn('close','','取消','sub')}<button class="primary">保留场景</button></div></div></form>`)
  const form=dialog.querySelector('form'),el=form.elements,group=form.querySelector('.setup-fields'),start=form.querySelector('.setup-start'),error=form.querySelector('[role=alert]')
  const drafts=new Map(),modes=new Map(),anchors=new Map(),amounts=new Map()
  let key=base,kind=response?'加班':copy?.assumption||conditions[0],list,quantityKey
  if(!copy)el.base.value=base
  const sourceInput=()=>optionsByKey.get(key).input
  const fields=()=>Object.fromEntries(new FormData(form))
  const draftKey=()=>key+':'+kind
  if(response){
    el.assumption.disabled=true
    const risk=copy.stop?`${copy.stop.asset}　${copy.stop.date}　${copy.stop.start} – ${copy.stop.end}`:conditionText(copy)
    form.querySelector('.fixed-base').insertAdjacentHTML('afterend',note('保留：'+copy.assumption+'　'+esc(risk)+'。只新增加班假设，不改变原场景。'))
    if(copy.response)drafts.set(draftKey(),{details:copy.response.details,...copy.response.condition})
  }else if(copy){
    if(copy.response)form.querySelector('.fixed-base').insertAdjacentHTML('afterend',note('本次只复制风险，不带加班应对。如需修改应对，请取消后选「调整加班应对」。','warn'))
    drafts.set(draftKey(),{details:copy.details,...copy.condition,...copy.stop,day:copy.stop?.date})
  }
  function refreshUnit(){
    const product=el.sku&&byId(list.products,el.sku.value)
    if(el.recipe)el.recipe.innerHTML=options([['',product?'请选择工艺':'先选产品'],...(product?.routes||[]).map(x=>[x.id,x.id])])
    if(!el.qty)return
    const item=product||(el.material&&byId(list.materials,el.material.value))
    quantityKey=draftKey()+':'+(item?.id||'')
    group.querySelector('[data-quantity]').textContent=(el.sku?'新增数量':'数量')+(item?'（'+item.unit+'）':'')
  }
  function refresh(){
    const c=sourceInput(),v=drafts.get(draftKey())||{}
    list=choices(c.plan);el.assumption.value=kind
    form.querySelector('.setup-preview').innerHTML=preview(c)
    start.innerHTML=c.plan||copy?'':input('anchor','回放定位（可选，仅影响浏览）','text','placeholder="输入原记录号，留空从首笔开始"')
    if(el.anchor)el.anchor.value=anchors.get(key)||''
    group.innerHTML=fieldsFor(kind,c.plan,list)
    el.details.value=v.details||''
    for(const field of group.querySelectorAll('input,select'))if(v[field.name]!=null)field.value=v[field.name]
    refreshUnit();if(el.recipe)el.recipe.value=v.recipe||''
  }
  refresh()
  form.oninput=()=>{error.textContent=''}
  form.onchange=e=>{
    if(e.target===el.asset&&el.asset.value&&!el.day.value){
      const dates=unique(sourceInput().plan.windows.filter(x=>x.asset===el.asset.value).map(x=>x.date))
      if(dates.length===1)el.day.value=dates[0]
    }
    if(['sku','material'].includes(e.target.name)){
      amounts.set(quantityKey,{qty:el.qty.value,recipe:el.recipe?.value})
      refreshUnit()
      const prior=amounts.get(quantityKey)
      el.qty.value=prior?.qty||''
      if(el.recipe)el.recipe.value=prior?.recipe||''
      return
    }
    if(!['base','assumption'].includes(e.target.name))return
    drafts.set(draftKey(),fields());modes.set(key,kind)
    if(el.anchor)anchors.set(key,el.anchor.value)
    if(e.target===el.base){key=el.base.value;kind=modes.get(key)||conditions[0]}
    else kind=el.assumption.value
    refresh()
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const v=fields(),name=v.name.trim(),details=v.details.trim(),c=sourceInput()
    const fail=(message,field)=>{error.textContent=message;el[field].focus();el[field].scrollIntoView({block:'nearest'})}
    for(const input of form.querySelectorAll('input'))if(input.validity.badInput)return fail('请补全日期、时间或数量。',input.name)
    if(!name||taken(name))return fail('请填写唯一的场景名称。','name')
    let anchor=null
    if(v.anchor?.trim()){
      const raw=v.anchor.trim().replace(/^#/,'')
      if(!/^\d+$/.test(raw)||!archives[c.archive].events.some(x=>x.seq===+raw&&x.seq<=c.boundary))return fail('请输入本档案中的记录号。','anchor')
      anchor=+raw
    }
    const result=parse(kind,v,list,details,fail)
    if(!result)return
    if(response)save({...c,name,response:{assumption:kind,details,condition:result.condition}},anchor)
    else save({...c,name,assumption:kind,details,...result,response:null},anchor)
    dialog.close();document.dispatchEvent(new Event('sceneSaved'))
  }
}

export function preparation(c,stop){
  const p=c.plan,a=!p&&archives[c.archive],x=c.condition
  const line=(label,title,hint,warning=false)=>`<div class="setup-item${warning?' pending':''}"><b>${label}</b><div><strong>${title}</strong><small>${hint}</small></div></div>`
  let rows='',extra=''
  if(p){
    const catalog=version(p),data=catalog&&ledger({...p,catalog})
    const issues=p.windows.flatMap((w,i)=>{const issue=windowIssue(byId(p.jobs,w.id),w);return issue?[btn('setupWindow',i,`<b>${esc(w.id)}</b><span>${esc(issue)}</span><u>查窗口</u>`,'setup-issue')]:[]})
    rows=line('制造定义',`${esc(p.plant)}　教学模型 v${p.model}`,esc(p.definition)+(data?'　未接入生产发布':'　定义不匹配，不替换来源'),!data)+
      line('起始状态','现场截面未连接','在制、未完承诺、可分配库存和资源占用未带入。不按空厂起算。',true)+
      line('原计划',esc(p.title)+`　r${p.revision}　${counts(p)}`,p.aps?'APS 局部安排，保留指定设备、顺序和冻结条件。':'未提供排程，不按交期补画工序窗口。')
    if(p.proposal)rows+=line('计划方案',esc(p.proposal.name),esc(p.proposal.measure)+'　/　'+esc(p.proposal.requires))
    if(issues.length)extra=blockIssue(issues)
    if(data&&(x?.material||x?.skill)){
      const item=byId(data[x.material?0:1],x.material||x.skill)
      extra+=`<p class="setup-links">${x.material?'原计划用料':'原计划技能要求'}：${item?item.jobs.map(j=>esc(j.id)).join('、'):'未找到明确关联'}。仅列模型关联，不判断受阻。</p>`
    }
    if(x?.sku)extra+='<p class="setup-links">插单单列为新增需求。原计划工单、用料和排程未合并该需求。</p>'
  }else{
    rows=line('制造定义',`${a.test}　存档模型 v${a.manifest.model}`,`Factory v${a.manifest.metamodel}　${a.manifest.compiler}　${a.manifest.runtime}`)+
      line('起始状态','仅可回放完整请求',archiveRange(a)+'。不能作为新分支的起始截面。',true)+
      line('原工单',`${c.job}　${a.job.part} / ${a.job.recipe}`,`原需求 ${a.job.qty} ${a.job.unit}。不拼接本页计划。`)
  }
  const hint=c.stop?'仅核对指定设备与已列窗口的重叠。':c.assumption===conditions[0]?'未附加变更。':!x?'仅记录文字，不应用到原数据。':'仅记录输入，未进行模拟。'
  rows+=line('变更假设',`${c.assumption}　${esc(stop||conditionText(c))}`,hint+esc(c.details))
  if(c.response)rows+=line('拟议应对','加班　'+esc(conditionText(c.response)),esc(c.response.details)+'　未批准，未修改工作日历。')
  return `<div class="setup-check">${rows}</div>`+extra
}
const blockIssue=items=>`<div class="setup-issues"><strong>原排程冲突　${items.length} 个窗口</strong>${items.join('')}</div>`
