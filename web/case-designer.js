import {$,esc} from './ui.js'
import {api,workspace} from './projects.js'
import {blocks,caseContext,casePage,decisions} from './case-board.js'

const roles={operator:'返工人员',inspector:'质检员',planner:'独立复核人'}
const choices=(entries,value)=>entries.map(([id,title])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(title)}</option>`).join('')
const text=(id,label)=>`<label>${label}<input id="qb-${id}" required maxlength="100"></label>`
// The server owns the nodes and routes. The picture only selects a page.
function diagram(graph,stage,actor,coverage){
  const paths=graph.flatMap((n,i)=>n.routes.map(({to,on})=>{
    const j=graph.findIndex(m=>m.stage===to),y=i*96+33,z=j*96+33
    const path=j<0?`M150 ${y+33}v24`:j===i+1?`M150 ${y+33}v27`:
      j<i?`M258 ${y}H${j===i-1?273:293}V${z}H260`:`M42 ${y}H${i?24:6}V${z}H40`
    const active=n.stage===stage
    return `<path d="${path}" stroke="${active?'#2057c3':'#94aace'}" marker-end="url(#qb-arrow${+active})"><title>${esc(on)}</title></path>`
  }))
  return `<svg viewBox="0 0 300 ${graph.length*96}" preserveAspectRatio="none" fill="none" stroke-width="1.6" aria-hidden="true">
    <defs>${['#94aace','#2057c3'].map((color,i)=>`<marker id="qb-arrow${i}" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="${color}"/></marker>`).join('')}</defs>${paths.join('')}</svg>`+
    graph.map(n=>`<button type="button" data-sw-edge="${n.stage}" aria-pressed="${stage===n.stage}"><b>${esc(n.title)}</b>
      <small>${roles[n.role]} · ${esc(actor(n.role))}${coverage.includes(n.stage)?' · 已验证':''}</small></button>`).join('')+'<small>已结案</small>'
}

// Preview the selected submission against its own history prefix, never the
// final disposition or measurements collected by a later round of repair.
function snapshot(c,index){
  const e=c.case_log[index],log=c.case_log.slice(0,index),rows=log.filter(r=>r.serial===e.serial)
  const reading=rows.findLast(r=>r.stage==='measure'),proposal=rows.findLast(r=>r.stage==='propose')
  const task={stage:e.stage,actor:e.actor,revision:e.revision,serial:e.serial,
    proposal:['review','rework'].includes(e.stage)?proposal?.decision:''}
  const items=e.stage==='close'?c.items:[{id:e.serial,readings:e.stage==='measure'?undefined:reading?.readings}]
  return {task,record:{...c,items,cause:e.stage==='investigate'?'':c.cause,prior:e.previous,case_log:log},
    result:[decisions[e.decision],e.reference,e.permit!=='-'?'授权 '+e.permit:'',...(e.readings||[]).map(r=>r.value+' '+r.unit)].filter(Boolean).join(' · ')}
}
export async function designReview(run,modal,fail,apply){
  let verified=null,epoch=0,edited=false
  const form=modal('质量审理应用 · 成品隔离与处置','<div id="std-work">正在载入岗位与受信状态图…</div>','保存已试制草稿',()=>{
    if(verified)apply(verified.source,verified.scenario)
  },true)
  const root=$('std-work'),save=form.querySelector('[type=submit]')
  save.disabled=true;form.hasEdits=()=>edited
  const lib=await api('/api/standards')
  if(!root.isConnected)return
  if(!lib.ok||lib.generation!==workspace().generation)return fail(lib.error||'请重新加载草稿。')
  const x=run.model.executions[0],org=run.model.operations[0],graph=lib.caseGraph,protocol=lib.protocols.find(p=>p.kind==='execution')
  const secondary=x?.standards.filter(s=>s.id!==x.recheck&&!x.scopes.some(a=>a.standard===s.id))
  const staff=org?.people.filter(p=>![x?.inspector,x?.planner].includes(p.resource))
  if(!x||!org||!secondary.length||!staff.length){
    root.textContent='需要受控执行、制造运营、独立的三岗人员，以及一项未用于工序放行的次要特性。可导入 examples/business/review.scm 与 review-trial.scm 体验。';return
  }
  const policy=structuredClone(lib.caseStandard||{id:protocol.id,worker:staff[0].resource,feature:secondary[0].id,allowance:0,panels:[]})
  let stage='review',coverage=[]
  const live=()=>({...policy,graph,readings:[x.recheck,policy.feature].map(id=>x.standards.find(s=>s.id===id))})
  const actor=role=>role==='operator'?policy.worker:x[role]
  root.innerHTML=`<div class="sw-context"><b>${esc(protocol.id)}</b>${esc(lib.site)} · 草稿 #${lib.generation} · 整厂成品审理
    <small>主特性 ${esc(x.recheck)} 不允许让步。质检 ${esc(x.inspector)}，复核 ${esc(x.planner)}。流程路径由内核保护。</small></div>
    <section class="sw-head"><label>返工岗位资源<select id="qb-worker">${choices(staff.map(p=>[p.resource,p.resource+' · '+p.id]),policy.worker)}</select></label>
      <label>次要特性<select id="qb-feature">${choices(secondary.map(s=>[s.id,s.id+' · '+s.unit]),policy.feature)}</select></label>
      <label>最大让步偏差 · 0 禁止<input type="number" required min="0" max="1000000" step="1" id="qb-limit" value="${policy.allowance}"></label></section>
    <div class="sw-columns"><section><h3>01　状态转换与岗位</h3><div id="qb-graph"></div></section>
      <section><h3>02　节点页面</h3><div id="qb-path"></div>${text('title','任务标题')}${text('instruction','操作指导')}
      <label>优先展示<select id="qb-lead">${choices(Object.entries(blocks))}</select></label>
      <label>数据版式<select id="qb-layout">${choices([['stack','纵向排列'],['columns','重点数据 + 两栏']])}</select></label>
      <button type="button" class="btn" id="qb-reset">恢复此页默认值</button>
      <small>页面可调整显示顺序，不得隐藏实测、审批依据或授权号。返工后必须重新实测。</small></section>
      <section id="std-preview"><h3>03　工位预览</h3><div id="qb-preview"></div></section></div>
    <details id="std-script"><summary>试制场景 · 不写入生产</summary><textarea id="std-scenario" rows="7" spellcheck="false" aria-label="审理试制场景"></textarea></details>
    <div class="sw-trial"><button type="button" class="btn" id="qb-try">校验并试制</button><span id="std-result" role="status">每个修改的节点都须实际办理，完成审理和工单交付后才能保存。</span></div>`
  $('std-scenario').value=run.scenario;form.querySelector('.modal-actions').prepend($('qb-try'))
  function invalidate(){
    epoch++;edited=true;verified=null;coverage=[];save.disabled=true;$('qb-try').disabled=false
    $('problem').textContent='';$('std-result').textContent='已变更，请重新试制。'
  }
  function draw(position=0){
    const p=live(),page=casePage(p,stage),people=actor(page.role)
    $('qb-graph').innerHTML=diagram(graph,stage,actor,coverage)
    $('qb-path').innerHTML=`<b>${esc(page.title)}</b>`+page.routes.map(r=>`<small>${esc(r.on)} → ${esc(graph.find(n=>n.stage===r.to)?.title||'已结案')}</small>`).join('')
    const samples=verified?.status.execution.cases.flatMap(c=>c.case_log.flatMap((e,i)=>e.stage===stage?[[c,i]]:[]))||[]
    const sample=samples[position]&&snapshot(...samples[position])
    const picker=samples.map(([c,i],k)=>[k,`${c.id} · ${c.case_log[i].serial} / ${c.case_log[i].reference} · ${c.case_log[i].time_ms} ms`])
    $('qb-preview').innerHTML=`<b>${esc(page.title)}</b>`+(sample?
      `<label>试制记录 · 提交前<select id="qb-sample">${choices(picker,position)}</select></label>`:'<small>页面示意 · 不预填现场观测</small>')+
      caseContext(p,page,sample?.record,sample?.task||{stage,serial:'待办单件',actor:people})+
      (stage==='measure'?p.readings.map(r=>`<small>${esc(`${r.id} / ${r.gauge} · ${r.unit}`)}</small>`).join(''):'')+
      (sample?`<b>试制结果 · ${esc(sample.result)}</b>`:'<button class="btn" type="button" disabled>确认提交</button>')
  }
  const fields=['title','instruction','lead','layout']
  function select(id){
    stage=id
    const p=casePage(live(),stage)
    for(const k of fields)$('qb-'+k).value=p[k]
    draw()
  }
  $('qb-graph').onclick=e=>{const b=e.target.closest('button');if(b)select(b.dataset.swEdge)}
  $('qb-reset').onclick=()=>{policy.panels=policy.panels.filter(p=>p.stage!==stage);invalidate();select(stage)}
  root.oninput=({target:t})=>{
    if(t.id==='qb-sample')return draw(+t.value)
    invalidate();policy.worker=$('qb-worker').value;policy.feature=$('qb-feature').value;policy.allowance=+$('qb-limit').value
    if(fields.includes(t.id.slice(3))){
      const panel=Object.fromEntries(fields.map(k=>[k,$('qb-'+k).value]))
      policy.panels=[...policy.panels.filter(p=>p.stage!==stage),{stage,...panel}]
    }
    draw()
  }
  $('qb-try').onclick=async()=>{
    if(!form.reportValidity())return
    invalidate();draw();const ticket=epoch
    $('qb-try').disabled=true;$('std-result').textContent='正在核对审理、库存变动和净交付…'
    const r=await api('/api/standards/review',{expected:lib.generation,policy,scenario:$('std-scenario').value})
    if(!root.isConnected||ticket!==epoch)return
    $('qb-try').disabled=false
    if(!r.ok)$('std-result').textContent='校验未通过：'+r.error
    else{
      verified=r;coverage=r.coverage;save.disabled=false;draw()
      const results=r.status.execution.cases.flatMap(c=>c.items.map(i=>`${c.id} / ${i.id} · ${decisions[i.result]}`))
      $('std-result').textContent=`试制完成 · ${new Set(coverage).size} 个节点 / ${coverage.length} 次办理　`+results.join('　')
    }
    $('std-result').scrollIntoView({block:'nearest'})
  }
  select(stage)
}
