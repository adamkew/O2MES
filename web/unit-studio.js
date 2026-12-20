import {workspace} from './projects.js'
import {matchesPrefix} from './workbench-model.js'
import {spanOf,initialFields,checkSpan,defineUnit,editCall,loadInstance,proposeUnit} from './unit-model.js'
import {button,catalog,editor} from './unit-views.js'
import {unitHistory} from './unit-history.js'
import './unit-studio.css'

// The model only changes on explicit application of a complete proposal.
// A preview belongs to one undo position, one project generation and one case.
export function unitStudio(run,initial,modal,api,save,mode='model'){
  const writable=!!save,ir=run.status.ir,project=workspace(),generation=project.generation,scene=project.selected
  const [recipe,step]=initial?JSON.parse(initial):[]
  let model=run.model,current='',draft,tab='library',trial=null,partial=null,at='',filter={},busy=false,saving=false
  const undo=[],redo=[]
  let conflict=false
  const form=modal(writable?'制造单元设计器':'制造单元执行履历',`<section class="nu" aria-label="制造单元">
    <div class="nu-tools"></div><div class="nu-main"></div><div class="nu-bottom">${writable?button('preview','编译并预演','Play'):''}<span role="status"></span></div>
    </section>`,writable?'保存单元草稿':null,commit,true)
  const $=selector=>form.querySelector(selector),host=$('.nu'),main=$('.nu-main'),dialog=form.closest('dialog'),tools=$('.nu-tools'),submit=$('[type=submit]')
  const currentRun=()=>trial||(!undo.length?run:null)
  const dirty=()=>!!(undo.length||draft?.dirty)
  const problem=$('[data-problem],#problem')
  const valid=()=>host.isConnected&&(!dialog||dialog.open)
  const notice=(text='',error=false)=>{
    const area=$('[role=status]');area.textContent=text;area.classList.toggle('nu-warn',error)
  }
  function hint(){
    if(conflict)return '已锁定保存，请核对变更后刷新项目。'
    if(partial)return `履历停留在 ${at} ms。请在执行履历中返回期末复核。`
    if(draft?.span)return '未应用的输入不会保存。请先加入设计，或取消本次编辑。'
    if(!writable)return '只读快照。关闭后可切换日志。'
    if(trial){
      const s=trial.status,summary=`预演至 ${s.time_ms} ms，${s.seq} 条事件，${s.unit_executions.length} 次单元执行。`
      if(s.fulfilled)return summary+'已履约。'
      const short=s.orders.filter(o=>o.good<o.qty)
      return summary+'未全部履约。'+(short.length?'实收不足：'+short.slice(0,3).map(o=>`${o.id} ${o.good}/${o.qty}`).join('、')+(short.length>3?' 等':''):'请核对未完成工单。')
    }
    return undo.length?'变更仅在本地，保存前须重新编译并预演。':'只写入项目草稿，不发布到现场。单元不同于空间模板，执行时占用在制批位。'
  }
  function controls(){
    host.inert=busy
    host.setAttribute('aria-busy',String(busy))
    if(!writable)return
    submit.disabled=busy||conflict||!!draft||!!partial||!trial||!undo.length
    submit.textContent=saving?'正在保存…':trial&&!partial&&!trial.status.fulfilled?'保存未履约草稿':'保存单元草稿'
    $('[data-nu=preview]').disabled=busy||conflict||!!draft
    for(const b of form.querySelectorAll('[data-act=close]'))b.disabled=saving
  }
  function resetResult(){trial=null;partial=null;at='';filter={}}
  function draw(message='',error=false){
    const result=currentRun()
    const tabs=writable?`<div class="nu-row">${button('library',`单元库 (${model.unitDefinitions.length})`,'Boxes')}${button('design','组合与端口','Workflow')}${button('deploy','部署实例','Cpu',!draft?.span||!!draft.problem)}${button('history','执行履历','History',!!draft||!result)}</div>
      <div class="nu-row">${draft?button('cancel','取消编辑','X'):''}${button('undo','撤销','Undo2',!!draft||!undo.length)}${button('redo','重做','Redo2',!!draft||!redo.length)}</div>`:''
    const sample=tab==='history'&&result&&!['history','live'].includes(mode)&&!result.id
    tools.hidden=!tabs&&!sample
    tools.innerHTML=tabs+(sample?`<div class="nu-row nu-sample"><label>预演时点（ms）<input type="number" name="through" min="0" max="${result.status.time_ms}" value="${at===''?result.status.time_ms:at}"></label>${button('through','查看时点')}${button('end','返回期末','',!partial)}</div>`:'')
    for(const b of tools.querySelectorAll('[data-nu]'))if(['library','design','deploy','history'].includes(b.dataset.nu))b.setAttribute('aria-pressed',String(tab===b.dataset.nu))
    main.innerHTML=tab==='history'?unitHistory(partial||result,trial?'candidate':mode,filter,at):tab==='library'?catalog(model,current,undo):editor(model,ir,draft,tab==='deploy')
    main.scrollTop=0
    controls();notice(message||hint(),conflict||error||(!message&&!partial&&trial&&!trial.status.fulfilled))
  }
  function refresh(selector){
    const views=['.nu-main','.nu-left','.nu-map','.nu-right']
    const positions=views.map(x=>$(x)?.scrollTop||0)
    draw()
    views.forEach((x,i)=>{if($(x))$(x).scrollTop=positions[i]})
    $(selector)?.focus({preventScroll:true})
  }
  function newDraft(definition=''){
    draft={recipe:recipe||'',start:-1,end:-1,definition,dirty:false,reuse:''}
    tab='design'
    const i=model.recipes.find(r=>r.id===recipe)?.steps.findIndex(s=>s.id===step)
    if(i>=0&&!definition&&!model.unitCalls.some(x=>x.recipe===recipe&&x.links.some(l=>l.step===step)))selectStep(i)
    else draw()
  }
  const discard=()=>!draft?.dirty||confirm('放弃本次尚未加入设计的输入？已加入的变更仍会保留。')
  function clearSpan(){
    draft={recipe:draft.recipe,definition:draft.definition,start:-1,end:-1,reuse:'',dirty:false}
  }
  function selectStep(index){
    if(!discard())return
    if(draft.editing||tab!=='design')return
    const first=draft.start>=0&&draft.start===draft.end&&index>=draft.start?draft.start:index
    clearSpan();draft.start=first;draft.end=index
    try{
      const span=spanOf(model,draft.recipe,first,index),def=model.unitDefinitions.find(x=>x.id===draft.definition)
      draft.span=span;draft.fields=initialFields(span,def)
      if(def)checkSpan(def,span)
    }catch(e){draft.problem=e.message}
    draw(draft.problem,!!draft.problem)
    $(`.nu-left [data-pick-step="${index}"]`)?.focus({preventScroll:true})
    $(`.nu-left [data-pick-step="${index}"]`)?.scrollIntoView({block:'nearest'})
  }
  function deploy(){
    const def=model.unitDefinitions.find(x=>x.id===draft.definition)||defineUnit(model,draft.span,draft.fields)
    checkSpan(def,draft.span)
    draft.contract=def;tab='deploy';draw()
    if(matchMedia('(max-width:960px)').matches)$('.nu-right')?.scrollIntoView({block:'start'})
  }
  function apply(only){
    const change=proposeUnit(model,ir,draft,only)
    undo.push({...change,before:model});redo.length=0;model=change.model;current=change.definition
    draft=null;resetResult();tab='library';draw()
  }
  function restore(back){
    const change=(back?undo:redo).pop()
    if(!change)return
    ;(back?redo:undo).push(change)
    model=back?change.before:change.model
    current=model.unitDefinitions.find(x=>x.id===change.definition)?.id||model.unitDefinitions[0]?.id||''
    resetResult();tab='library';draw()
  }
  function assertProject(){
    if(conflict||workspace()!==project||generation!==project.generation||scene!==project.selected){
      conflict=true;controls();throw Error('项目草稿或场景已变化。请关闭设计器并刷新后重新核对。')
    }
  }
  async function preview(through){
    const snapshot=currentRun()
    busy=true;controls();notice(through==null?'正在编译工程并预演当前场景…':'正在校验时点与原生事件前缀…')
    try{
      if(through!=null){
        if(!Number.isInteger(through)||through<0||through>snapshot.status.time_ms)throw Error('请填写预演范围内的整数毫秒。')
        const response=await api('/api/preview',{source:snapshot.source,scenario:snapshot.scenario,through_ms:through})
        if(!valid())return
        if(response.scenario!==snapshot.scenario||!matchesPrefix(snapshot,response,through))throw Error(response.error||'时点结果与原记录不一致。')
        partial=response;at=through;filter={}
      }else{
        resetResult();assertProject()
        const compiled=await api('/api/compile',{model})
        if(!valid())return
        if(!compiled.ok)throw Error(compiled.error)
        const response=await api('/api/preview',{source:compiled.source,scenario:run.scenario})
        if(!valid())return
        if(!response.ok)throw Error(response.error)
        assertProject()
        if(response.source!==compiled.source||response.scenario!==run.scenario)throw Error('编译与预演的工程或场景不一致，请重试。')
        trial=response;tab='history'
      }
      draw()
    }catch(e){
      if(!valid())return
      if(through!=null)draw(`${e.message} 时点查询失败，仍显示上次核验的记录。`,true)
      else{tab='library';draw(e.message,true)}
    }finally{busy=false;if(valid())controls()}
  }
  function commit(){
    if(!writable||busy||draft||partial||!trial||!undo.length)return
    try{assertProject()}catch(e){return notice(e.message,true)}
    if(!trial.status.fulfilled&&!confirm('完整场景未全部履约。仍将这份工程保存为未履约草稿？不会发布。'))return
    saving=busy=true;controls();problem.textContent='';notice('正在核对草稿代次并保存…')
    save(trial.source,run.scenario)
  }
  form.hasEdits=dirty
  const cancel=e=>{if(saving){e.preventDefault();e.stopImmediatePropagation()}}
  dialog?.addEventListener('cancel',cancel,true)
  // A lost response is not proof of rejection. Read the generation from the
  // index, without replacing the workspace or adopting a concurrent draft.
  const errors=new MutationObserver(async()=>{
    if(!saving||!problem.textContent)return
    saving=false;controls();notice('正在核对项目草稿代次…')
    const index=await api('/api/projects')
    if(!valid())return
    const actual=index.projects?.find(p=>p.id===project.id)?.generation
    conflict=actual!==generation;busy=false;controls()
    if(conflict)problem.textContent=actual==null?'无法核实保存结果，请恢复连接后刷新项目。':'项目草稿代次已变化，请刷新后核对实际保存结果。'
    notice(conflict?'已保留本地输入，阻止覆盖项目草稿。':'保存失败，本地输入已保留。',true)
  })
  errors.observe(problem,{childList:true,subtree:true})
  const owner=dialog||form
  owner.addEventListener('close',()=>{errors.disconnect();dialog?.removeEventListener('cancel',cancel,true)},{once:true})
  form.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('input'))e.preventDefault()})
  host.oninput=e=>{
    if(!draft||!e.target.matches('input'))return
    const [key,i]=e.target.name.split('.')
    if(i!=null)draft.fields[key][i]=e.target.value
    else draft.fields[key]=e.target.value
    if(key==='output')$('[data-output]').textContent=e.target.value||'待命名'
    if(key==='stages'){
      const back=$(`[data-back="${i}"]`)
      if(back)back.textContent=e.target.value||'待命名'
    }
    if(key==='ports')draft.fields.parts[i]=''
    draft.dirty=true;resetResult();notice(hint())
  }
  host.onchange=e=>{
    const {name,value,dataset}=e.target
    if(dataset.filter){filter[dataset.filter]=value;filter.visit=null;refresh(`[data-filter="${dataset.filter}"]`);return}
    if(!draft||!e.target.matches('select'))return
    if(name==='recipe'||name==='definitionChoice'){
      if(!discard())return draw()
      const {start,end}=draft
      clearSpan()
      if(name==='recipe')draft.recipe=value
      else if(name==='definitionChoice'){
        draft.definition=value
        if(start>=0){draft.start=draft.end=start;return selectStep(end)}
      }
      return draw()
    }
    draft.dirty=true;resetResult();notice(hint())
    const f=draft.fields
    if(name==='reuse'){
      const inst=model.unitInstances.find(x=>x.id===value)
      draft.reuse=value
      draft.fields=inst?loadInstance(f,draft.contract,inst):{...f,assets:[],skills:[],place:'',limit:1,instance:''}
      return refresh('[name=reuse]')
    }
    if(name==='place'){
      f.place=value;f.assets=[];f.skills=[];return refresh('[name=place]')
    }
    const [key,i]=name.split('.')
    f[key][i]=value
  }
  host.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||busy||b.disabled)return
    const {nu,pickStep,definition,editCall:call,visit}=b.dataset
    try{
      if(visit){filter.visit=Number(visit);return refresh(`[data-visit="${visit}"]`)}
      if(nu==='through')return preview($('[name=through]').valueAsNumber)
      if(nu==='end'){partial=null;at='';filter={};return draw()}
      if(!writable)return
      if(pickStep!=null)return selectStep(Number(pickStep))
      if(definition!=null){current=model.unitDefinitions[Number(definition)].id;return refresh(`[data-definition="${definition}"]`)}
      if(call!=null){draft=editCall(model,model.unitCalls[Number(call)]);return deploy()}
      switch(nu){
        case 'cancel':case 'library':if(!discard())return;draft=null;tab='library';break
        case 'new':return newDraft()
        case 'reuseDef':return newDraft(current||model.unitDefinitions[0].id)
        case 'design':if(!draft)return newDraft();tab='design';break
        case 'clear':if(!discard())return;clearSpan();break
        case 'deploy':return deploy()
        case 'define':case 'apply':return apply(nu==='define')
        case 'undo':case 'redo':return restore(nu==='undo')
        case 'preview':return preview()
        case 'history':tab='history';break
      }
      draw()
    }catch(error){notice(error.message,true)}
  }
  if(!writable){tab='history';draw()}
  else if(model.unitDefinitions.length||!model.recipes.length)draw()
  else newDraft()
}
