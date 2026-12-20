import {$,esc} from './ui.js'
import {api,workspace,projectId} from './projects.js'
import {trialSource} from './trial-fields.js'
import './standard-work.css'

const option=(key,text,selected=false)=>`<option value="${esc(key)}" ${selected?'selected':''}>${esc(text)}</option>`
const states={dispatched:'已派工',accepted:'已接单',running:'加工中',retired:'本次派工结束'}
const roles={operator:'仅派工人员','operator+edge':'派工人员或本次设备'}
const kinds={positive:'正整数',barcode:'扫码',text:'文本'}
const timing={scan:'扫码',manual:'手工实耗',finish:'完工',begin:'开工',dispatch:'派工'}
const input=(key,title,value)=>`<label>${esc(title)}<input data-local="${key}" required maxlength="100" value="${esc(value)}"></label>`
const list=(xs,fn)=>xs.map(fn).join('')
const materials=(feeds,model)=>feeds.map(f=>`${f.part} × ${f.qty} ${f.unit||model?.parts.find(p=>p.id===f.part)?.unit||''} · ${timing[f.timing]}${f.station&&f.station!=='-'?' / '+f.station:''}`).join('，')
const facts={qty:'本次件数',machine:'派工设备',worker:'派工人员',step:'工序',sku:'产品',state:'状态',recipe:'工艺',sampling:'抽样方式',failed:'不合格件数',measured:'实测数',verified:'程序满足',identified:'已有身份',pendingSlots:'待核验位数',pendingScans:'待核对来源数',pendingManual:'待实耗来源数',frozen:'已冻结'}
const describeRule=r=>[...r.tests.map(t=>`${facts[t.fact]||t.fact} ${t.compare} ${t.value}`),...r.dependencies.map(d=>d.rule||d)].join(r.mode==='all'?' 且 ':' 或 ')
const sourceOf=(route,step)=>route.id+' / '+step.id

// Only the overlay is editable. Neither the transaction nor its field order
// is reconstructed from the DOM. A preview returns canonical source from Chez.
export async function standardWork(run,modal,fail,apply){
  let verified=null,epoch=0,changed=false
  const form=modal('标准制造业务库 · 作业设计',`<div id="std-work">正在读取标准与工序…</div>`,'保存已试制草稿',()=>{
    if(verified)apply(verified.source,verified.scenario)
  },true)
  const root=$('std-work'),save=form.querySelector('[type=submit]')
  save.disabled=true
  form.hasEdits=()=>changed
  const [library,projects]=await Promise.all([api('/api/standards'),api('/api/projects')])
  if(!root.isConnected)return
  if(!library.ok)return fail(library.error)
  if(library.generation!==workspace().generation)return fail('草稿已变化，请刷新后再设计。')
  const catalog=[...library.packages,...library.protocols.filter(p=>['run','first'].includes(p.kind)).map(p=>({...p,protocol:true,applications:[]}))],model=run.model
  const steps=model.recipes.flatMap(route=>route.steps.map(step=>({route,step,
    ir:run.status.ir.find(i=>i.recipe===route.id&&i.op===step.id)})))
  const first=Math.max(0,steps.findIndex(s=>s.step.stationStandards.length))
  let selected,pkg,site,app,panels,initialPanels,edge,action,other=null,compareSeq=0,localRules=[],edited=false,upgrade=null
  root.innerHTML=`<section class="sw-head"><div><b>${esc(library.site||library.name)}</b><small>草稿 #${library.generation} · 不写入生产</small></div>
    <label>产品 / 工艺 / 工序<select id="std-step">${list(steps,({route,step},i)=>option(i,route.part+' / '+sourceOf(route,step)+(step.stationStandards.length||step.firstStandards.length||step.kitStandards.length?' · 已绑定':''),i===first))}</select></label>
    <label>标准包<select id="std-package">${list(catalog,(p,i)=>option(i,p.name+' · '+p.id))}</select></label></section>
    <div class="sw-context" id="std-context"></div><div id="std-rollout" hidden></div>
    <div class="sw-columns"><section id="std-core"></section><section id="std-panel"></section><section id="std-preview"></section></div>
    <details id="std-network"><summary>跨厂核对 · 对比草稿或当前发布版</summary><div class="sw-head"><label>对照工厂<select id="std-peer">${option('','请选择工厂')}${list((projects.projects||[]).filter(p=>p.family==='factory'),p=>option(p.id,p.name+(p.id===projectId?'（本站）':'')))}</select></label>
      <label>对照版本<select id="std-version">${option('','项目草稿')}${option('/active','当前发布版')}</select></label></div><div id="std-comparison"></div></details>
    <details id="std-script"><summary>试制输入 · 只用于仿真</summary><div id="std-insert"></div><textarea id="std-scenario" aria-label="试制场景" rows="6" spellcheck="false"></textarea></details>
    <div class="sw-trial"><button type="button" id="std-check" class="btn">校验并试制</button><span id="std-result" role="status">运行本场景，检查所选工序是否真正执行。</span></div>`
  form.querySelector('.modal-actions').prepend($('std-check'))
  $('std-scenario').value=run.scenario
  function invalidate(){
    epoch++;verified=null;save.disabled=true;changed=true
    $('problem').textContent='';$('std-result').textContent='配置已变化，请重新试制。'
    $('std-check').disabled=false
  }
  function compare(){
    if(!other){$('std-comparison').textContent='';return}
    if(pkg.protocol){
      const matches=other.protocolBindings.filter(b=>b.id===pkg.id)
      $('std-comparison').innerHTML=list(matches,b=>`<div class="sw-diff"><b>${esc(b.part+' / '+b.recipe+' / '+b.step)}</b>
        <small>${esc(b.point?b.point+' · '+(b.exchange==='forbidden'?'禁止换批':'允许同料换批'):`检验 ${b.inspector} · 整改 ${b.planner}`)}</small>
        ${list(b.checks,c=>`<small>${esc(`${c.id} ${c.lower}–${c.upper} ${c.unit}`)}</small>`)}</div>`)||'该版本尚未采用这一标准。'
      return
    }
    const bindings=other.bindings.filter(b=>b.id===pkg.id||b.id===pkg.supersedes||catalog.some(p=>p.id===b.id&&p.supersedes===pkg.id))
    const version=other.revision?'发布 R'+other.revision:'草稿 #'+other.generation
    $('std-comparison').innerHTML=`<p>${esc(other.site||other.name)} · ${version}</p>`+
      (list(bindings,b=>`<div class="sw-diff"><b>${!b.approved?'标准定义不一致':b.id===pkg.id&&b.digest===pkg.digest?'与目录同版':esc('采用 '+b.id)}</b> ${esc(b.part+' / '+b.recipe+' / '+b.step)}
        <small>${esc(b.resources.join('、')+' · '+b.eligible.join('、')+' · '+(roles[b.access]||'抽检 '+b.sample+' 件'))}</small><small>${esc(materials(b.materials))}</small>
        ${list(b.checks,s=>`<small>${esc(`${s.id} v${s.revision} · ${s.lower}–${s.upper} ${s.unit} / ${s.gauge}`)}</small>`)}
        ${list(b.panels,p=>`<small>${esc([p.id+' → '+p.label,p.instruction,...p.captions.map(c=>c.id+'：'+c.label),...p.guards.map(g=>'守卫：'+g),...p.conditions.map(r=>r.id+'（'+describeRule(r)+'）')].join(' · '))}</small>`)}</div>`)||'<p>该版本尚未绑定这个标准包。</p>')
  }
  $('std-peer').onchange=$('std-version').onchange=async()=>{
    const key=$('std-peer').value,seq=++compareSeq
    other=null;compare()
    if(!key)return
    const value=await api('/api/standards'+$('std-version').value,null,key)
    if(seq!==compareSeq||!root.isConnected)return
    if(!value.ok){$('std-comparison').textContent=value.error;return}
    other=value;compare()
  }
  function selectStep(){
    selected=steps[+$('std-step').value]
    const pin=selected.step.stationStandards[0]||selected.step.firstStandards[0]||selected.step.kitStandards[0]
    const name=selected.step.applicationBindings[0]?.application||selected.step.qualityBindings[0]?.rule
    const index=catalog.findIndex(p=>pin?p.id===pin.id:name?p.name===name:(p.kind==='quality')===!!selected.ir.control?.standard)
    $('std-package').value=String(Math.max(0,index))
    selectPackage()
  }
  function rollout(pin,binding){
    const box=$('std-rollout'),next=catalog.find(p=>p.supersedes===pin?.id)
    box.hidden=true;box.innerHTML=''
    if(!binding?.approved||!next)return
    const old=catalog.find(p=>p.id===pin.id)
    if(pkg.id===pin.id){
      box.hidden=false
      box.innerHTML=`<button id="std-upgrade" class="btn" type="button">核对升级 → ${esc(next.id)}</button>`
      $('std-upgrade').onclick=()=>{$('std-package').value=String(catalog.indexOf(next));switchDesign(selectPackage)}
    }
    if(!upgrade)return
    const affected=library.bindings.filter(b=>b.id===pin.id)
    const added=id=>next.actions.find(a=>a.id===id)?.inputs.slice(old.actions.find(a=>a.id===id)?.inputs.length)||[]
    const rows=Array.isArray(run.trial_inputs)&&run.trial_inputs.every(r=>/^[-a-z0-9]+$/.test(r.verb))?
      run.trial_inputs.filter(r=>r.verb==='for-run'&&r.args[2]==='invoke-operation'&&affected.some(b=>b.step===r.args[1])&&added(r.args[3]).length):[]
    box.hidden=false
    box.innerHTML=`<div class="sw-diff"><b>升级本站 ${affected.length} 道工序 · ${esc(pin.id+' → '+next.id)}</b>
      <small>${esc(affected.map(b=>b.recipe+' / '+b.step).join('，'))}。保留权限、守卫、按钮和标题；其他工厂不会跟随切换。发布前须独立复核。</small>
      ${rows.length?`<small>补录试制观测，不能用来源批的数量代替在制件数。</small>`+list(rows,(r,i)=>`<p>${esc(r.args[0]+' · '+r.args[1]+' · '+r.args[3]+' · '+r.time+' ms')}</p><div class="sw-head">`+
        list(added(r.args[3]),p=>`<label>${esc(p.label)}<input data-rollout="${i}" maxlength="100" ${p.type==='positive'?'type="number" min="1" step="1"':''}></label>`)+`</div>`)+
        '<button class="btn" type="button" id="std-migrate">用原场景和补录值生成升级场景</button>':'<small>请在试制输入区编写目标版本的场景。</small>'}</div>`
    box.oninput=()=>{edited=true;invalidate();$('std-result').textContent='请将补录值写入试制场景后重新校验。';$('std-check').disabled=true}
    if(rows.length)$('std-migrate').onclick=()=>{
      const args=rows.map((_,i)=>[...box.querySelectorAll(`[data-rollout="${i}"]`)].map(x=>x.type==='number'?x.valueAsNumber:x.value.trim()))
      if(args.flat().some(v=>!v||typeof v==='number'&&(!Number.isSafeInteger(v)||v<1)))return fail('请逐次填写条码、实点件数和独立凭据。')
      const script=$('std-scenario')
      if(script.value!==run.scenario&&!confirm('这将用原场景及补录值替换当前试制输入，是否继续？'))return
      script.value=trialSource(run.trial_inputs.map(r=>rows.includes(r)?{...r,args:[...r.args,...args[rows.indexOf(r)]]}:r))
      invalidate();$('std-script').open=true
    }
  }
  function protocolPanel(){
    const {step,ir,route}=selected,kit=pkg.kind==='run',bound=step.kitStandards[0]||step.firstStandards[0]
    upgrade=null;panels=[];site={};$('std-rollout').hidden=true;$('std-insert').innerHTML=''
    const pin=library.protocolBindings.find(p=>p.id===pkg.id&&p.recipe===route.id&&p.step===step.id)
    $('std-context').textContent=[pin?'本工序已绑定':'待绑定',route.part,step.id,step.kind!==pkg.kind?'工序类型不匹配':kit?materials(ir.feeds,model):'固定检验员 · 逐件实测',step.stationStandards[0]?.id].filter(Boolean).join('　·　')
    $('std-core').innerHTML=`<h3>01　${esc(pkg.name)}</h3><small>${esc(pkg.id)}</small><p>${esc(pkg.contract)}</p><small>跨派工标准 · 不替换已有工位应用</small>`
    const points=model.places.filter(p=>['line','station'].includes(p.kind))
    $('std-panel').innerHTML='<h3>02　本站适配</h3>'+(kit?`<label>配送交接点<select id="std-point" required>${list(points,p=>option(p.id,p.id,p.id===bound?.point))}</select></label>
      <label>换批权限<select id="std-exchange">${option('forbidden','禁止换批')}${option('same-sku','允许同物料换批',bound?.exchange==='same-sku')}</select></label><small>交接点必须覆盖候选设备。退回或换出只处理尚未消耗的数量。</small>`:
      `<p>检验 ${esc(ir.control?.inspector||'—')} · 整改 ${esc(ir.control?.planner||'—')}</p>`+list(ir.control?.standards||[],s=>`<b>${esc(`${s.id} ${s.lower}–${s.upper} ${s.unit} / ${s.gauge}`)}</b>`))
    $('std-panel').onchange=()=>{edited=true;invalidate()}
    $('std-preview').innerHTML='<h3>03　岗位与验收</h3>'+(kit?'<p>仓管员 · 备料凭据 → 来源条码、实点数量、交接点和送达凭据</p><p>操作员 · 按派工核对来源并实耗。试制需留下可追至送达凭据的实耗。</p>':'<p>检验员 · 实测读数、判断与凭据</p><p>调度员 · 拒收令牌、整改记录与凭据</p><p>试制需完成首件放行。整改不会自动放行。</p>')
    compare()
  }
  function selectPackage(){
    const {step,ir,route}=selected,pin=step.stationStandards[0]
    pkg=catalog[+$('std-package').value];app=pkg.applications[0];localRules=[];edited=false
    $('std-panel').onchange=null
    if(pkg.protocol)return protocolPanel()
    const current=pin?.id===pkg.id&&pin.digest===pkg.digest
    upgrade=pin&&pin.id===pkg.supersedes?pin:null
    site=current||upgrade?structuredClone(pin):{id:pkg.id,digest:pkg.digest,access:'inherit',panels:[]}
    const binding=library.bindings.find(b=>b.recipe===route.id&&b.step===step.id)
    rollout(pin,binding)
    const resources=ir.requires.map(pool=>pool+'：'+(model.assets.filter(a=>a.pool===pool&&(!binding||binding.eligible.includes(a.id))).map(a=>a.id).join('、')||'按资格分配'))
    const feeds=ir.feeds.length?ir.feeds:route.steps[0]===step&&!route.steps.some(s=>s.feeds.length||s.doses.length)?
      model.parts.find(p=>p.id===route.part).bom.map(b=>({...b,timing:ir.consumeAt})):[]
    const spec=ir.control?.standards?.map(s=>`${s.id} v${s.revision} · ${s.lower}–${s.upper} ${s.unit} / ${s.gauge}`)||[]
    $('std-context').innerHTML=`<b>${upgrade?'升级预览':current&&binding?.approved?'本工序已绑定':pin?'请核对目录版本或工序绑定':'待绑定'}</b> ${esc(resources.join('　'))}
      <small>${esc([materials(feeds,model),ir.program&&`程序 ${ir.program.code} v${ir.program.revision}`,...spec].filter(Boolean).join('　')||'本工序无投料行')}</small>`
    panels=(app?.transitions||[]).map(t=>{
      const previous=site.panels.find(p=>p.id===t.action)
      return previous||{id:t.action,label:t.label,instruction:t.instruction,guard:'-',captions:[]}
    })
    initialPanels=panels.map(p=>JSON.stringify(p))
    $('std-core').innerHTML=`<h3>01　标准逻辑</h3><small>${esc(pkg.id)}<br><code>${esc(pkg.digest)}</code></small>`+
      (app?list(app.transitions,(t,i)=>`<button type="button" data-sw-edge="${i}"><b>${esc(t.action)}</b><small>${states[t.from]} → ${states[t.to]}</small></button>`):
        `<p>${esc(pkg.name)} · 强制</p><b>抽检 → 全检</b>`)+
      `<details><summary>判定条件 · ${pkg.rules.length}</summary>${list(pkg.rules,r=>`<p>${esc(r.id)}<small>${esc(describeRule(r))}</small></p>`)}</details>`
    for(const button of $('std-core').querySelectorAll('button'))button.onclick=()=>edit(+button.dataset.swEdge)
    compare();edit(Math.max(0,panels.findIndex(p=>p.id===site.panels[0]?.id)))
  }
  function edit(i){
    const panel=$('std-panel')
    $('std-insert').innerHTML=''
    if(!app){
      panel.innerHTML=`<h3>02　检验绑定</h3><p>按工序的抽检计划与量具执行。命中策略后保留有效读数，缺测时禁止处置。</p><b>${selected.ir.control?.sampling==='sample'?'抽检 '+selected.ir.control.count+' 件':'请先在工艺中配置抽检'}</b>`
      $('std-preview').innerHTML='<h3>03　检验员任务</h3><p>登记件序号、特性、读数和凭据。</p><p>发现不合格 → 列出剩余件号与特性 → 测齐后按件处置。</p>';return
    }
    for(const b of $('std-core').querySelectorAll('button'))b.setAttribute('aria-pressed',String(+b.dataset.swEdge===i))
    edge=panels[i];action=pkg.actions.find(a=>a.id===edge.id)
    if(upgrade){
      const prev=catalog.find(p=>p.id===upgrade.id).actions.find(a=>a.id===edge.id)
      panel.innerHTML=`<h3>02　保留本站设置</h3><b>${esc(edge.label)}</b><small>${esc(edge.instruction)}</small>
        <small>守卫 · ${esc(edge.guard)}</small><small>动作 v${prev.revision} → v${action.revision}</small>
        <small>原事务 · ${esc(prev.transactions[0].effects.map(e=>e.command).join(' → '))}</small>
        <small>新增 · ${esc(action.inputs.slice(prev.inputs.length).map(p=>p.label).join('、'))}</small>`
      preview();return
    }
    const guards=[...model.rules,...localRules].filter(r=>!r.tests.some(t=>['sampling','measured','failed'].includes(t.fact)))
    panel.innerHTML=`<h3>02　本站适配</h3>
      <label>执行权限<select id="std-access">${option('inherit',roles[app.role],site.access==='inherit')}${option('operator','限定派工人员',site.access==='operator')}</select></label>
      <label>附加守卫<select id="std-guard">${option('-','仅执行标准前提')}${list(guards,g=>option(g.id,g.id,g.id===edge.guard))}</select></label>
      <details id="std-rule"><summary>新建本站条件</summary>
        <label>条件名<input id="std-rule-name" maxlength="100"></label>
        <label>制造事实<select id="std-fact">${list(['qty','machine','worker'],k=>option(k,facts[k]))}</select></label>
        <select id="std-op" aria-label="比较符"></select><input id="std-value" aria-label="比较值" maxlength="100">
        <button id="std-set-rule" type="button" class="btn">使用此条件</button></details>
      ${input('label','操作按钮',edge.label)}${input('instruction','作业指导',edge.instruction)}
      ${list(action.inputs,(p,n)=>input(n,'字段 · '+p.id,edge.captions.find(c=>c.id===p.id)?.label||p.label))}
      <small>仅改本站显示。输入类型、顺序与事务步骤由标准锁定。</small>`
    const adjust=()=>{edited=true;preview();invalidate()}
    $('std-access').onchange=e=>{site.access=e.target.value;adjust()}
    $('std-guard').onchange=e=>{edge.guard=e.target.value;adjust()}
    $('std-fact').onchange=()=>{
      const numeric=$('std-fact').value==='qty'
      $('std-op').innerHTML=list(numeric?['<=','=','>=','!=','<','>']:['=','!='],op=>option(op,op))
      $('std-value').type=numeric?'number':'text';$('std-value').value=''
      $('std-value').placeholder=numeric?'件数':'派工资源编号'
    }
    $('std-fact').onchange()
    $('std-set-rule').onclick=()=>{
      const id=$('std-rule-name').value.trim(),value=$('std-value').value.trim(),fact=$('std-fact').value
      if(!id||id==='-'||!value||[...model.rules,...localRules,...pkg.rules].some(r=>r.id===id))return fail('请输入未使用的条件名和比较值。')
      if(fact==='qty'&&!/^[1-9][0-9]*$/.test(value))return fail('件数必须是正整数。')
      localRules.push({id,mode:'all',tests:[{fact,compare:$('std-op').value,value}],dependencies:[]})
      edge.guard=id;edited=true;invalidate();edit(i)
    }
    panel.oninput=e=>{
      const k=e.target.dataset.local,v=e.target.value
      if(k===undefined)return
      if(k==='label'||k==='instruction')edge[k]=v
      else{
        const p=action.inputs[+k]
        edge.captions=edge.captions.filter(c=>c.id!==p.id)
        if(v!==p.label)edge.captions.push({id:p.id,label:v})
      }
      adjust()
    }
    preview()
    $('std-insert').innerHTML=`<small>在右侧工位预览填写试制值，可追加一条动作。现场不会使用这些值。</small><div class="sw-head">
      <label>工单<input id="std-job" maxlength="100"></label><label>派工人员或设备<input id="std-actor" maxlength="100"></label>
      <label>时刻 ms<input id="std-time" type="number" min="0" step="1"></label></div><button type="button" id="std-add" class="btn">追加当前动作到场景</button>`
    $('std-add').onclick=appendTrial
  }
  function preview(){
    const at=$('std-preview'),inputs=action.inputs.map(p=>({...p,label:edge.captions.find(c=>c.id===p.id)?.label||p.label}))
    const values=at.dataset.action===action.id?[...at.querySelectorAll('input')].map(x=>x.value):[]
    const rules=[...action.requirements,...app.transitions.find(t=>t.action===action.id).guards].map(x=>x.rule)
    const guard=[...model.rules,...localRules].find(r=>r.id===edge.guard)
    if(guard)rules.push(guard.id+'（'+describeRule(guard)+'）')
    at.dataset.action=action.id
    at.innerHTML=`<h3>03　工位预览</h3><small>${esc(site.access==='operator'?roles.operator:roles[app.role])}</small><p>${esc(edge.instruction)}</p>
      ${list(inputs,(p,i)=>`<label>${esc(p.label)}<input placeholder="${kinds[p.type]} · 仅试制" value="${esc(values[i]||'')}" maxlength="100" ${p.type==='positive'?'type="number" min="1" step="1"':''}></label>`)}
      <button type="button" class="btn primary" disabled>${esc(edge.label)}</button><small>须满足：${esc(rules.join('、')||'内核约束')}</small>
      <small>事务：${esc(action.transactions[0].effects.map(e=>e.command).join(' → '))}</small><small>成功事件：${esc(action.outputs[0].name)}</small>`
  }
  function appendTrial(){
    const time=$('std-time').valueAsNumber,job=$('std-job').value,actor=$('std-actor').value
    const args=[...$('std-preview').querySelectorAll('input')].map(x=>x.type==='number'?x.valueAsNumber:x.value)
    if(!Number.isSafeInteger(time)||time<0||!job||!actor||args.some(v=>!v||typeof v==='number'&&!(Number.isSafeInteger(v)&&v>0)))return fail('请填写工单、派工资源、时刻和工位预览中的全部试制值。')
    const source=$('std-scenario'),end=source.value.lastIndexOf(')')
    if(end<0)return fail('请先建立试制场景。')
    const values=[job,selected.step.id,'invoke-operation',edge.id,actor,...args].map(v=>JSON.stringify(v)).join(' ')
    source.value=source.value.slice(0,end)+`\n  (at ${time} "trial-${time}-${source.value.length}" (for-run ${values}))`+source.value.slice(end)
    invalidate()
  }
  $('std-scenario').oninput=invalidate
  function switchDesign(select){
    if(edited&&!confirm('切换会放弃本站尚未保存的工序适配，是否继续？')){
      $('std-step').value=String(steps.indexOf(selected));$('std-package').value=String(catalog.indexOf(pkg));return
    }
    select();invalidate()
  }
  $('std-step').onchange=()=>switchDesign(selectStep)
  $('std-package').onchange=()=>switchDesign(selectPackage)
  $('std-check').onclick=async()=>{
    if(!form.reportValidity())return
    invalidate();const ticket=epoch
    $('std-check').disabled=true;$('std-result').textContent='正在编译并回放当前试制场景…'
    site.panels=panels.filter((p,i)=>p.guard!=='-'||p.captions.length||p.label!==app.transitions[i].label||p.instruction!==app.transitions[i].instruction)
    const preview=pkg.protocol?await api('/api/standards/protocol',{expected:library.generation,recipe:selected.route.id,step:selected.step.id,id:pkg.id,
      point:$('std-point')?.value,exchange:$('std-exchange')?.value,scenario:$('std-scenario').value}):upgrade?await api('/api/standards/upgrade',{expected:library.generation,from:{id:upgrade.id,digest:upgrade.digest},
      to:{id:pkg.id,digest:pkg.digest},scenario:$('std-scenario').value}):await api('/api/standards',{expected:library.generation,site,recipe:selected.route.id,step:selected.step.id,
      localRules:localRules.filter(r=>site.panels.some(p=>p.guard===r.id)),scenario:$('std-scenario').value})
    if(ticket!==epoch||!root.isConnected)return
    $('std-check').disabled=false
    if(!preview.ok){
      $('std-result').textContent='校验未通过：'+preview.error
      $('std-result').scrollIntoView({block:'nearest'});return
    }
    const status=preview.status,jobs=status.operations?.jobs||[]
    if(pkg.protocol){
      const log=jobs.flatMap(j=>(j.kit_movements||[]).filter(m=>m.recipe===selected.route.id&&m.step===selected.step.id))
      const corrections=jobs.flatMap(j=>j.resource_actuals.filter(r=>r.recipe===selected.route.id&&r.step===selected.step.id&&r.correction))
      $('std-result').textContent=['试制完成',...(log.length?[`${log.length} 条配送记录`]:[]),...corrections.map(r=>`#${r.token} 拒收 → 整改 ${r.correction.reference}`),
        ...preview.evidence.map(m=>m.delivery?`${m.lot} × ${m.qty} ${m.unit} · ${m.delivery.reference} 送达 ${m.delivery.time_ms} ms / 实耗 ${m.time_ms} ms`:`#${m.token} 首件放行 · ${m.employee}`)].join('　')
      verified=preview;save.disabled=false;$('std-result').scrollIntoView({block:'nearest'});return
    }
    const records=jobs.flatMap(j=>j.resource_actuals.filter(a=>a.recipe===selected.route.id&&a.step===selected.step.id&&a.station_standard?.digest===pkg.digest).map(a=>({j,a})))
    const receipts=records.flatMap(({j,a})=>app?(a.actions||[]).map(x=>`#${a.token} ${x.actor} · ${x.operation} → ${x.event}`):
      j.decisions.filter(d=>d.token===a.token&&d.rule===pkg.name).map(d=>`#${a.token} ${d.actor} · ${d.expanded_by?'升级全检 '+d.expanded_by:'保持抽检'} · ${d.reference}`))
    const used=records.flatMap(({j,a})=>j.material_actuals.filter(m=>m.token===a.token&&m.action==='consumed').map(m=>
      `${m.lot} × ${m.qty} ${m.unit} · ${m.reference||m.timing}`+(m.confirmation?` · ${m.confirmation.actor} 核对 ${m.confirmation.time_ms} ms / 实耗 ${m.time_ms} ms`:'')))
    const covered=new Set(records.flatMap(({a})=>(a.actions||[]).map(x=>x.operation)))
    const missing=panels.filter((p,i)=>JSON.stringify(p)!==initialPanels[i]&&!covered.has(p.id))
    const issue=!receipts.length?'场景未覆盖该工序的标准动作或质量处置':!status.fulfilled?'工单未履约':
      missing.length?'未覆盖已改动作：'+missing.map(p=>p.id).join('、'):''
    const counts=records.flatMap(({a})=>(a.wip_checks||[]).filter(c=>c.actor).map(c=>`${c.actor} · ${c.code} × ${c.qty} · ${c.reference}`))
    $('std-result').textContent=[issue?'未通过：'+issue:upgrade?`升级试制完成 · ${preview.upgrades.length} 道工序`:'试制完成',...receipts.slice(0,5),...counts.slice(0,5),...used.slice(0,5)].join('　')
    $('std-result').scrollIntoView({block:'nearest'})
    if(!issue){verified=preview;save.disabled=false}
  }
  selectStep()
}
