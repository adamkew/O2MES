import {hierarchy} from './hierarchy.js'
import {esc,table} from './ui.js'
import {api,workspace} from './projects.js'
import {compatible,spaceIndex,templateBox} from './space-units.js'
import {matchesPort} from './unit-model.js'
import {timing} from './coordination-model.js'
import {adoption,differences,combine,eligible,placement,unitSpan} from './unit-asset-model.js'

const button=(k,text,disable=false)=>`<button type="button" data-ua="${k}" ${disable?'disabled':''}>${text}</button>`
const stamp=a=>`${a.name} v${a.revision}`
const empty=()=>({mode:'definition',recipe:'',start:'',place:'',limit:1,parts:[],skills:[],assets:[],recipient:''})
const opt=(v,l,s)=>`<option value="${esc(v)}" ${String(v)===String(s)?'selected':''}>${esc(l)}</option>`
const select=(k,label,v,items,placeholder='请选择')=>`<label>${esc(label)}<select data-ua-field="${k}">${placeholder?opt('',placeholder,v):''}${items.map(x=>Array.isArray(x)?opt(...x,v):opt(x,x,v)).join('')}</select></label>`
const input=(k,label,value,hint='')=>`<label>${esc(label)}<input data-ua-field="${k}" value="${esc(value)}" placeholder="${esc(hint)}" maxlength="100"></label>`
const check=(k,title,value)=>`<label class="ua-check"><input type="checkbox" data-ua-field="${k}" ${value?'checked':''}>${esc(title)}</label>`
function libraryTree(list,m,items,selected){
  const sources=new Map()
  for(const a of list){
    if(!sources.has(a.owner))sources.set(a.owner,new Map())
    const series=sources.get(a.owner)
    if(!series.has(a.series))series.set(a.series,[])
    series.get(a.series).push(a)
  }
  return [...sources.values()].map(series=>{
    const origin=series.values().next().value[0]
    return `<details open class="ua-tree"><summary>${esc(origin.origin)} / ${esc(origin.owner)}</summary>${[...series.values()].map(revs=>`<details open><summary>${esc(revs[0].name)}</summary>${revs.map(a=>`<button type="button" data-ua-id="${esc(a.uid)}" aria-pressed="${a.uid===selected.uid}"><b>资产 v${a.revision}</b><span>${esc(a.definition.id)} v${a.definition.revision}</span><span>${adoption(m,items,a).status}</span></button>`).join('')}</details>`).join('')}</details>`
  }).join('')
}
function impact(info,paths){
  return info.instances.map(i=>`<div class="ua-impact"><b>${esc(i.id)} / 在制 ${i.wipLimit} 批</b><p>${esc(paths.place(i.place))}</p>${info.calls.filter(c=>c.instance===i.id).map(c=>`<p>↳ ${esc(c.id)} / ${esc(paths.recipe(c.recipe))}<br>${esc(c.links.map(l=>l.step).join(' → '))}</p>`).join('')}</div>`).join('')
}
const status=x=>`<p class="ua-note">${esc(x)}</p>`
const stages=d=>d.stages.map((s,i)=>`<div class="ua-stage"><b>${String(i+1).padStart(2,'0')}</b><div><strong>${esc(s.id)}</strong>
  <p>${s.kind==='inspect'?'末检':'加工'} / ${({direct:'直接开工',confirmed:'确认开工',uncontrolled:'派工开工'})[s.start]}
  ${s.checks.map(c=>esc(`　${c.standard} v${c.revision}　${c.lower}–${c.upper} ${c.unit}`)).join('')}${s.limit?esc(`　退回 ${s.rework}，限 ${s.limit} 次`):''}</p></div></div>`).join('')
const ports=d=>table(['端口','用料槽位 / 时点','数量'],d.inputs.flatMap(p=>p.uses.map(x=>[p.id,x.stage+' / '+timing[x.timing],x.qty+' '+p.unit])).concat(d.outputs.map(o=>[o.id,'在制交接',o.unit])))
const result=r=>`<section data-ua-result><h3>完整场景预演</h3><p>${esc(r.model.name)}　${r.status.seq} 条事件，${r.status.unit_executions.length} 次单元执行</p>
  ${table(['实例','工单','实际设备','结果'],r.status.unit_executions.map(u=>[u.instance,u.job,u.assignments.map(a=>a.asset).join(' → '),({passed:'通过',active:'在制',scrapped:'报废',settled:'核销'})[u.outcome]]))}</section>`

function binding(m,ir,entry,templates,f){
  const t=templates.find(t=>t.uid===f.template),d=entry.definition,route=m.recipes.find(x=>x.id===f.recipe)
  const paths=hierarchy(m)
  let right=select('recipe','产品 / 工艺版本',f.recipe,m.recipes.map(r=>[r.id,paths.recipe(r.id)]))
  if(!route)return {right}
  right+=select('start','从哪道工序开始',f.start,route.steps.map((s,i)=>[i,`${i+1}. ${s.id}`]))
  if(f.start==='')return {right}
  try{
    const span=unitSpan(m,entry,f)
    if(f.mode==='space'){
      right+=select('template','纯空间模板',f.template,templates.map(x=>[x.uid,`${x.owner} / ${stamp(x)}`]))
      if(!t)return {right:right+status('仅可组合该项目可见的纯空间模板。加工模板不能覆盖目标路线。')}
      const box=templateBox(t)
      right+=`<p>图框 ${box.width} × ${box.depth} mm，${t.equipment.length} 台设备。新通道关闭。</p>`+
        select('parent','放置到',f.parent,paths.spaces([...spaceIndex(m).values()].filter(a=>compatible(t,a))))+
        input('prefix','新空间前缀',f.prefix)+select('shift','设备班次',f.shift,m.shifts.map(s=>s.id))+
        (m.operations.length?input('serial','目标实物序列号前缀',f.serial):'')+
        `<div class="ua-grid">${input('x','局部 X (mm)',f.x)}${input('z','局部 Z (mm)',f.z)}</div>`
      if(!f.placed)return {right:right+button('place','校验空间并继续')}
    }
    const placed=placement(m,t,f),dest=hierarchy(placed)
    right+=input('instance','新实例编号',f.instance)+input('call','调用编号',f.call)+input('limit','在制上限（批）',f.limit)+
      select('place','实例所属空间',f.place,dest.spaces(placed.places.filter(p=>['shop','line','station'].includes(p.kind))))
    const slots=d.stages.map(x=>x.id)
    let center=`<section><h3>逐槽核对 / ${esc(span.recipe)}</h3>`+span.stages.map((stage,i)=>{
      const equipment=f.place?eligible(m,ir,span,stage,placed,t,f):[]
      const bound=equipment.find(x=>x.id===f.assets[i])
      return `<div class="ua-binding"><b>${esc(slots[i])} → ${esc(stage.op.id)}</b><p>需要 ${esc(stage.pool)}${stage.op.kitStandards.length?' / 原交接点 '+esc(paths.place(stage.op.kitStandards[0].point)):''}</p>
        <div class="ua-grid">${select('assets.'+i,stage.gauge?'沿用目标量具':'主设备',f.assets[i],dest.machines(equipment).map(([id,label])=>[id,`${m.assets.some(x=>x.id===id)?'':'新装 / '}${label}`]),!f.place?'先选择所属空间':equipment.length?'选择设备':'范围内无匹配设备')}
        ${stage.skill==='-'?'<p>不要求技能</p>':select('skills.'+i,'技能',f.skills[i],[stage.skill])}</div>${bound?`<p>${esc(dest.asset(bound.id))}</p>`:''}</div>`
    }).join('')+'</section>'
    center+=`<section><h3>目标物料</h3>${d.inputs.map((p,i)=>select('parts.'+i,p.id+' / '+p.uses.map(u=>`${u.stage} ${u.qty} ${p.unit} ${timing[u.timing]}`).join('、'),f.parts[i],span.inputs.filter(x=>matchesPort(p,x,slots)).map(x=>[x.part.id,x.part.id+' / '+x.part.label]))).join('')||'<p>本段无需物料映射。</p>'}</section>`
    if(t)right+=status('选择新装设备会把该工序的主设备组改为新组。原量具、技能、交接点及场景不变。')
    return {right,center}
  }catch(e){return {right:right+status(e.message)}}
}

export function mountUnitAssets(root,run,state,task){
  const project=workspace(),expected=project.generation,m=run.model,defs=m.unitDefinitions,paths=hierarchy(m),scene=project.selected
  let items=[],projects=[],templates=[],f=empty(),page='browse',busy=false,trial=null,dirty=false,locked=false
  const get=()=>items.find(x=>x.uid===state.asset)||items[0]
  const target=()=>templates.find(x=>x.uid===f.template)
  const projectName=id=>id===project.id?project.name:projects.find(p=>p.id===id)?.name||id
  const notice=(text,bad=false)=>{
    const el=root.querySelector('[role=status]');if(!el)return
    el.textContent=text;el.classList.toggle('ua-note',bad)
  }
  const clear=()=>{f=empty();dirty=false;trial=null}
  root.hasEdits=()=>busy||dirty
  root.canLeave=()=>!busy&&(!dirty||confirm('放弃本次未保存的输入与预演？已入库的资产版本仍会保留。'))
  const assertCurrent=()=>{if(!root.isConnected||project!==workspace()||project.generation!==expected||project.selected!==scene)throw Error('项目草稿已变化，请刷新并重新比较。')}
  async function load(){
    root.innerHTML='<p role="status">正在读取单元定义与共享范围…</p>'
    const [a,b,c]=await Promise.all([api('/api/unit-assets'),api('/api/projects'),api('/api/space-templates')])
    if(!root.isConnected)return
    if(!a.ok||!b.ok||!c.ok){root.innerHTML='<p role="alert">无法读取资产库，请确认开发服务已升级。</p>'+button('retry','重试');return}
    items=a.assets;projects=b.projects.filter(x=>x.family==='factory'&&x.id!==project.id);templates=c.templates.filter(x=>!x.behavior&&x.equipment.length)
    if(!items.length)page='capture'
    if(state.asset&&!items.some(x=>x.uid===state.asset))state.asset=''
    draw()
  }
  function draw(keep=false){
    const old=root.querySelector('.fx-info')?.scrollTop||0,mid=root.querySelector('.fx-center')?.scrollTop||0
    const a=get(),d=a?.definition,local=defs.find(x=>x.id===f.definition)
    const info=a&&adoption(m,items,a),inbox=items.filter(x=>x.owner!==project.id)
    const menu=`<aside class="fx-rail"><h3>工程资产</h3>${button('browse',`全部版本　${items.length}`,!items.length)}${button('inbox',`共享给我　${inbox.length}`,!inbox.length)}${button('capture','存为资产版本')}${button('revise','派生定义修订',!defs.length)}<h3>本站模型</h3>${task('unit-studio','制造单元设计器')}${task('space-studio','多级空间设计')}<p>当前草稿第 ${expected} 代。工程资产不包含人员、实物身份、场景和执行日志。</p></aside>`
    let center='',right='',act='',enabled=true
    const defChoice=select('definition','本站已保存的定义',f.definition,defs.map(x=>[x.id,`${x.id} v${x.revision}`]))
    if(page==='capture'&&!defs.length){
      center=`<section><h3>从工艺选取单元起点</h3><p>本站还没有已保存的单元定义。选择下方工序，在设计器中确定终点和端口。</p></section>`
      const byPart=new Map()
      for(const route of m.recipes){
        if(!byPart.has(route.part))byPart.set(route.part,[])
        byPart.get(route.part).push(route)
      }
      for(const [part,routes] of byPart)center+=`<section><h3>${esc(paths.part(part))}</h3>${routes.map(r=>`<details ${m.recipes.length===1?'open':''} class="ua-tree"><summary>${esc(r.id)} / ${r.steps.length} 道工序</summary>${r.steps.map((op,i)=>`<div class="ua-stage"><b>${String(i+1).padStart(2,'0')}</b><div>${task('unit-studio',esc(op.id),JSON.stringify([r.id,op.id]))}<p>${esc(op.requires.map(x=>x.pool).join(' / '))}</p></div></div>`).join('')}</details>`).join('')}</section>`
      right='<h3>创建单元资产</h3><p>先在设计器中编译并预演，保存单元定义。无需先部署设备或调用工艺。</p><p>返回此处，选择已保存的定义，再命名资产并指定共享范围。</p>'+status('默认仅本项目可见。共享定义不含现场设备、人员和执行记录。')
      act=task('unit-studio','打开制造单元设计器')
    }else if(page==='capture'||page==='revise'){
      const capture=page==='capture'
      center=`<section><h3>${capture?'提取单元定义':'派生新定义'}</h3>${defChoice}${local?stages(local)+ports(local):status(defs.length?'请选择已有定义。':'当前草稿没有原生单元。请先在制造单元设计器中创建并保存。')}</section>`
      if(capture){
        const owned=items.filter(x=>x.owner===project.id&&!items.some(y=>y.series===x.series&&y.revision>x.revision))
        const prior=owned.find(x=>x.uid===f.prior)
        right='<h3>资产入库</h3>'+select('prior','版本系列',f.prior,owned.map(x=>[x.uid,stamp(x)]),'创建新系列')+
          (prior?`<p>${esc(prior.name)} → 资产 v${prior.revision+1}</p>`:input('name','资产名称',f.name))+
          select('recipient','本版共享范围',f.recipient,projects.map(x=>[x.id,`${x.name} / ${x.id}`]),'仅本项目')+
          status('保存不可覆盖的工程版本；不随项目撤销而删除。只共享定义，不会自动采用。')
        if(prior&&local)center+=`<section><h3>与 ${esc(stamp(prior))} 比较</h3>${table(['字段','原值','新值'],differences(prior.definition,local))}</section>`
        act=button('store','保存资产版本',!local||(!prior&&!f.name?.trim()))
      }else{
        right='<h3>只新增本站定义</h3>'+input('id','新定义编号',f.id)+input('revision','更高的定义版次',f.revision)+input('output','在制输出名称',f.output)+status('保留原定义与既有调用。保存新定义后再显式选择资产系列入库。')
        enabled=!!local
      }
    }else if(a){
      const list=page==='inbox'?inbox:items
      const versions=items.filter(x=>x.series===a.series&&x.uid!==a.uid)
      const base=versions.find(x=>x.uid===f.base)||(f.base===undefined&&versions.find(x=>x.revision<a.revision))
      const delta=info.old?differences(info.old,{...d,id:a.local}):[]
      center=`<section><div class="fx-row"><h3>来源项目 / 资产系列 / 版本</h3><small>目标项目：${esc(project.name)}</small></div>${libraryTree(list,m,items,a)}</section>`
      center+=`<section><div class="fx-row"><h3>${esc(stamp(a))} / 工序与端口</h3>${select('base','比较基线',base?.uid,versions.map(x=>[x.uid,stamp(x)]),'不比较')}</div>${base?table(['字段','基线','选中版本'],differences(base.definition,d)):''}${stages(d)}${ports(d)}</section>`
      right=`<h3>${esc(info.status)} / ${esc(a.name)}</h3><dl><dt>来源</dt><dd>${esc(a.origin)} / 草稿 ${a.generation}</dd><dt>源定义</dt><dd>${esc(d.id)} v${d.revision}</dd><dt>共享</dt><dd>${esc(a.recipient?projectName(a.recipient):'仅本项目')}</dd><dt>影响</dt><dd>${info.instances.length} 个实例 / ${info.calls.length} 个调用</dd></dl>${impact(info,paths)}`
      if(info.old&&delta.length)center+=`<section><h3>相对本站的实际变更</h3>${table(['字段','本站','候选'],delta)}</section>`
      const upgrade=info.status==='待升级'
      enabled=['可采用','已采用','待升级'].includes(info.status)
      if(upgrade)right+=status('升级会同时更新所有引用实例的锁定版次。既有调用、设备和物料绑定必须继续通过编译。')+check('review','已核对本站差异及全部受影响对象',f.review)
      else if(enabled){
        right+=select('mode','采用方式',f.mode,[['definition','仅采用定义'],['bind','绑定本站设备并调用'],...(m.layouts.length&&templates.length?[['space','组合空间模板并调用']]:[])],'')
        if(f.mode==='definition')enabled=!info.old
        else{
          const bind=binding(m,run.status.ir,a,templates,f);right+=bind.right
          if(bind.center)center=bind.center+center
          enabled=!!bind.center
        }
      }else right+=status('不能自动覆盖。请核对来源、可见版本及本地修改。')
    }
    if(!act)act=button('preview','编译并预演',!enabled||locked)+(trial?.status.fulfilled?task('unit-asset-save','确认保存草稿'):'')
    root.innerHTML=`<div class="fx">${menu}<div class="fx-center">${trial?result(trial):''}${center}</div><aside class="fx-info">${right}<div class="ua-actions"><span role="status"></span>${act}</div></aside></div>`
    if(keep){root.querySelector('.fx-info').scrollTop=old;root.querySelector('.fx-center').scrollTop=mid}
    if(trial)notice(trial.status.fulfilled?'场景已履约。仅保存到工程草稿。':'未全部履约，已阻止资产采用。',!trial.status.fulfilled)
    if(locked)notice('未确认保存结果。请核对并刷新项目。',true)
  }
  async function store(){
    const previous=items.find(x=>x.uid===f.prior&&x.owner===project.id)
    const name=previous?.name||f.name.trim()
    if(!confirm(`将「${f.definition}」保存为 ${name} v${(previous?.revision||0)+1}？${f.recipient?'仅共享给 '+projectName(f.recipient)+' / '+f.recipient:'仅本项目可见'}。不发布。`))return
    const r=await api('/api/unit-assets',{expected,previous:previous?.revision||0,name,definition:f.definition,recipient:f.recipient})
    if(!r.ok)throw Error(r.error)
    state.asset=r.asset.uid;clear();page='browse';await load();notice('已保存不可覆盖的资产版本。项目草稿未变化。')
  }
  async function preview(){
    let candidate
    if(page==='revise'){
      const d=structuredClone(defs.find(x=>x.id===f.definition))
      if(!f.id?.trim()||!f.output?.trim()||!/^\d+$/.test(f.revision)||+f.revision<=d.revision)throw Error('请填写新编号、更高的整数版次和输出端口。')
      d.id=f.id;d.revision=+f.revision;d.outputs[0].id=f.output
      candidate=await api('/api/compile',{model:{...m,unitDefinitions:[...defs,d]}})
    }else{
      const a=get(),info=adoption(m,items,a)
      if(info.status==='待升级'&&!f.review)throw Error('请先确认升级影响范围。')
      candidate=await api('/api/unit-assets/prepare',{uid:a.uid,expected,from:info.from?.uid||''})
      if(!candidate.ok)throw Error(candidate.error)
      if(candidate.uid!==a.uid||JSON.stringify(candidate.instances)!==JSON.stringify(info.instances.map(x=>x.id))||JSON.stringify(candidate.calls)!==JSON.stringify(info.calls.map(x=>x.id)))throw Error('资产来源或影响范围有变化，请刷新核对。')
      if(f.mode!=='definition')candidate=await api('/api/compile',{model:combine(candidate.model,candidate.ir,a,target(),f)})
    }
    if(!candidate.ok)throw Error(candidate.error)
    assertCurrent()
    const r=await api('/api/preview',{source:candidate.source,scenario:run.scenario})
    if(!r.ok||r.source!==candidate.source||r.scenario!==run.scenario)throw Error(r.error||'预演结果与候选模型或场景不符。')
    assertCurrent();trial=r;dirty=true;draw()
    root.querySelector('.fx-center').scrollTop=0
  }
  root.take=()=>{
    if(busy||locked||!trial?.status.fulfilled)return
    assertCurrent()
    if(!confirm('确认将上述全部变更一次保存到当前项目草稿？不发布到现场。'))return
    busy=true;root.inert=true;notice('正在保存项目草稿…');return trial
  }
  root.failed=async message=>{
    if(!busy||!trial)return
    locked=true;trial=null;notice('正在核对服务器草稿代次…',true)
    const index=await api('/api/projects')
    if(!root.isConnected||workspace()!==project)return
    const actual=index.projects?.find(p=>p.id===project.id)?.generation
    busy=false;root.inert=false;draw(true)
    const state=actual==null?'无法确认服务器代次':`本次基于第 ${expected} 代，服务器为第 ${actual} 代`
    notice(`${message}　${state}。已保留输入，刷新核对后再操作。`,true)
  }
  root.onclick=async e=>{
    const b=e.target.closest('button');if(!b||busy)return
    const {ua,uaId}=b.dataset
    if(!ua&&!uaId)return
    if(ua==='retry')return load()
    if(locked&&['store','preview'].includes(ua))return
    try{
      if(ua==='place'){placement(m,target(),f);f.placed=true;draw(true);return}
      if(ua==='store'||ua==='preview'){
        assertCurrent();trial=null;busy=true;root.inert=true;notice('正在核对草稿与资产版本…')
        try{await (ua==='store'?store():preview())}finally{busy=false;root.inert=false}
        return
      }
      if(!root.canLeave())return
      clear();if(uaId)state.asset=uaId
      else {page=ua;if(page==='inbox')state.asset=items.find(x=>x.owner!==project.id).uid}
      draw()
    }catch(err){draw(true);notice(err.message,true)}
  }
  root.oninput=e=>{
    if(busy||!e.target.matches('input[data-ua-field]'))return
    const k=e.target.dataset.uaField
    f[k]=e.target.type==='checkbox'?e.target.checked:e.target.value
    dirty=true;trial=null
    root.querySelector('[data-task=unit-asset-save]')?.remove();root.querySelector('[data-ua-result]')?.remove();notice('输入已变化，请重新核对。')
    if(f.placed&&['prefix','serial','x','z'].includes(k)){
      f.placed=false;f.assets=[];f.place=''
      const pos=e.target.selectionStart;draw(true)
      const field=root.querySelector(`[data-ua-field="${k}"]`);field.focus();field.setSelectionRange(pos,pos)
    }
    const save=root.querySelector('[data-ua=store]');if(save)save.disabled=!f.definition||(!f.prior&&!f.name?.trim())
  }
  root.onchange=e=>{
    const k=e.target.dataset.uaField;if(!k||busy)return
    if(e.target.matches('input'))return
    const v=e.target.value
    if(k==='base'){f.base=v;draw(true);return}
    dirty=true;trial=null
    if(k==='mode'){f={...empty(),mode:v,base:f.base}}
    else if(k.includes('.')){const [field,i]=k.split('.');f[field][i]=v}
    else f[k]=v
    if(k==='recipe')f.start=''
    if(['template','parent','shift'].includes(k)){f.placed=false;f.place=''}
    if(k==='template'){f.parent='';f.prefix='';f.serial='';f.x='';f.z='';f.shift=''}
    if(['place','template','parent','shift','recipe','start'].includes(k)){f.assets=[];f.skills=[];f.parts=[]}
    if(k==='prior')f.recipient=''
    draw(true)
    root.querySelector(`[data-ua-field="${k}"]`)?.focus({preventScroll:true})
  }
  load()
}
