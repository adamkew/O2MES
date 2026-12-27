import {esc,btn,pick,props,block,table,row,dialog,show,note,download,unique} from './shared.js'
import {windowIssue} from './methods.js'
import {ledger} from './readiness.js'

// Local alternatives belong to one plan document. A revision pins all orders and APS constraints.
const books=new WeakMap()
const title=o=>`r${o.plan.revision}　${o.name}`
const active=b=>b.options[b.index]
const available=(b,o)=>o.plan.revision===b.revision
const opt=(o,i)=>`<option value="${i}">${esc(title(o))}</option>`
const finish=()=>{dialog.close();document.dispatchEvent(new Event('optionSaved'))}
const submit=label=>`<div class="choice-submit"><p role="alert"></p><div class="actions">${btn('close','','取消','sub')}<button class="primary">${label}</button></div></div>`
function book(s,snapshot){
  if(!books.has(s))books.set(s,{options:[],drafts:[],index:-1})
  const b=books.get(s)
  if(b.revision!==s.rev){
    b.revision=s.rev
    b.index=b.options.length
    b.options.push({name:'原安排',plan:snapshot(s),measure:'无附加措施',requires:'按原条件核对',origin:null})
  }
  return b
}
function basis(o){
  const {plan,...attributes}=o
  return structuredClone({...plan,proposal:attributes})
}
export const optionJobs=(s,snapshot)=>active(book(s,snapshot)).plan.jobs
export const optionInput=(s,snapshot)=>basis(active(book(s,snapshot)))
export function optionExists(s,snapshot,input){
  return book(s,snapshot).options.some(o=>o.plan.revision===s.rev&&o.name===input.proposal?.name&&JSON.stringify(basis(o))===JSON.stringify(input))
}
export function optionBar(s,snapshot){
  if(!s.jobs.length)return ''
  const b=book(s,snapshot),o=active(b),all=b.options.flatMap((x,i)=>available(b,x)?[[String(i),x.name]]:[])
  const current=b.drafts.filter(d=>d.option===o).length
  return `<div class="option-bar"><div><b>计划方案</b>${pick('planOption','当前计划方案',all,String(b.index))}${btn('optionNew','','新建候选','link')}${btn('optionCompare','','方案比选','sub')}${btn('optionScope','','拟定释放范围','sub')}${b.drafts.length?btn('optionDrafts','','草稿 '+b.drafts.length,'link'):''}</div>
    ${o.origin?`<p><b>拟议措施</b>　${esc(o.measure)}<small>待落实：${esc(o.requires)}　/　未验证</small></p>`:''}
    ${current?`<small>当前方案有 ${current} 份待核草稿，均未提交。</small>`:''}${!o.origin&&b.options.some(x=>x.origin&&!available(b,x))?'<small>需求已修订，当前按原安排核对。旧方案仅供比选。</small>':''}</div>`
}
function conflicts(p){
  return p.windows.flatMap(w=>{
    const issue=windowIssue(p.jobs.find(j=>j.id===w.id),w)
    return issue?[{id:w.id,issue}]:[]
  })
}
function create(s,b,source,scene){
  const suggested=scene?.action||''
  const choices=source.plan.jobs.flatMap((j,i)=>{
    if(scene||j.source||source.plan.windows.some(w=>w.id===j.id))return []
    const routes=s.catalog.products.find(p=>p.id===j.sku)?.routes||[]
    if(routes.length<2)return []
    return [`<label>${esc(j.id)}　${esc(j.sku)}<select name="method${i}">${routes.map(r=>`<option ${r.id===j.recipe?'selected':''}>${esc(r.id)}</option>`).join('')}</select></label>`]
  })
  const methods=choices.length?`<div><b>候选主工艺</b><small>仅无外部安排的本地工单。目录可选不等于已批准适用。</small><div class="fields">${choices.join('')}</div></div>`:''
  const from=scene?`<div class="transfer-facts">${props([['来源场景',esc(scene.name)],['风险（只读）',esc(scene.risk||'未附加')],['分支结果','未运行']])}</div>`:''
  show(scene?'带回计划 · 另存候选':'新建候选方案',`<form class="plan-choice"><div class="option-origin"><b>${esc(source.plan.plant)}　${esc(source.plan.title)}</b><small>沿用 ${esc(title(source))} 的 ${source.plan.jobs.length} 张需求与 ${source.plan.windows.length} 个窗口。以下措施完整替代原附加措施。</small></div>${from}
    <label>方案名称<input name="optionName" maxlength="40" placeholder="为本次安排命名"></label>${methods}
    <label>拟议措施<textarea name="measure" maxlength="320" placeholder="例如：申请增加试车人员班次">${esc(scene?suggested:source.origin?source.measure:'')}</textarea></label>
    <label>成立条件与待落实事项<textarea name="requires" maxlength="240" placeholder="例如：班次需批准，设备开放时间另核">${esc(!scene&&source.origin?source.requires:'')}</textarea></label>
    ${note('不改变工单需求、原排程或正式日历。风险仅作依据，不代表措施已经生效。')}${submit('另存并查看')}</form>`)
  const f=dialog.querySelector('form')
  f.oninput=()=>{f.querySelector('[role=alert]').textContent=''}
  f.onsubmit=e=>{
    e.preventDefault()
    const name=f.elements.optionName.value.trim(),measure=f.elements.measure.value.trim(),requires=f.elements.requires.value.trim()
    const fail=(field,text)=>{f.querySelector('[role=alert]').textContent=text;f.elements[field].focus()}
    if(!name||b.options.some(o=>available(b,o)&&o.name===name))return fail('optionName','请输入本修订内不重复的方案名称。')
    if(!measure)return fail('measure','请明确拟采取的措施，不把风险直接当成安排。')
    if(!requires)return fail('requires','请列出仍需落实的条件。')
    const plan=structuredClone(source.plan)
    plan.jobs.forEach((j,i)=>{
      const method=f.elements['method'+i]
      if(method)j.recipe=method.value
    })
    b.options.push({name,plan,measure,requires,origin:{parent:source.name,scene:scene||null}})
    s.review=null;b.index=b.options.length-1;finish()
  }
  f.elements.optionName.focus()
}
const fields={sku:'产品',qty:'数量',unit:'单位',start:'最早投放',end:'交期',priority:'优先级',recipe:'主工艺',definition:'制造定义',notes:'特殊要求'}
const value=x=>esc(x??'—')||'—'
function delta(label,a,b){return row([esc(label),value(a),value(b)],a!==b)}
export function orderChanges(a,b){
  const old=new Map(a.jobs.map(j=>[j.id,j])),now=new Map(b.jobs.map(j=>[j.id,j]))
  const rows=[]
  const description=j=>j?`${j.sku} / ${j.recipe}　${j.qty} ${j.unit}　${j.end.replace('T',' ')}`:'未列入'
  for(const id of unique([...old.keys(),...now.keys()])){
    const x=old.get(id),y=now.get(id)
    if(!x||!y)rows.push(delta(`${id}　${y?'新增':'不再列入'}`,description(x),description(y)))
    else for(const [field,label] of Object.entries(fields))if(x[field]!==y[field]){
      const format=v=>['start','end'].includes(field)?v.replace('T',' '):v
      rows.push(delta(`${id}　${label}`,format(x[field]),format(y[field])))
    }
  }
  return rows.length?block('工单输入差异',table(['工单 / 字段','参照','当前'],rows,'option-diff')):''
}
function compare(s,b){
  const ref=b.options.findIndex((x,i)=>i!==b.index&&available(b,x))
  show('方案比选',`<form class="plan-choice"><div class="fields"><label>参照方案<select name="left">${b.options.map(opt).join('')}</select></label><label>当前候选<select name="right">${b.options.map(opt).join('')}</select></label></div><div class="option-result"></div>${submit('选作当前方案')}</form>`)
  const f=dialog.querySelector('form'),{left,right}=f.elements
  right.value=b.index;left.value=ref<0?Math.max(0,b.index-1):ref
  function refresh(){
    const a=b.options[+left.value],c=b.options[+right.value]
    const rows=[['计划修订',o=>'r'+o.plan.revision],['工单',o=>o.plan.jobs.length+' 张'],['制造定义',o=>o.plan.definition],['排程',o=>o.plan.aps||'未提供'],['窗口 / 冻结',o=>`${o.plan.windows.length} / ${o.plan.windows.filter(w=>w.frozen).length}`],['来源场景',o=>o.origin?.scene?.name],['风险依据',o=>o.origin?.scene?.risk],['拟议措施',o=>o.measure],['待落实',o=>o.requires],['原窗口冲突',o=>conflicts(o.plan).map(x=>x.id).join('、')||'未检出']].map(([label,get])=>delta(label,get(a),get(c)))
    const stale=!available(b,c),same=a===c
    f.querySelector('.option-result').innerHTML=note(stale?'右侧是旧修订，只能查阅。请选择当前修订的候选。':same?'两侧为同一方案。可另建候选后比较。':'仅比较输入。未运行，不能判断交付改善；选用不等于释放。',stale?'warn':'')+table(['比较项','参照','当前'],rows,'option-diff')+orderChanges(a.plan,c.plan)
    f.querySelector('.primary').disabled=stale||same
  }
  refresh();f.onchange=refresh
  f.onsubmit=e=>{e.preventDefault();if(!f.querySelector('.primary').disabled){s.review=null;b.index=+right.value;finish()}}
}
function checkScope(s,o,ids){
  const plan=o.plan,chosen=new Set(ids),inScope=j=>chosen.has(j.id)
  const windows=plan.windows.filter(inScope),issues=conflicts(plan)
  const data=ledger({...plan,catalog:s.catalog})
  const shared=list=>list.filter(x=>x.jobs.some(inScope)&&x.jobs.some(j=>!inScope(j))).map(x=>x.id)
  return {selected:ids,remaining:plan.jobs.filter(j=>!inScope(j)).map(j=>j.id),windows,
    conflicts:issues.filter(inScope),outsideConflicts:issues.filter(x=>!inScope(x)),
    noWindows:ids.filter(id=>!windows.some(w=>w.id===id)),
    sharedMaterials:data?shared(data[0]):null,sharedGroups:data?shared(data[1]):null,
    sharedAssets:unique(windows.filter(w=>plan.windows.some(x=>!inScope(x)&&x.asset===w.asset)).map(w=>w.asset))}
}
function scopeInfo(info){
  const {selected,remaining,windows,conflicts,outsideConflicts,noWindows,sharedMaterials,sharedGroups,sharedAssets}=info
  const list=xs=>xs===null?'定义不匹配，未核对':xs.map(esc).join('、')||'未列出'
  return `<div class="scope-check"><b>拟交接 ${selected.length} 张　保留 ${remaining.length} 张　范围内冻结 ${windows.filter(w=>w.frozen).length} 个窗口</b>`+
    (conflicts.length?note('范围内原冲突：'+conflicts.map(x=>esc(x.id+'　'+x.issue)).join('；'),'warn'):'')+
    (outsideConflicts.length?note('范围外仍有冲突：'+list(outsideConflicts.map(x=>x.id))+'。不因未勾选而解除。'):'')+
    (noWindows.length?note('未提供窗口：'+list(noWindows),'warn'):'')+
    (remaining.length?`<p>与保留工单共用的指定设备：${list(sharedAssets)}</p><details><summary>查共同物料与能力要求</summary><p>物料：${list(sharedMaterials)}</p><p>能力组：${list(sharedGroups)}</p></details>`:'')+
    note('仅列模型关联。未核对跨单组批、在制容量、现场承诺、齐套与制品生效窗口。不能判定可拆分或允许投放。')+'</div>'
}
function scope(s,b){
  const o=active(b),p=o.plan
  show('拟定释放范围',`<form class="plan-choice"><div class="option-origin"><b>${esc(p.title)}　${esc(title(o))}</b><small>${esc(o.measure)}　/　待落实：${esc(o.requires)}</small></div>
    <fieldset class="scope-list"><legend>本次拟交接工单（整单）</legend>${p.jobs.map((j,i)=>`<label><input type="checkbox" name="orders" value="${i}"><b>${esc(j.id)}</b><span>${esc(j.sku)}　${j.qty} ${j.unit}</span><small>${esc(j.end.replace('T',' '))}</small></label>`).join('')}</fieldset>
    <div class="scope-result" aria-live="polite"></div><label>选用理由及本次交接说明<textarea name="reason" maxlength="320" placeholder="说明本次范围、未落实条件及处理建议"></textarea></label>${submit('保留待核草稿')}</form>`)
  const f=dialog.querySelector('form')
  const ids=()=>new FormData(f).getAll('orders').map(i=>p.jobs[+i].id)
  function refresh(){
    const selected=ids()
    f.querySelector('.scope-result').innerHTML=selected.length?scopeInfo(checkScope(s,o,selected)):note('请选择工单。未选择不会默认整份计划。')
    f.querySelector('.primary').disabled=!selected.length
  }
  f.onchange=refresh;refresh()
  f.oninput=()=>{f.querySelector('[role=alert]').textContent=''}
  f.onsubmit=e=>{
    e.preventDefault();const selected=ids(),reason=f.elements.reason.value.trim()
    if(!selected.length)return
    if(!reason){f.querySelector('[role=alert]').textContent='请说明选用理由及交接范围。';f.elements.reason.focus();return}
    b.drafts.push({option:o,scope:checkScope(s,o,selected),reason});finish()
  }
}
function drafts(b){
  show('释放草稿 · 未提交',`<div class="plan-choice"><label>本页草稿<select name="draft">${b.drafts.map(({option:o},i)=>`<option value="${i}">草稿 ${i+1}　${esc(title(o))}</option>`).reverse().join('')}</select></label><div class="draft-facts"></div><div class="actions">${btn('close','','关闭','sub')}<button type="button" class="primary">导出待核草稿</button></div></div>`)
  const select=dialog.querySelector('[name=draft]'),button=dialog.querySelector('.plan-choice .primary')
  function refresh(){
    const {option:o,scope,reason}=b.drafts[+select.value],stale=!available(b,o)
    dialog.querySelector('.draft-facts').innerHTML=(stale?note('旧修订，仅供查阅。请按当前需求重新拟定。','warn'):'')+props([['方案依据',esc(o.plan.title)+' / '+esc(title(o))],['拟议措施',esc(o.measure)],['待落实',esc(o.requires)],['本次范围',scope.selected.map(esc).join('、')],['保留工单',scope.remaining.map(esc).join('、')||'无'],['理由',esc(reason)]])+scopeInfo(scope)
    button.disabled=stale
    button.onclick=()=>{if(!stale)download('release-draft',{status:'local-review-only',submitted:false,validation:'not-run',number:+select.value+1,reason,scope,referencePlan:basis(o)})}
  }
  select.onchange=refresh;refresh()
}
export function optionAction(s,snapshot,go,id,scene){
  const b=book(s,snapshot)
  if(go==='planOption'){
    if(b.options[+id]&&available(b,b.options[+id])){s.review=null;b.index=+id}
    return
  }
  if(go==='optionNew')create(s,b,active(b),scene)
  if(go==='optionCompare')compare(s,b)
  if(go==='optionScope')scope(s,b)
  if(go==='optionDrafts')drafts(b)
  return 'modal'
}
