import {$,esc} from './ui.js'
import {api,workspace} from './projects.js'
import {languageClient} from './language-client.js'

// Presentation hints only. The admissible commands, argument types and
// transitions come from the compiler's capability signatures.
const hints={
  ack:['接单'],'check-wip':['核对在制','在制条码','实点件数','点数凭据'],
  'bind-unit':['登记单件','单件条码','赋号凭据'],'fit-input':['核验安装位','安装位序号','安装位','来源批号','实物号','装配凭据'],
  'scan-material':['核对来源批','来源批号','本批数量','扫码凭据'],divert:['转线外办理','异常原因','分流凭据'],
  'begin-work':['开工'],'consume-input':['登记实耗','来源批号','本次用量','实耗凭据'],
  'check-output':['出站点交','在制条码','实交件数','点交凭据'],'finish-work':['完工']
}
const types={barcode:'条码',positive:'正整数',text:'文本'}
const states={dispatched:'已派工',accepted:'已接单',running:'加工中',retired:'本次派工结束'}
const facts={qty:'在制件数',machine:'设备',worker:'操作员',sku:'产品',pendingScans:'待核对来源数',pendingManual:'待实耗来源数',pendingSlots:'待核验位数',frozen:'已冻结',verified:'程序满足',identified:'已有身份'}
const numeric=['qty','pendingScans','pendingManual','pendingSlots']
const list=(xs,fn)=>xs.map(fn).join('')
const opt=(id,name)=>`<option value="${esc(id)}">${esc(name)}</option>`
const field=(id,title,attrs='required maxlength="100"')=>`<label>${title}<input id="ca-${id}" ${attrs}></label>`
const val=k=>$('ca-'+k).value.trim()
const button=(id,label)=>`<button type="button" class="btn" id="ca-${id}">${label}</button>`

export async function composeAction(run,modal,fail,committed){
  let verified,epoch=0,changed=false,saving=false
  const form=modal('组合制造动作 · 本站应用','<div id="std-work">正在读取受信能力…</div>','保存已试制草稿',async()=>{
    if(!verified||saving)return
    const proposal=verified
    saving=true;form.inert=true
    try{
      const reply=await client.save(proposal,()=>verified===proposal)
      changed=false;committed(reply)
    }catch(e){if(form.isConnected)fail(e.message)}
    finally{saving=false;form.inert=false}
  },true)
  const client=languageClient(run,form)
  const root=$('std-work'),save=form.querySelector('[type=submit]')
  save.disabled=true;form.hasEdits=()=>changed
  const library=await api('/api/standards')
  if(!root.isConnected)return
  if(!library.ok||library.generation!==workspace().generation)return fail(library.error||'草稿已更新，请重新打开。')
  const {model}=run,steps=model.recipes.flatMap(route=>route.steps.map(step=>({route,step,
    app:model.applications.find(a=>a.id===step.applicationBindings[0]?.application),
    ir:run.status.ir.find(e=>e.recipe===route.id&&e.op===step.id)})))
  const available=steps.filter(s=>!s.step.stationStandards.length&&s.step.kind==='run'&&!s.ir.batch&&
    s.ir.control?.strategy?.mode==='confirmed'&&(!s.app||steps.filter(t=>s.app===t.app).length===1))
  if(!available.length){
    root.textContent='没有可组合的工序。请先建立有人确认开工、非组批的加工工序。批准标准与多工序共享应用不能在这里改写。';return
  }
  const rules=model.rules.filter(r=>!r.tests.some(t=>['sampling','failed','measured'].includes(t.fact)))
  root.innerHTML=`<section class="sw-head">
    <label>工艺 / 工序<select id="ca-step">${list(available,({route,step},i)=>opt(i,route.id+' / '+step.id))}</select></label>
    ${field('app','作业应用')}<label>执行权限<select id="ca-role">${opt('operator','仅派工人员')}${opt('operator+edge','派工人员或本次设备')}</select></label>
    </section><div id="ca-context" class="sw-context"></div>
    <section id="ca-map"><div class="ca-bar"><b>应用状态与分支</b>${button('next','＋ 新增动作分支')}${button('remove','移除当前分支')}</div>
    <div id="ca-routes"></div><small>同状态下，守卫满足的动作均可选择，不按排列顺序自动执行。每条新增分支都要通过本次试制。</small></section>
    <div class="sw-columns"><section><h3>01　原子事务</h3>
    ${field('id','动作名称')}${field('event','成功事件')}
    <label>追加内核能力<select id="ca-command"></select></label>${button('add','追加一步')}
    <div id="ca-chain"></div><small>只列出与上一步状态衔接的能力。任一步失败，整笔不提交。</small></section>
    <section><h3>02　执行条件与输入</h3><label>动作前提<select id="ca-require">${opt('','仅内核约束')}${list(rules,r=>opt(r.id,r.id))}</select></label>
    <label>转换守卫<select id="ca-guard">${opt('','不附加守卫')}${opt('new','＋ 新建条件')}${list(rules,(r,i)=>opt(i,r.id))}</select></label>
    <div id="ca-tests" hidden>${field('rule','守卫名称','maxlength="100"')}<select id="ca-mode" aria-label="条件组合">${opt('all','满足全部条件')}${opt('any','满足任一条件')}</select>
    <div id="ca-rows"></div>${button('more','增加条件')}</div>
    <div id="ca-fields"></div></section>
    <section id="std-preview"><h3>03　工位与试制</h3>${field('label','按钮文字')}${field('instruction','作业指导')}
    <div id="ca-preview"></div><small>仅用于试制，不预填现场观测。可为每个分支分别生成一次试制操作，不会写入生产。</small></section></div>
    <details open id="std-script"><summary>基础试制场景 · 工单、物料和其他动作</summary><div id="std-insert"><div class="sw-head">
    ${field('job','试制工单','maxlength="100"')}${field('actor','派工资源','maxlength="100"')}${field('time','时刻 ms','type="number" min="0" step="1"')}
    </div><label class="ca-inline"><input id="ca-insert" type="checkbox" checked>试制时追加当前分支（若已在场景中手写，请取消）</label></div>
    <textarea id="std-scenario" rows="4" aria-label="基础场景" spellcheck="false"></textarea></details>
    <div class="sw-trial">${button('try','校验并试制')}<span id="std-result" role="status">创建本站动作，不改变标准目录。已绑定的本站应用仅追加转换。</span></div>`
  form.querySelector('.modal-actions').prepend($('ca-try'))
  $('std-scenario').value=run.scenario
  const chain=[],branches=[null]
  let active=0,stepIndex=0
  const current=()=>available[+val('step')]
  const inputs=()=>chain.flatMap(e=>e.inputs)
  const routeText=e=>states[e.from]+' → '+states[e.to]
  function invalidate(){
    epoch++;changed=true;verified=null;save.disabled=true;$('ca-try').disabled=false
    $('problem').textContent='';$('std-result').textContent='配置已变化，请重新试制。'
  }
  function select(){
    const {app,route,step,ir}=current()
    $('ca-app').value=app?.id||step.id+'作业台';$('ca-app').readOnly=!!app
    $('ca-role').value=app?.role||'operator';$('ca-role').disabled=!!app
    $('ca-context').textContent=[route.part,step.id,...ir.requires,...ir.feeds.map(l=>l.part+' × '+l.qty+' · '+l.timing),
      app?'已有动作：'+app.transitions.map(t=>t.action).join('、'):'新建本站应用'].join('　·　')
  }
  const fields=['id','event','label','instruction','require','guard','rule','mode','job','actor','time']
  function capture(){
    return {...Object.fromEntries(fields.map(f=>[f,val(f)])),insert:$('ca-insert').checked,chain:structuredClone(chain),
      tests:[...$('ca-rows').children].map(row=>{
        const [a,b]=row.querySelectorAll('select');return {fact:a.value,compare:b.value,value:row.querySelector('input').value.trim()}
      })}
  }
  function showMap(){
    branches[active]=capture()
    const existing=current().app?.transitions||[]
    const condition=b=>b.guard==='new'?b.tests.map(t=>`${facts[t.fact]} ${t.compare} ${t.value||'?'}`).join(b.mode==='all'?' 且 ':' 或 '):b.guard?rules[+b.guard].id:''
    $('ca-routes').innerHTML=list(existing,t=>`<div class="sw-diff"><b>${esc(t.action)} · 已有</b><small>${routeText(t)} · ${esc(t.guards.map(g=>g.rule).join('、')||'原有条件')}</small></div>`)+
      list(branches,(b,i)=>`<button type="button" data-sw-edge="${i}" aria-pressed="${active===i}"><b>${i+1}　${esc(b.id||'待命名动作')}</b>
        <small>${b.chain.length?routeText({from:b.chain[0].from,to:b.chain.at(-1).to}):'待追加事务'}</small>
        <small>${esc([b.require,condition(b)].filter(Boolean).join(' 且 ')||'仅内核约束')}</small></button>`)
    $('ca-remove').disabled=branches.length===1;$('ca-next').disabled=branches.length>=16
  }
  function restore(i){
    active=i
    const b=branches[i]
    for(const f of fields)$('ca-'+f).value=b[f]
    $('ca-insert').checked=b.insert;$('ca-tests').hidden=b.guard!=='new';$('ca-rows').replaceChildren()
    for(const t of b.tests)addTest(t)
    chain.splice(0,chain.length,...structuredClone(b.chain));draw();showMap()
  }
  $('ca-routes').onclick=e=>{
    const edge=e.target.closest('[data-sw-edge]')
    if(edge){branches[active]=capture();restore(+edge.dataset.swEdge)}
  }
  $('ca-next').onclick=()=>{
    const b=branches[active]=capture()
    branches.push({...b,id:'',label:'',instruction:'',event:'',require:'',guard:'',rule:'',mode:'all',tests:[],chain:[],time:''})
    invalidate();restore(branches.length-1);$('ca-id').focus()
  }
  $('ca-remove').onclick=()=>{
    branches.splice(active,1);invalidate();restore(Math.min(active,branches.length-1))
  }
  function preview(){
    $('ca-preview').innerHTML=`<p>${esc(val('instruction')||'工位指导')}</p>`+list(inputs(),(p,i)=>`<label>${esc(p.label)}
      <input aria-label="试制值 ${i+1}" data-sample="${i}" value="${esc(p.sample)}" ${p.type==='positive'?'type="number" min="1" step="1"':'maxlength="100"'} placeholder="${types[p.type]}"></label>`)+
      `<button type="button" disabled class="btn primary">${esc(val('label')||val('id')||'操作按钮')}</button>`+
      (chain.length?`<small>${states[chain[0].from]} → ${states[chain.at(-1).to]} · ${esc(val('event'))}</small>`:'')
  }
  function draw(){
    const last=chain.at(-1)
    const choices=library.capabilities.filter(c=>!last||last.to===c.from)
    $('ca-command').innerHTML=list(choices,c=>opt(c.command,hints[c.command][0]+' · '+routeText(c)))
    $('ca-add').disabled=!choices.length||chain.length>=16
    $('ca-chain').innerHTML=list(chain,(e,i)=>`<div class="sw-diff"><b>${i+1}　${hints[e.command][0]}</b>
      <small>${routeText(e)} · ${e.command}</small>${i===chain.length-1?button('pop','撤销此步'):''}</div>`)
    if(last)$('ca-pop').onclick=()=>{chain.pop();invalidate();draw();showMap()}
    let n=0
    $('ca-fields').innerHTML=list(chain,e=>!e.inputs.length?'':`<b>${hints[e.command][0]} · 现场输入</b>`+list(e.inputs,(p,i)=>`<label>${hints[e.command][i+1]} · ${types[p.type]}
      <input required maxlength="100" data-caption="${n++}" value="${esc(p.label)}"></label>`))
    preview()
  }
  $('ca-add').onclick=()=>{
    const c=library.capabilities.find(c=>c.command===val('command'))
    if(inputs().length+c.types.length>24)return fail('一次动作最多 24 个工位输入。')
    chain.push({...c,inputs:c.types.map((type,i)=>({id:`p${chain.length+1}_${i+1}`,type,label:hints[c.command][i+1],sample:''}))})
    invalidate();draw();showMap()
  }
  function addTest(test){
    const row=document.createElement('div')
    row.className='ca-condition';row.innerHTML=`<select aria-label="制造事实">${list(Object.entries(facts),([k,v])=>opt(k,v))}</select>
      <select aria-label="比较符"></select><input aria-label="比较值" maxlength="100"><button type="button" class="btn" aria-label="移除条件">×</button>`
    const [fact,op]=row.querySelectorAll('select'),input=row.querySelector('input')
    fact.onchange=()=>{
      op.innerHTML=list(numeric.includes(fact.value)?['<=','=','>=','!=','<','>']:['=','!='],x=>opt(x,x))
      input.placeholder=['frozen','identified','verified'].includes(fact.value)?'true / false':'比较值';input.value=''
    }
    if(test)fact.value=test.fact
    fact.onchange()
    if(test){op.value=test.compare;input.value=test.value}
    row.querySelector('button').onclick=()=>{row.remove();invalidate();showMap()};$('ca-rows').append(row)
  }
  $('ca-more').onclick=()=>{addTest();invalidate();showMap()}
  root.onchange=showMap
  $('ca-guard').onchange=()=>{
    $('ca-tests').hidden=val('guard')!=='new'
    if(!$('ca-rows').children.length)addTest()
  }
  root.oninput=({target:t})=>{
    if(t.id==='ca-step'){
      if(changed&&!confirm('切换工序将清空所有未保存的动作分支，是否继续？')){t.value=String(stepIndex);return}
      stepIndex=+t.value;select()
      branches.splice(0,branches.length,{...capture(),id:'',label:'',instruction:'',event:'',require:'',guard:'',rule:'',mode:'all',tests:[],chain:[],time:'',job:'',actor:'',insert:true})
      restore(0)
    }
    invalidate()
    if(t.dataset.sample!==undefined)inputs()[+t.dataset.sample].sample=t.value
    if(t.dataset.caption!==undefined)inputs()[+t.dataset.caption].label=t.value
    if(t.dataset.caption!==undefined||['ca-label','ca-instruction','ca-id','ca-event'].includes(t.id))preview()
    showMap()
  }
  $('ca-try').onclick=async()=>{
    if(!form.reportValidity())return
    branches[active]=capture()
    const {route,step}=current(),changes=[]
    let scenario=$('std-scenario').value
    for(const [i,b] of branches.entries()){
      const error=message=>{restore(i);return fail(`分支 ${i+1}：${message}`)}
      if(!b.chain.length)return error('请先追加事务步骤。')
      const args=b.chain.flatMap(e=>e.inputs)
      const guard=b.guard==='new'?{id:b.rule,mode:b.mode,dependencies:[],tests:b.tests}:false
      changes.push({id:b.id,event:b.event,label:b.label,instruction:b.instruction,guard,
        requirements:b.require?[b.require]:[],guards:b.guard?[guard?guard.id:rules[+b.guard].id]:[],
        steps:b.chain.map(e=>({command:e.command,captions:e.inputs.map(p=>p.label)}))})
      if(!b.insert)continue
      const time=Number(b.time),values=args.map(p=>p.type==='positive'?Number(p.sample):p.sample.trim())
      if(!b.job||!b.actor||!b.time||!Number.isSafeInteger(time)||time<0||values.some(x=>!x||typeof x==='number'&&(!Number.isSafeInteger(x)||x<1)))return error('请填写试制工单、资源、时刻和所有现场输入。')
      const end=scenario.lastIndexOf(')'),params=[b.job,step.id,'invoke-operation',b.id,b.actor,...values]
      if(end<0)return error('请先建立试制场景。')
      scenario=scenario.slice(0,end)+`\n  (at ${time} "action-${time}-${scenario.length}" (for-run ${params.map(v=>JSON.stringify(v)).join(' ')}))`+scenario.slice(end)
    }
    invalidate();const ticket=epoch
    $('ca-try').disabled=true;$('std-result').textContent='编译动作并核对执行实绩…'
    const data={object:[['recipe',route.id],['op',step.id]],application:val('app'),role:val('role'),branches:changes,scenario}
    const r=await client.call('behavior-preview',data)
    if(!client.current()||ticket!==epoch)return
    $('ca-try').disabled=false
    if(!r.ok||!r.valid)$('std-result').textContent='校验未通过：'+(r.error||r.diagnostics.map(x=>x.message).join('；'))
    else{
      const receipts=r.status.operations.jobs.flatMap(j=>j.resource_actuals.flatMap(a=>(a.actions||[]).filter(x=>branches.some(b=>b.id===x.operation))
        .map(x=>`#${a.token} ${x.actor} · ${x.operation} → ${x.event} · ${routeText(x)}`)))
      $('std-result').textContent='试制完成　'+receipts.join('　');verified={action:'behavior-preview',data,preview:r};save.disabled=false
    }
    $('std-result').scrollIntoView({block:'nearest'})
  }
  select();draw();showMap()
}
