// These views only explain the compiler and verifier output. Resource
// eligibility is never inferred from display names or recomputed in Studio.
import {$, esc, svg, clock, seconds} from './ui.js'
import {workspace} from './projects.js'

const list = values => values.map(esc).join(' · ') || '—'
const json = value => '<pre>'+esc(JSON.stringify(value,null,2))+'</pre>'
const reason = {matched:'符合',pool:'资源池不符',missing:'未声明能力或资质',capability:'能力类型不符',
  material:'材料不符',diameter:'直径超出范围',accuracy:'精度不足',dimensions:'尺寸声明不符'}
const roleName = {operation:'工艺',machine:'设备',skill:'人员',attempt:'执行尝试',evidence:'检验证据',unit:'单件',decision:'决策'}
const path = steps => steps.map(esc).join(' → ')
const opKey = row => JSON.stringify([row.recipe,row.op])
let selection

function versions(m){
  if(!m)return ''
  const fields=[['本体',m.ontology?m.ontology+' v'+m.ontology_version:'未声明'],['元模型',m.metamodel],
    ['工厂模型',m.model],['规则',m.rules],['编译器',m.compiler],['运行时',m.runtime]]
  return `<section id="sem-versions"><b>版本清单</b>
    <dl>${fields.map(([k,v])=>`<dt>${k}</dt><dd>${esc(v??'—')}</dd>`).join('')}</dl>
    <small>清单摘要</small><code>${esc(m.digest)}</code>
    </section>`
}

export function semanticInspector(r){
  const v=r.verification
  return `<div class="sem-inspector">${v?.checked?`<div>${svg('CircleCheck')} 逐次派工核验通过</div>
    <p>共 ${v.checked} 次派工，其中 ${v.bound} 次按绑定的能力与资质核验。</p>`:
    '<p>暂无可核验的派工记录。</p>'}
    ${r.execution?`<p>${r.ir.filter(o=>o.semantic&&o.control).length} / ${r.ir.length} 道工序已绑定执行约束。${v?.quality!=null?'已核验 '+v.quality+' 次质量处置。':''}</p>`:''}
    ${versions(r.manifest)}</div>`
}

function matchRows(model,xs){
  return xs.map(c=>{
    const a=model.assets.find(a=>a.id===c.asset)
    const facts=[...(a?.provides||[]).map(p=>
      `${p.type} · ${p.material} · ${p.min}–${p.max} ${p.unit} · 精度 ${p.accuracy} ${p.unit}`),
      ...(a?.capabilities||[]).map(p=>p.type+' · '+p.material),
      ...(a?.qualifications||[]).map(q=>q.type)]
    return `<tr>
      <td><b>${esc(c.asset)}</b><small>${esc(c.pool)}</small></td>
      <td><span class="${c.accepted?'sem-ok':'sem-off'}">${esc(reason[c.reason]||c.reason)}</span></td>
      <td>${path(c.path)||'—'}${facts.length?`<small>${list(facts)}</small>`:''}</td>
    </tr>`
  }).join('')
}

function matches(r,s){
  const eligible=s.candidates.filter(c=>c.accepted),rest=s.candidates.filter(c=>!c.accepted)
  return `<article id="sem-candidates"><h3>静态资格 <small>派工时复核在线状态、班次与占用</small></h3>
    <table><thead><tr><th>资源 / 能力组</th><th>判定</th><th>能力继承路径与资源声明</th></tr></thead>
    <tbody>${matchRows(r.model,eligible)}</tbody></table>
    ${rest.length?`<details><summary>${svg('ChevronDown')}已排除 ${rest.length} 项资源</summary>
    <table><tbody>${matchRows(r.model,rest)}</tbody></table></details>`:''}</article>`
}

function evidence(r,mode,items){
  const live=mode==='live', canSeek=mode==='history'||mode==='sim'
  return `<article id="sem-evidence"><h3>派工证据 <small>${live?'已提交':canSeek?'整次记录 · 点击序号定位':'仿真预览'} · ${items.length} 次</small></h3>
    ${items.length?`<div class="fac-table"><table><thead><tr>
      <th>事件</th><th>时刻</th><th>领批</th><th>设备</th><th>人员</th><th>令牌</th>
    </tr></thead><tbody>${items.map(x=>{
      // Archive events use elapsed time, while evidence retains the original clock.
      const t=r.events[x.seq-1].time_ms
      return `<tr data-evidence="${x.token}"><td>${canSeek?
        `<button type="button" data-act="evidence-seek" data-arg="${t}">#${x.seq}</button>`:'#'+x.seq}</td>
        <td>${live?new Date(t).toLocaleString():clock(t)}</td>
        <td>${esc(x.lot)}</td><td>${esc(x.machine)}</td><td>${esc(x.worker)}</td><td>${x.token}</td></tr>`
    }).join('')}</tbody></table></div>`:'<p>本次记录中该工序还没有派工。</p>'}</article>`
}

export function highlightEvidence(tokens) {
  const el=$('sem-evidence')
  if(el)for(const row of el.querySelectorAll('tr[data-evidence]'))
    row.classList.toggle('current',tokens.includes(+row.dataset.evidence))
}

function executionRules(c){
  if(!c)return ''
  const a=c.strategy,q=c.standard,p=c.policy
  const rows=[['执行尝试',path(a.path),a.mode==='confirmed'?'接单与开工各限 '+seconds(a.timeout)+' s':'直接开工'],
    ['实测证据',path((q||c.recheck).path),q?`${q.id} v${q.revision} · ${q.lower} – ${q.upper} ${q.unit} · ${q.gauge} / ${c.poolInspection?'合格人员轮岗':c.inspector}`:'本工序无检验要求'],
    ...(q?[['检验计划',({sample:'抽样 '+c.count+' 件',all:'逐件全检',batch:'批次检验'})[c.sampling],
               c.standards.map(x=>x.id+' v'+x.revision).join('、')]]:[]),
    ['单件谱系',path(c.unit_path),'换件复检 · '+c.recheck.id],
    ['恢复决策',path(p.path),p.id+' · '+p.alternatives.map(a=>a.id).join(' / ')+' · 审批 '+c.planner]]
  return `<article><h3>执行约束 <button type="button" class="btn" data-act="fac-page" data-arg="execution">执行与质量 ${svg('ChevronRight')}</button></h3>
    <div class="fac-table"><table><tbody>${rows.map(([label,type,detail])=>
      `<tr><th>${label}</th><td>${type}</td><td>${esc(detail)}</td></tr>`).join('')}</tbody></table></div></article>`
}

function boundOperation(r,mode,op){
  const s=op.semantic
  const selected=r.verification.evidence.filter(x=>opKey(x)===opKey(op))
  const accepted=role=>s.candidates.filter(c=>c.accepted&&c.role===role).map(c=>c.asset)
  return `<div class="sem-path">
    <div class="sem-ancestry">${svg('GitBranch')} 类型继承 <b>${path(s.path)}</b>
      <button type="button" data-act="factory-ontology" data-arg="${r.ir.indexOf(op)}">查看本体 ${svg('ChevronRight')}</button>
    </div>
    <div class="sem-flow">
      <section><small>01　工序绑定</small><b>${esc(op.recipe)} / ${esc(op.op)}</b>
        <span>${esc(s.material)}</span><span>${s.diameter_um?`直径 ${s.diameter_um} μm · 公差 ${s.tolerance_um} μm`:'按工艺能力匹配'}</span></section>
      ${svg('ChevronRight')}
      <section><small>02　规则来自 ${esc(s.rule)}</small>
        ${['machine','skill'].map(k=>`<span>${roleName[k]}　<b>${esc(s[k])}</b></span>`).join('')}</section>
      ${svg('ChevronRight')}
      <section><small>03　候选资源</small><b>${list(accepted('machine'))}</b><span>${list(accepted('skill'))}</span></section>
    </div></div>
    <div class="sem-result">${svg('CircleCheck')} ${selected.length?'已核验 '+selected.length+' 次派工':'本次无该工序派工'}
      <span>${selected.length?'实际设备　'+list([...new Set(selected.map(x=>x.machine))]):''}</span>
      <button type="button" data-act="view-evidence">查看证据 ${svg('ChevronDown')}</button>
    </div>
    ${executionRules(op.control)}${matches(r,s)}${evidence(r,mode,selected)}`
}

export function semanticView(el,r,mode,tokens,onPart){
  if(!r.ir||!r.verification){el.innerHTML='<p class="empty">等待执行记录</p>';return}
  const rows=r.ir
  const ordered=[...rows.filter(o=>o.semantic),...rows.filter(o=>!o.semantic)]
  const preferred=selection||JSON.stringify(workspace()?.focus)
  const idx=Math.max(0,ordered.findIndex(op=>opKey(op)===preferred))
  const focus=ordered[idx]
  const recipe=r.model.recipes.findIndex(x=>x.id===focus.recipe)
  const op=r.model.recipes[recipe].steps.findIndex(x=>x.id===focus.op)
  onPart(r.model.recipes[recipe].part,focus.recipe)
  el.innerHTML=`<div class="sem-toolbar">
    <label><select aria-label="选择工艺和工序" id="sem-operation">
      ${ordered.map((x,i)=>`<option value="${i}" ${i===idx?'selected':''}>${esc(x.recipe)} / ${esc(x.op)}${x.semantic?'':' · 资源池'}</option>`).join('')}
    </select></label>
    <button class="btn" type="button" data-act="factory-ir" data-arg="${rows.indexOf(focus)}">${svg('CodeXml')}查看 IR</button>
    ${mode==='model'?`<button class="btn" type="button" data-act="factory-op" data-arg="${recipe}-${op}">${svg('SquarePen')}编辑工序</button>
      <button class="btn" type="button" data-act="factory-compare">${svg('GitBranch')}基线对照</button>`:''}
    </div>
    ${focus.semantic?boundOperation(r,mode,focus):`<article><h3>按资源池派工
      ${r.model.ontologies?.length?`<button class="btn" type="button" data-act="factory-ontology" data-arg="${rows.indexOf(focus)}">查看本体</button>`:''}
      </h3><p>${esc(focus.recipe)} / ${esc(focus.op)} 未绑定本体类型，按 ${list(focus.requires)} 联合派工。</p>
      ${r.model.ontologies?.length?'':'<p>当前模型未声明本体。请在「物料与工艺」核对工序所需的资源池，在「资源与人员」核对资源及班次。</p>'}</article>`}
    ${!focus.semantic?executionRules(focus.control):''}
    ${mode==='live'?semanticInspector(r):''}`
  $('sem-operation').onchange=e=>{
    selection=opKey(ordered[+e.target.value])
    semanticView(el,r,mode,tokens,onPart)
  }
  highlightEvidence(tokens)
}

export function inspectOntology(r,index,modal){
  const ontology=r.model.ontologies[0], op=r.ir[index], s=op.semantic
  const used=new Set(s?[...s.path,...s.candidates.filter(c=>c.accepted).flatMap(c=>c.path)]:[])
  const control=op.control
  if(control)for(const step of [...control.strategy.path,...control.policy.path,...control.unit_path,
    ...control.recheck.path,...(control.standard?.path||[])])used.add(step)
  const children=new Map()
  for(const c of ontology.concepts){
    if(!children.has(c.parent))children.set(c.parent,[])
    children.get(c.parent).push(c)
  }
  function tree(nodes){
    return '<ul>'+nodes.map(c=>`<li>
      <span class="${used.has(c.id)?'used':''}">${esc(c.id)}</span>
      ${children.has(c.id)?tree(children.get(c.id)):''}</li>`).join('')+'</ul>'
  }
  modal('本体快照 · '+ontology.id+' v'+ontology.version,`
    <section id="sem-ontology">
      <p>${esc(op.recipe)} / ${esc(op.op)} · ${s?'蓝色标记工序、合格资源和执行约束的继承路径。':'此工序未绑定类型。'}</p>
      <div class="sem-taxonomy">${Object.entries(roleName).map(([key,label])=>
        `<div><b>${label}分类</b>${tree(children.get('-').filter(c=>c.kind===key))}</div>`).join('')}</div>
      <table><thead><tr><th>工艺类型</th><th>所需设备能力</th><th>所需人员资质</th><th>规则</th></tr></thead>
      <tbody>${ontology.needs.map(n=>`<tr><td>${esc(n.type)}</td><td>${esc(n.machine)}</td>
        <td>${esc(n.skill)}</td><td>${n.type===s?.rule?'<span class="sem-ok">本工序引用</span>':'—'}</td></tr>`).join('')}</tbody></table>
    </section>`,null,null,true)
}

export function inspectIR(r,index,modal){
  const op=r.ir[index]
  modal('编译结果 · '+op.recipe+' / '+op.op,
    `<section class="sem-code"><b>工序 IR</b>${json(op)}
      <b>版本清单</b>${json(r.manifest)}</section>`,null,null,true)
}

// The server determines the first differing item in each stream. Show the
// first field that changed, keeping both complete records available.
const labels = {cycle:'节拍 ms', setup:'准备 ms', time_ms:'时刻 ms', capacity:'容量',
  tolerance_um:'公差 μm', diameter_um:'直径 μm',material:'材料',machine:'设备能力',skill:'人员资质'}
const dispatchKeys=['事件类型','领批','令牌','工序','设备','计划时长 ms','数量','人员','夹具','刀具','工艺版本']
function fieldChange(a,b) {
  if(a===b)return
  if(a&&b&&typeof a==='object'&&typeof b==='object'){
    for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
      const change=fieldChange(a[key],b[key])
      if(change)return [labels[key]||key,...change]
    }
  }else return [a,b]
}
function difference(name,label,pair,format){
  if(!pair)return `<div class="sem-identical" data-change="${name}">${svg('Check')}${label}一致</div>`
  const {before,after}=pair
  const field=fieldChange(before,after)
  const dispatch=field?.[0]==='event'&&before?.event?.[0]==='dispatched'&&after?.event?.[0]==='dispatched'
  const property=dispatch?dispatchKeys[field[1]]:(field||[]).slice(0,-2).join(' / ')
  const item=(title,x,val)=>`<div><small>${title}</small>${x?format(x):'无记录'}
      ${property?`<code>${esc(property)}　${esc(val&&typeof val==='object'?'展开查看':val??'—')}</code>`:''}</div>`
  return `<section data-change="${name}"><details><summary>${svg('ChevronDown')}首个${label}差异</summary>
    <div class="sem-code">${json({before,after})}</div></details>
    <div class="sem-changed">${item('基线',before,field?.at(-2))}${item('当前草稿',after,field?.at(-1))}</div></section>`
}
function report(data){
  function model(m){
    return `<div>v${m.version} · ${m.seq} 条事件 · ${clock(m.time_ms)}
       <small>绑定派工 ${m.verification.bound} 次 · ${esc(m.manifest.digest?.slice(0,12)||'旧版')}</small></div>`
  }
  const frame=f=>'#'+f.seq+' · '+seconds(f.time_ms)+' s'
  function event(x){
    const [kind,lot,,op,machine,,qty,worker]=x.event
    const description=kind==='dispatched'?['派工',lot,op+' × '+qty,machine,worker]:x.event
    return frame(x)+' · '+list(description)
  }
  return `<div class="sem-changed">${model(data.baseline)}${model(data.candidate)}</div>
    ${difference('ir','工序 IR ',data.first_ir,x=>esc(x.recipe)+' / '+esc(x.op))}
    ${difference('event','事件',data.first_event,event)}
    ${difference('frame','批次状态',data.first_frame,frame)}`
}

export async function compareFactory(r,modal,api){
  modal('基线对照 · 同一场景',`<div id="sem-diff" aria-live="polite">正在读取生产版本…</div>
    <label>基线 DSL · 可编辑或粘贴其他模型，仅用于本次对照
      <textarea name="baseline" required rows="5" spellcheck="false"></textarea></label>`,
    '重新对照',({baseline})=>compare(baseline),true)
  const panel=$('sem-diff'), box=document.querySelector('#modal-form [name=baseline]'),
    submit=document.querySelector('#modal-form [type=submit]')
  $('dialog').classList.add('engineering')
  async function compare(baseline,title='自定义基线'){
    submit.disabled=true
    box.disabled=true
    panel.textContent='正在使用草稿场景运行两份模型…'
    const {source,scenario}=r.sourceRun
    const data=await api('/api/validate',{source,scenario,baseline})
    if(!panel.isConnected)return
    if(data.ok)panel.innerHTML=`<div class="sem-changed"><b>${esc(title)}</b><b>当前草稿</b></div>`+report(data)
    else panel.textContent=data.error
    panel.parentElement.scrollTop=0
    box.disabled=submit.disabled=false
  }
  box.disabled=submit.disabled=true
  const active=await api('/api/active')
  if(!panel.isConnected)return
  if(!active.ok){
    box.disabled=submit.disabled=false
    panel.textContent=active.error
    return
  }
  box.value=active.source
  return compare(active.source,'生产基线 R'+active.revision)
}
