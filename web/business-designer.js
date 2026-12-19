import {$,esc} from './ui.js'
import {api,workspace,projectId} from './projects.js'
import {trialSource} from './trial-fields.js'
import {fieldTypes,blockTypes,linkTitle,fields,businessPage,bindPage,objectInputs,lineInputs,lineButtons,bindLines,payload,entryInputs,entryPayload} from './app-page.js'
import {scenarioTimeline} from './app-scenario.js'

const phases={initial:'初始',work:'办理中',closed:'办结',approved:'独立批准'}
const modes={assigned:'按资格办理',handoff:'与上一步不同人',independent:'独立审批'}
const roles={operator:'操作员',inspector:'检验员',warehouse:'仓管',leader:'班组长',planner:'计划与复核',maintenance:'维修'}
const facts={value:'表头值',sum:'明细合计',lines:'明细行数',jobQty:'工单数量',entry:'岗位填写',result:'规则结果'}
const tabs=['业务对象','状态与转换','岗位任务','业务页面','端到端试制','关联与计算']
const numeric=f=>['integer','positive'].includes(f.type)
const origins=a=>a?.edges.filter(e=>a.states.some(s=>s.id===e.from&&s.kind==='initial'))||[]
const ends=a=>a?.edges.filter(e=>a.states.some(s=>s.id===e.to&&['closed','approved'].includes(s.kind)))||[]
const operand=()=>({fact:'literal',field:'0',relation:'-'})
const pageModel=id=>({id,title:id,layout:'columns',blocks:Object.entries(blockTypes).map(([kind,label])=>({kind,label}))})
const ids=xs=>xs.map(x=>x.id)
const join=(xs,fn)=>xs.map(fn).join('')
const option=(k,v,current)=>`<option value="${esc(k)}" ${String(k)===String(current)?'selected':''}>${esc(v)}</option>`
const choices=(xs,k)=>join(Array.isArray(xs)?xs.map(x=>[x,x]):Object.entries(xs),([id,text])=>option(id,text,k))
const btn=(act,text,attr='')=>`<button class="btn" type="button" data-ba="${act}" ${attr}>${esc(text)}</button>`
const plain=(id,label,value='',type='text')=>`<label>${label}<input id="ba-${id}" type="${type}" value="${esc(value)}"></label>`
const select=(id,label,xs,k)=>`<label>${label}<select id="ba-${id}">${choices(xs,k)}</select></label>`
const key=(xs,stem)=>{let i=1;while(ids(xs).includes(stem+i))i++;return stem+i}
const sameLink=(a,b)=>Object.keys(a).every(k=>a[k]===b[k])
// JSON object property order is not part of a model revision. Array order is.
const signature=a=>JSON.stringify(a,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0)):x)
const newTask=(org,i=0)=>({id:'岗位'+(i+1),entries:[],role:i?'inspector':'operator',skill:org.certificates[i]?.skill||org.certificates[0]?.skill||'',actor:'-',mode:i?'handoff':'assigned'})
const edge=(a,from,to,task)=>({id:key(a.edges,'动作'),label:'提交',from,to,task,kind:'normal',mode:'all',tests:[],links:[]})
function blank(org,apps){
  const a={id:key(apps,'APP'),title:'新业务应用',revision:1,relations:[],calculations:[],objects:[{id:'单据',label:'工单记录',fields:[{id:'内容',label:'记录内容',type:'text',scope:'header'}]}],
    pages:[pageModel('单据页')],tasks:[newTask(org)],states:[{id:'新建',kind:'initial',page:'单据页'},{id:'已办结',kind:'closed',page:'单据页'}],edges:[]}
  a.edges.push(edge(a,'新建','已办结','岗位1'));return a
}

export async function businessDesigner(run,modal,fail,apply,open){
  let verified,epoch=0,dirty=false,base,app,tab=0,active=0,selectedPage=0,script,steps,trialEdge=0,sample=0
  const form=modal('制造业务应用设计器','<div id="ba-work">读取工厂能力…</div>','保存已试制草稿',()=>{
    if(verified)apply(verified.source,verified.scenario)
  },true)
  const save=form.querySelector('[type=submit]'),root=$('ba-work')
  save.disabled=true;form.hasEdits=()=>dirty
  // Blank fields for a potential next sample are not part of a verified scenario.
  form.noValidate=true
  const {businessApps:apps,operations,executions}=run.model,org=operations[0]
  if(!org||!executions.length){root.textContent='请先配置制造运营与受控执行，或导入 examples/business/dossier.scm 和 dossier-trial.scm。';return}
  const [catalog,projects]=await Promise.all([api('/api/standards'),api('/api/projects')])
  const peers=(projects.projects||[]).filter(p=>p.family==='factory'&&p.id!==projectId)
  if(!root.isConnected)return
  if(!catalog.ok||catalog.generation!==workspace().generation)return fail(catalog.error||'草稿已变化，请重新打开')
  const components=catalog.components,parts=run.model.parts
  const describe=p=>esc(linkTitle(p,parts))
  const initialSteps=()=>Array.isArray(run.trial_inputs)?structuredClone(run.trial_inputs):null
  let imported=null,peerRequest=0,trialApp=0,previewState=''
  const trialApps=()=>[app,...apps.filter(a=>a!==base&&a.id!==app.id)]
  const entries=()=>app.tasks.flatMap(t=>t.entries)
  const references=()=>app.objects[0].fields.filter(f=>f.type==='document')
  const missingLinks=e=>e.links.filter(l=>!components.some(c=>sameLink(l,c)))
  const skills=[...new Set(org.certificates.map(c=>c.skill))]
  const val=k=>$('ba-'+k).value.trim()
  const handles=[]
  function edit(obj,k,label,xs,change,disabled=false,peers=null){
    const i=handles.push({obj,k,change,peers})-1,attr=`data-edit="${i}" data-prop="${k}" ${disabled?'disabled':''}`
    const missing=xs&&!(Array.isArray(xs)?xs:Object.keys(xs)).includes(obj[k])
    return `<label>${label}${xs?`<select ${attr}>${missing?option(obj[k],'待重选 · '+obj[k],obj[k]):''}${choices(xs,obj[k])}</select>`:`<input ${attr} maxlength="100" value="${esc(obj[k])}">`}</label>`
  }
  const row=html=>`<div class="ba-fields">${html}</div>`
  const del=(kind,i)=>btn(`del:${kind}:${i}`,'移除')
  const resetOK=()=>!dirty||confirm('放弃尚未保存的业务应用和试制输入？')
  function load(i){
    imported=null;previewState='';peerRequest++;base=apps[i];app=base?structuredClone(base):blank(org,apps);steps=initialSteps()
    script=run.scenario;dirty=false;verified=null;save.disabled=true;epoch++;tab=active=selectedPage=trialApp=trialEdge=sample=0;draw()
  }
  function invalidate(){
    verified=null;save.disabled=true;epoch++;dirty=true
    $('ba-result').textContent='配置已变化，须重新试制。'
    $('ba-try').disabled=false
    root.querySelectorAll('[data-hit]').forEach(n=>n.remove());root.querySelector('#ba-samples')?.replaceChildren()
  }
  function syncVersion(){
    if(!base)return
    const rev=signature({...app,revision:base.revision})===signature(base)?base.revision:base.revision+1
    if(rev===app.revision)return
    app.revision=rev
    if(steps){for(const s of steps)if(s.verb==='app-step'&&s.args[0]===app.id)s.args[1]=rev;script=trialSource(steps)}
    $('ba-version').textContent='v'+rev
  }
  function rename(kind,before,after){
    for(const e of app.edges){
      for(const k of kind==='states'?['from','to']:kind==='tasks'?['task']:[])if(e[k]===before)e[k]=after
      for(const t of e.tests)if(refers(kind,t.fact)&&t.field===before)t.field=after
    }
    if(kind==='fields')for(const r of app.relations)if(r.id===before)r.id=after
    for(const x of app.calculations.flatMap(c=>c.operands)){
      if(x.relation==='-'&&refers(kind,x.fact)&&x.field===before)x.field=after
      if(['fields','relations'].includes(kind)&&x.relation===before)x.relation=after
    }
    if(kind==='pages')for(const n of app.states)if(n.page===before)n.page=after
    if(steps&&['edges','apps'].includes(kind)){
      for(const s of steps)if(s.verb==='app-step'&&s.args[0]===(kind==='apps'?before:app.id)){
        if(kind==='apps')s.args[0]=after;else if(s.args[4]===before)s.args[4]=after
      }
      script=trialSource(steps)
    }
  }
  function refers(kind,fact){return kind==='fields'&&['value','sum'].includes(fact)||kind==='entries'&&fact==='entry'||kind==='calculations'&&fact==='result'}
  function code(o,k,title='编码'){
    const peers=k==='fields'?app.objects[0].fields:k==='entries'?entries():app[k]
    return edit(o,'id',title,null,(before,after)=>rename(k,before,after),false,peers)
  }
  function objects(){
    const o=app.objects[0]
    return `<h3>工单 1 → N ${esc(o.label)} → 明细</h3>${row(code(o,'objects','对象编码')+edit(o,'label','单据名称')+btn('add:fields','＋ 字段'))}
      <p>每张单据关联一张已投放工单。表头和明细首次提交后只读。后续数据在岗位任务中定义；可从已办结单据汇总数值。</p>
      ${btn('tab:5',`关联与计算 · ${app.relations.length} 个关联 / ${app.calculations.length} 条规则`)}
      ${join(o.fields,(f,i)=>row(code(f,'fields')+edit(f,'label','显示名')+edit(f,'scope','位置',{header:'表头',line:'明细'})+edit(f,'type','类型与引用',fieldTypes)+del('fields',i)))}
      <details><summary>复用其他工厂的已发布应用 · 复制为本站新应用</summary>
        <p>只复制单据定义，不复制生产数据、资格或试制输入。必须逐项核对本站人员及实绩依赖，不是集团批准或自动订阅。</p>
        ${row(select('peer','来源工厂',{'':'选择已发布项目',...Object.fromEntries(peers.map(p=>[p.id,p.name]))})+'<span id="ba-peer-apps"></span>')}</details>
      <h3>本站制造组件库 · ${components.length}</h3><p>添加实绩依赖时补齐缺少的字段和展示区块。只读已发生的实绩，不代替实际生产操作。</p>
      ${components.length?row(select('component','制造实绩',Object.fromEntries(components.map((c,i)=>[i,linkTitle(c,parts)])))+
        select('attach-to','办理时点',Object.fromEntries(app.edges.map((e,i)=>[i,`${e.from} · ${e.label}`])),active)+btn('attach','添加到转换')):'暂无已编译的实绩组件'}
      ${join(components,c=>`<div class="ba-source">${describe(c)}</div>`)}
      <div class="ba-tools">${btn('go:standard-work','标准与适配 ↗')}${btn('go:compose-action','动作组合 ↗')}${btn('go:case-board','质量审理 ↗')}</div>`
  }
  function attachComponent(){
    const i=+val('attach-to'),edge=app.edges[i],link=components[+val('component')]
    if(edge.links.some(l=>sameLink(l,link)))return fail('此转换已绑定该实绩。')
    const o=app.objects[0],page=app.pages.find(p=>p.id===app.states.find(n=>n.id===edge.from)?.page)
    if(!page)return fail('请先绑定起点页面。')
    const needed=link.kind==='consumption'?[['line','stock','来源批号'],['line','positive','累计实耗量']]:link.kind==='case'?[['header','case','质量案号']]:[]
    const additions=[],details=[]
    for(const [scope,type,label] of needed){
      const found=fields(app,scope).filter(f=>f.type===type)
      if(found.length>1)return fail(`无法唯一确定${label}，请先核实字段类型。`)
      if(!found.length)additions.push({scope,type,label})
      details.push(found.length?`${label}使用已有字段：${found[0].label}`:`增加字段：${label}`)
    }
    if(o.fields.length+additions.length>24||edge.links.length>=8)return fail('超出单据字段或实绩依赖上限。')
    if(details.length&&!confirm(`${edge.label} · ${linkTitle(link,parts)}\n${details.join('\n')}\n确认这些绑定？`))return
    for(const f of additions)o.fields.push({...f,id:key(o.fields,'字段')})
    function ensure(p,kind){if(!p.blocks.some(b=>b.kind===kind))p.blocks.push({kind,label:blockTypes[kind]})}
    if(link.kind==='consumption')app.pages.forEach(p=>ensure(p,'lines'))
    ensure(page,'proofs');edge.links.push(structuredClone(link));active=i;tab=1;mutated()
  }
  function names(fact,a=app,limit=app.calculations.length,onlyNumbers=false){
    let xs
    if(fact==='result')return ids(app.calculations.slice(0,limit))
    if(fact==='entry')xs=entries()
    else if(['value','sum'].includes(fact))xs=a?fields(a,fact==='sum'?'line':'header'):[]
    else return ['-']
    return ids(onlyNumbers||fact==='sum'?xs.filter(numeric):xs)
  }
  function pin(r,id){
    const target=apps.find(a=>a.id===id)
    if(target)Object.assign(r,{source:id,revision:target.revision,origin:origins(target)[0]?.id,terminal:ends(target)[0]?.id})
  }
  function rules(){
    const sources=apps.filter(a=>a.id!==app.id),refs=references()
    const relations=join(app.relations,(r,i)=>{
      const target=sources.find(a=>a.id===r.source)
      return `<section class="ba-editor" data-relation="${i}">${row(edit(r,'id','单号引用字段',ids(refs),(old,id)=>rename('relations',old,id))+
        edit(r,'source','来源应用',ids(sources),(_,id)=>pin(r,id))+`<b>v${esc(r.revision)}</b>`+edit(r,'origin','发起动作',ids(origins(target)))+edit(r,'terminal','办结动作',ids(ends(target)))+del('relations',i))}
        ${!target?'请选择本站的来源应用':target.revision!==r.revision?btn('repin:'+i,`重新绑定 v${target.revision}`):esc(`${target.title} · ${target.objects[0].label} → ${app.title}`)}</section>`
    })
    function side(x,i,j){
      const rel=app.relations.find(r=>r.id===x.relation),local=x.relation==='-'
      const src=local?app:sources.find(a=>a.id===rel?.source)
      const choices=local?{...facts,literal:'整数常量'}:{sum:'来源明细合计',lines:'来源明细行数',...(fields(app,'header').some(f=>f.id===x.relation)?{value:'来源表头值'}:{})}
      const options=k=>names(k,src||null,i,true)
      return row(edit(x,'relation',j?'右侧取自':'左侧取自',{'-':'本单',...Object.fromEntries(app.relations.map(r=>[r.id,r.id+' · '+r.source]))},()=>{x.fact='lines';x.field='-'})+
        edit(x,'fact','取值',choices,(_,k)=>x.field=k==='literal'?'0':options(k)[0]||'')+
        edit(x,'field',x.fact==='literal'?'十进制整数':'字段或规则',x.fact==='literal'?null:options(x.fact)))
    }
    return `<h3>已结单据关联　${btn('add:relations','＋ 来源单')}</h3><p>先添加“同工单已结单号”字段。按来源应用、版次、发起及办结动作核对；表头关联一张，明细可逐行汇总不同来源单。</p>${relations}
      <h3>数值规则　${btn('add:calculations','＋ 计算')}</h3><p>只能使用数值字段和排在前面的规则。岗位未填时结果待定，不按零计算。可在转换条件中选择“规则结果”。</p>`+
      join(app.calculations,(c,i)=>`<section class="ba-editor" data-calculation="${i}">${row(code(c,'calculations','规则编码')+edit(c,'label','结果名称')+edit(c,'operator','运算',{'+':'相加','-':'左减右','*':'相乘',min:'取小',max:'取大'})+del('calculations',i))}${join(c.operands,(x,j)=>side(x,i,j))}</section>`)
  }
  // Assign non-overlapping routes to the same lane. Cycles, self-loops
  // and parallel actions stay selectable; edges are identified by index.
  function routes(){
    const lanes=[],nodes=ids(app.states),width=nodes.length*160
    const paths=app.edges.flatMap((x,i)=>{
      const a=nodes.indexOf(x.from),b=nodes.indexOf(x.to)
      if(a<0||b<0)return []
      const lo=Math.min(a,b),hi=Math.max(a,b)
      let lane=lanes.findIndex(xs=>xs.every(([l,h])=>hi<l||lo>h))
      if(lane<0){lane=lanes.length;lanes.push([])}
      lanes[lane].push([lo,hi])
      return [{from:a*160+104,to:b*160+56,i,lane,edge:x}]
    })
    const h=lanes.length*23+12
    return `<svg aria-label="状态转换图" viewBox="0 0 ${width} ${h}" preserveAspectRatio="none" height="${h}">${join(paths,({from,to,i,lane,edge})=>{
      const y=h-20-lane*23,c=i===active?'#146d62':edge.kind==='exception'?'#c57217':'#7196a5'
      return `<g data-ba="edge:${i}" fill="${c}"><title>${esc(edge.from+' → '+edge.to+' · '+edge.label)}</title>
        <path d="M${from} ${h} V${y} H${to} V${h-5}" stroke="${c}" fill="none" stroke-width="${i===active?2.6:1.4}"/>
        <path d="M${to-5} ${h-8}h10l-5 8z"/><circle cx="${(from+to)/2}" cy="${y}" r="10"/>
        <text x="${(from+to)/2}" y="${y+4}" text-anchor="middle" font-size="11" fill="white">${i+1}</text></g>`
    })}</svg>`
  }
  function graph(){
    const e=app.edges[active]
    return `<div class="ba-map"><div class="ba-graph" style="--states:${app.states.length}">${routes()}${join(app.states,n=>`<section class="${e?.from===n.id?'origin':e?.to===n.id?'target':''}"><small>${phases[n.kind]} · ${esc(n.page)}</small><b>${esc(n.id)}</b>
      ${join(app.edges,(x,i)=>x.from===n.id?`<button type="button" data-ba="edge:${i}" aria-pressed="${i===active}" class="${x.kind}">${i+1}. ${esc(x.label)} → ${esc(x.to)}<small>${esc(x.task)} · ${x.tests.length} 条件 / ${x.links.length} 实绩 ${verified?`<i data-hit>✓ ${verified.coverage.edges[i].count} 次</i>`:''}</small></button>`:'')}</section>`)}</div></div>`
  }
  function transitions(){
    const e=app.edges[active],states=ids(app.states)
    const tests=e&&join(e.tests,(t,i)=>{
      return row(edit(t,'fact','取值',facts,(_,x)=>{t.field=names(x)[0]||''})+
        edit(t,'field','字段',names(t.fact))+edit(t,'compare','比较',['=','!=','<','<=','>','>='])+edit(t,'value','目标值')+del('tests',i))
    })
    return `<div class="ba-tools">${btn('add:states','＋ 状态')}${btn('add:edges','＋ 转换')}<small>选择箭头所在的按钮编辑路径。橙色为异常路径。</small></div>${graph()}
      ${e?`<div class="ba-editor"><h3>转换 · ${esc(e.from)} → ${esc(e.to)}</h3>
      ${row(code(e,'edges','动作编码')+edit(e,'label','按钮')+edit(e,'from','起点',states)+edit(e,'to','终点',states)+edit(e,'task','办理任务',ids(app.tasks))+del('edges',active))}
      ${row(edit(e,'kind','路径',{normal:'正常',exception:'异常'})+edit(e,'mode','条件满足',{all:'全部',any:'任一'})+btn('add:tests','＋ 条件'))}${tests}
      <p>必须同时具备下列同工单实绩（不代替现场办理）</p>
      ${join(missingLinks(e),(l,i)=>row('本站未匹配：'+describe(l)+btn('unlink:'+i,'解除后重新绑定')))}
      ${join(components,(c,i)=>`<label class="ba-check"><input type="checkbox" data-link="${i}" ${e.links.some(l=>sameLink(l,c))?'checked':''}>${describe(c)}</label>`)||'本站尚无已绑定的业务动作或审理标准。'}
      </div>`:''}<h3>状态与岗位页面</h3>${join(app.states,(n,i)=>row(code(n,'states','状态名')+edit(n,'kind','生命周期',phases)+edit(n,'page','展示页面',ids(app.pages))+del('states',i)))}`
  }
  function tasks(){
    return `<h3>岗位分工与交接　${btn('add:tasks','＋ 任务')}</h3><p>资质候选不代表当班可用。交接排除上一步办理人；独立审批排除本单所有已办理人。提交时重新检查岗位、凭据、占用与证书。</p>`+
      join(app.tasks,(t,i)=>{
        const people=org.people.filter(p=>org.certificates.some(c=>c.person===p.id&&c.skill===t.skill)).map(p=>p.resource)
        const warning=!skills.includes(t.skill)||t.actor!=='-'&&!people.includes(t.actor)
        return `<div class="ba-editor">${warning?`<p>请重新指定本站资格与人员：${esc(t.skill+' / '+t.actor)}</p>`:''}${row(code(t,'tasks','任务')+edit(t,'role','岗位',roles)+edit(t,'skill','所需资格',skills,()=>t.actor='-')+edit(t,'actor','限定人员',['-',...people])+edit(t,'mode','交接要求',modes)+del('tasks',i))}
        <p>候选 ${esc(people.join('、')||'无')}　·　${esc(app.edges.filter(e=>e.task===t.id).map(e=>e.from+' → '+e.to).join(' / ')||'尚未绑定')}</p>
        ${origins(app).some(e=>e.task===t.id)?'首次提交使用表头与明细':btn('entry:'+i,'＋ 岗位填写项')}
        ${join(t.entries,(f,j)=>row(code(f,'entries','填写项编码')+edit(f,'label','显示名')+edit(f,'type','类型',{text:'文本',integer:'整数',positive:'正整数'})+btn(`unentry:${i}:${j}`,'移除')))}</div>`
      })
  }
  function preview(p){
    const states=app.states.filter(n=>n.page===p.id)
    const state=states.find(n=>n.id===previewState)||states[0]
    const offers=app.edges.filter(e=>e.from===state?.id)
    const placeholders=scope=>fields(app,scope).map(f=>({...f,value:'（只读）'}))
    const doc=state&&state.kind!=='initial'?{id:'单号',job:'工单',state:state.id,header:placeholders('header'),
      lines:fields(app,'line').length?[{cells:placeholders('line')}]:[],history:[],closed:['closed','approved'].includes(state.kind)}:null
    return businessPage({app,page:p,doc,offers,parts,preview:true})
  }
  function pages(){
    const p=app.pages[selectedPage],unused=Object.keys(blockTypes).filter(k=>!p.blocks.some(b=>b.kind===k))
    const states=app.states.filter(n=>n.page===p.id)
    return `<div class="ba-tools">${join(app.pages,(v,i)=>btn('page:'+i,v.id,`aria-pressed="${i===selectedPage}"`))}${btn('add:pages','＋ 页面')}</div>
      ${row(code(p,'pages','页面编码')+edit(p,'title','标题')+edit(p,'layout','版式',{stack:'单栏',columns:'两栏'})+del('pages',selectedPage))}
      <div class="ba-split"><section>${join(p.blocks,(b,i)=>row(edit(b,'label',blockTypes[b.kind])+btn(`move:${i}:-1`,'↑',i?'':'disabled')+btn(`move:${i}:1`,'↓',i+1<p.blocks.length?'':'disabled')+del('blocks',i)))}
      ${unused.length?row(select('kind','组件',Object.fromEntries(unused.map(k=>[k,blockTypes[k]])))+btn('add:blocks','＋ 添加')):''}</section>
      <section><h3>页面预览 · ${esc(p.title)}</h3>${states.length?select('preview','办理前状态',ids(states),previewState):'未绑定状态'}<fieldset disabled>${preview(p)}</fieldset></section></div>`
  }
  function rehearsal(){
    const a=trialApps()[trialApp],e=a.edges[trialEdge],t=e&&a.tasks.find(t=>t.id===e.task),init=e&&origins(a).includes(e)
    const calls=steps?.filter(s=>s.verb==='app-step'&&s.args[0]===a.id)||[]
    const last=calls.at(-1),time=(steps?.at(-1)?.time||0)+1
    const people=org.people.filter(p=>[p.resource,'-'].includes(t?.actor)&&org.certificates.some(c=>c.person===p.id&&c.skill===t.skill)).map(p=>p.resource)
    const actor=people[0]
    return `<div class="ba-tools"><b>全应用验证 · 每条转换均需实际办理</b>${btn('restart','＋ 重启检查')}${btn('undo','撤下末次输入')}${btn('clear','从空白编排')}${btn('reset','恢复项目场景')}</div>
      <div class="ba-split"><section><h3>追加现场办理</h3>${select('trial-app','应用（含关联单）',Object.fromEntries(trialApps().map((a,i)=>[i,a.title+' v'+a.revision])),trialApp)}${e&&t?`${row(select('edge','转换',Object.fromEntries(a.edges.map((r,i)=>[i,r.label+' → '+r.to])),trialEdge)+select('actor','资源 · '+roles[t.role],people,actor))}
        ${join(e.links,x=>`<small>${describe(x)}</small>`)}<div id="ba-fields">${row(plain('time','时刻 ms',time,'number')+plain('ref','新凭据')+plain('note','办理说明'))}
        ${init?`<div class="ba-fields">${objectInputs(a)}</div>${fields(a,'line').length?lineInputs(a,0)+lineButtons:''}`:row(plain('doc','单据号',last?.args[2])+plain('prior','上一凭据',last?.args[7])+entryInputs(t.entries))}</div>
        ${btn('append','加入试制')}`:'请先配置转换和任务。'}<p>只解析您选择的岗位与字段，不生成现场观测。时间按毫秒排列，同刻保持录入顺序。</p></section>
        <section><div id="ba-timeline"></div><label>独立场景 · 不写入生产日志<textarea id="ba-script" rows="6" spellcheck="false">${esc(script)}</textarea></label></section></div>
        <div id="ba-samples"></div>`
  }
  function showSample(){
    if(!verified||tab!==4)return
    const docs=verified.status.execution.documents.filter(d=>d.application===app.id)
    const d=docs[sample]||docs[0]
    $('ba-samples').innerHTML=graph()+row(select('sample','已结试制单据',Object.fromEntries(docs.map((x,i)=>[i,x.id+' / '+x.state])),sample))+
      `<div class="ba-log">${join(d.history,(h,i)=>`<button type="button" class="btn" data-point="${i}">#${h.seq} ${h.time_ms} ms · ${esc(h.actor+' / '+h.skill+' · '+h.label+' → '+h.to+' / '+h.reference)}</button>`)}</div>
      <div id="ba-point"><h3>试制结束时的记录 · 选择上方一次办理，核对当时的输入与履历</h3>${businessPage({app,page:d.page,doc:d,docs,jobs:verified.status.operations.jobs,readonly:true})}</div>`
    bindPage($('ba-point'),app)
    for(const b of $('ba-samples').querySelectorAll('[data-point]'))b.onclick=()=>{
      const i=+b.dataset.point,h=d.history[i],page=app.pages.find(p=>p.id===app.states.find(n=>n.id===h.from).page)
      const snapshot={id:d.id,job:d.job,state:h.from,header:d.header,lines:d.lines,related:d.related,history:d.history.slice(0,i)}
      $('ba-point').innerHTML=`<h3>提交时 · #${h.seq} ${esc(page.title)} · ${esc(h.from)}</h3><p>${esc(d.job+' / '+h.actor+' · '+h.note+' / '+h.reference)} · 只展示本次输入、关联实绩和此前履历</p>`+
        businessPage({app,page,doc:snapshot,offers:[{...h,id:h.action}],readonly:true,asOf:true})+btn('final','回到办结记录')
    }
    $('ba-sample').onchange=()=>{sample=+val('sample');showSample()}
  }
  function draw(){
    handles.length=0
    root.innerHTML=`<div class="ba-head">${select('open','当前应用',Object.fromEntries([...apps.map((a,i)=>[i,a.title]),[-1,'＋ 创建新应用']]),apps.indexOf(base))}
      ${edit(app,'id','应用编码',null,(prev,x)=>rename('apps',prev,x),!!base)}${edit(app,'title','应用名称')}<b id="ba-version">v${app.revision}</b></div>
      <nav>${join([0,5,1,2,3,4],(i,n)=>btn('tab:'+i,`${n+1}　${tabs[i]}`,`aria-pressed="${tab===i}"`))}</nav>
      <main>${[objects,transitions,tasks,pages,rehearsal,rules][tab]()}</main>
      <footer>${btn('try','执行全应用试制','id="ba-try"')}<span id="ba-result" role="status">${verified?`已覆盖 ${app.edges.length} 条转换 · ${verified.coverage.documents.length} 张单据已办结 · 工单履约`:'使用独立日志。保存仅更新本站草稿。'}</span></footer>`
    if($('ba-peer'))$('ba-peer').onchange=async()=>{
      const id=val('peer'),seq=++peerRequest,box=$('ba-peer-apps');box.textContent=''
      if(!id)return
      const result=await api('/api/standards/active',null,id)
      if(!box.isConnected||seq!==peerRequest)return
      imported=result.businessApps||[]
      box.innerHTML=imported.length?select('copy','发布版 R'+result.revision,Object.fromEntries(imported.map((a,i)=>[i,a.title+' v'+a.revision])))+btn('copy','复制到本站'):'未找到已发布应用'
    }
    $('ba-open').onchange=()=>{if(resetOK())load(+val('open'));else $('ba-open').value=apps.indexOf(base)}
    if($('ba-preview'))$('ba-preview').onchange=()=>{previewState=val('preview');draw()}
    for(const el of root.querySelectorAll('[data-edit]')){
      const {obj,k,change,peers}=handles[+el.dataset.edit]
      el.onchange=()=>{
        if(el.tagName==='SELECT')draw()
        else if(!el.validity.valid){el.value=obj[k];el.setCustomValidity('');$('ba-try').disabled=false}
      }
      el.oninput=()=>{
        // A partial code may match another field while typing. Never rename
        // that field's guards, rule operands or trial inputs on the next key.
        invalidate()
        if(peers){
          const duplicate=peers.some(x=>x!==obj&&x.id===el.value)
          el.setCustomValidity(duplicate?'编码重复':'')
          if(duplicate){$('ba-try').disabled=true;$('ba-result').textContent='编码重复，未更改引用。';return}
        }
        const before=obj[k];obj[k]=el.value;change?.(before,el.value);syncVersion()
        if(el.tagName!=='INPUT')return
        if(tab===1){
          root.querySelector('.ba-map').outerHTML=graph()
          for(const menu of root.querySelectorAll('select[data-edit]')){
            const binding=handles[+menu.dataset.edit]
            if(['from','to'].includes(binding.k))menu.innerHTML=choices(ids(app.states),binding.obj[binding.k])
          }
        }
        if(tab===3){
          const page=app.pages[selectedPage]
          root.querySelector('.ba-split>section>h3').textContent='页面预览 · '+page.title
          root.querySelector('.ba-split>section>fieldset').innerHTML=preview(page)
        }
      }
    }
    for(const el of root.querySelectorAll('[data-link]'))el.onchange=()=>{
      const e=app.edges[active],c=components[+el.dataset.link]
      e.links=el.checked?[...e.links,structuredClone(c)]:e.links.filter(l=>!sameLink(l,c));mutated()
    }
    if(tab===4){
      bindLines(root,trialApps()[trialApp]);showSample()
      $('ba-trial-app').onchange=()=>{trialApp=+val('trial-app');trialEdge=0;draw()}
      if($('ba-edge'))$('ba-edge').onchange=()=>{trialEdge=+val('edge');draw()}
      const timeline=()=>scenarioTimeline($('ba-timeline'),{steps,model:run.model,apps:trialApps(),components,append:addStep,fail,
        replace:(i,s)=>{steps.splice(i,1,...(s?[s]:[]));steps.sort((x,y)=>x.time-y.time);script=trialSource(steps);mutated()}})
      timeline()
      $('ba-timeline').oninput=ev=>{
        if(!ev.target.matches('input'))return
        invalidate();$('ba-try').disabled=true;$('ba-result').textContent='请先将修改更新到时间线。'
      }
      $('ba-timeline').onchange=ev=>{if(ev.target.matches('select'))$('ba-try').disabled=false}
      $('ba-script').oninput=()=>{script=$('ba-script').value;steps=null;invalidate();timeline()}
    }
  }
  function mutated(){invalidate();syncVersion();draw()}
  function addStep(verb,args,at){
    const time=at??(verb==='restart'?(steps.at(-1)?.time||0)+1:+val('time'))
    if(!Number.isSafeInteger(time)||time<0||args.some(v=>v===''||v===undefined||typeof v==='number'&&!Number.isSafeInteger(v)))return fail('请完整输入时刻、单据、引用、凭据及各行数据。')
    let i=steps.length+1;while(steps.some(s=>s.request==='app-'+i))i++
    steps.push({verb,args,time,request:'app-'+i});steps.sort((a,b)=>a.time-b.time);script=trialSource(steps);mutated()
  }
  async function trial(){
    const key=++epoch
    verified=null;save.disabled=true;$('ba-try').disabled=true;$('ba-result').textContent='编译模型，核对工单履约、每条路径及历史…'
    try{
      const result=await api('/api/standards/application',{expected:catalog.generation,application:app,base:base?.revision??false,scenario:script})
      if(key!==epoch||!root.isConnected)return
      if(!result.ok)throw new Error(result.error)
      verified=result;steps=result.trial_inputs||null;save.disabled=false;tab=4;sample=0;draw();$('ba-samples').scrollIntoView({block:'nearest'})
    }catch(err){if(key===epoch&&root.isConnected){$('ba-try').disabled=false;$('ba-result').textContent='未通过 · '+err.message}}
  }
  root.onclick=event=>{
    const b=event.target.closest('[data-ba]');if(!b)return
    const [act,k,n]=b.dataset.ba.split(':'),i=+k,j=+n
    const o=app.objects[0],e=app.edges[active],p=app.pages[selectedPage]
    if(act==='copy'){
      if(!resetOK())return
      const source=structuredClone(imported[+val('copy')]);load(-1)
      if(ids(apps).includes(source.id))source.id=key(apps,'APP')
      source.revision=1;app=source;return mutated()
    }
    if(act==='unlink'){const link=missingLinks(e)[i];e.links=e.links.filter(l=>l!==link);return mutated()}
    if(act==='go'){if(resetOK()){form.hasEdits=()=>false;open(k)}return}
    if(act==='tab'){tab=i;return draw()}
    if(act==='edge'){tab=1;active=i;return draw()}
    if(act==='page'){selectedPage=i;previewState='';return draw()}
    if(act==='attach')return attachComponent()
    if(act==='try')return trial()
    if(act==='clear'){
      if(confirm('仅清空本次设计的试制输入，可恢复项目原场景。')){steps=[];script=trialSource(steps);mutated()}
      return
    }
    if(act==='final')return showSample()
    if(act==='reset'){
      steps=initialSteps()
      if(base&&steps)for(const s of steps)if(s.verb==='app-step'&&s.args[0]===app.id)s.args[1]=app.revision
      script=steps?trialSource(steps):run.scenario;return mutated()
    }
    if(['append','restart','undo'].includes(act)&&!steps)return fail('手工编辑过场景。请直接编辑文本，或先试制通过、恢复项目场景后再追加。')
    if(act==='undo'){steps.pop();script=trialSource(steps);return mutated()}
    if(act==='restart')return addStep('restart',[])
    if(act==='append'){
      const a=trialApps()[trialApp],ed=a.edges[trialEdge],task=a.tasks.find(t=>t.id===ed.task),input=root.querySelector('#ba-fields [name=document]')
      return addStep('app-step',[a.id,a.revision,input?input.value.trim():val('doc'),input?'-':val('prior'),ed.id,val('actor'),task.role,val('ref'),val('note'),...(input?payload($('ba-fields'),a):entryPayload($('ba-fields'),task.entries))])
    }
    if(act==='entry')app.tasks[i].entries.push({id:key(entries(),'填写'),label:'新填写项',type:'text'})
    if(act==='unentry')app.tasks[i].entries.splice(j,1)
    if(act==='repin')pin(app.relations[i],app.relations[i].source)
    if(act==='move'){const xs=p.blocks;[xs[i],xs[i+j]]=[xs[i+j],xs[i]]}
    if(act==='del'){
      const list=({fields:o.fields,blocks:p.blocks,tests:e?.tests})[k]||app[k]
      if(!['tests','relations','calculations'].includes(k)&&list.length===1)return fail('请至少保留一项。')
      list.splice(j,1);active=Math.min(active,app.edges.length-1);trialEdge=0;selectedPage=Math.min(selectedPage,app.pages.length-1)
    }
    if(act==='add')switch(k){
      case 'relations':{
        const field=references().find(f=>!app.relations.some(r=>r.id===f.id)),source=apps.find(a=>a.id!==app.id)
        if(!field||!source)return fail('请先建立来源应用并在本单增加一个尚未绑定的已结单号字段。')
        const r={id:field.id};pin(r,source.id);app.relations.push(r);break
      }
      case 'calculations':app.calculations.push({id:key(app.calculations,'计算'),label:'计算结果',operator:'+',operands:[operand(),operand()]});break
      case 'fields':o.fields.push({id:key(o.fields,'字段'),label:'新字段',scope:'header',type:'text'});break
      case 'tasks':app.tasks.push({...newTask(org,app.tasks.length),id:key(app.tasks,'岗位')});break
      case 'states':app.states.push({id:key(app.states,'状态'),page:p.id,kind:'work'});break
      case 'edges':active=app.edges.length;app.edges.push(edge(app,app.states.findLast(n=>n.kind==='work')?.id||app.states[0].id,
        app.states.find(n=>['closed','approved'].includes(n.kind))?.id||app.states.at(-1).id,app.tasks.at(-1).id));break
      case 'tests':e.tests.push({fact:'jobQty',field:'-',compare:'>=',value:'1'});break
      case 'pages':selectedPage=app.pages.length;app.pages.push(pageModel(key(app.pages,'页面')));break
      case 'blocks':p.blocks.push({kind:val('kind'),label:blockTypes[val('kind')]});break
    }
    mutated()
  }
  load(apps.length?0:-1)
}
