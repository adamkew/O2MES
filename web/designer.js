import './designer.css'
import {esc, svg} from './ui.js'

const endpoint='/api/application'
const kinds={text:'文本',integer:'整数',enum:'枚举',ref:'关联实体',order:'生产工单'}
const comparisons=['=','!=','<','<=','>','>=']
const button=(op,label,icon='',attrs='')=>`<button type="button" data-app="${op}" ${attrs}>${icon?svg(icon):''}${esc(label)}</button>`
const input=(name,value,attrs='')=>`<input name="${name}" value="${esc(value)}" ${attrs}>`
const option=(value,current,text=value)=>`<option value="${esc(value)}" ${value===current?'selected':''}>${esc(text)}</option>`
const select=(name,current,items,attrs='',labels={})=>
  `<select name="${name}" ${attrs}>${items.map(v=>option(v,current,Object.hasOwn(labels,v)?labels[v]:v)).join('')}</select>`
const label=(caption,control)=>`<label>${esc(caption)}${control}</label>`
const flag=(name,caption,on)=>`<label class="ad-check"><input type="checkbox" name="${name}" ${on?'checked':''}>${caption}</label>`
const remove=(what,title,disabled=false)=>button('remove-'+what,'','Trash2',
  `class="ad-remove" aria-label="删除${title}" title="删除${title}" ${disabled?'disabled':''}`)
const heading=(title,op,add)=>`<div class="ad-heading"><strong>${title}</strong>${button('add-'+op,add,'Plus')}</div>`
const unique=(prefix,names)=>{
  let n=1
  while(names.includes(prefix+n)) n++
  return prefix+n
}
const newField=name=>({name,type:'text',required:true})
const newEntity=name=>({name,role:'操作员',states:['待处理'],fields:[newField('说明')],actions:[]})
const noCondition={field:'',op:'',value:''}
const list=s=>s.split(/[,，、\n]/).map(v=>v.trim()).filter(Boolean)
const numberAttrs='type="number" min="-2147483648" max="2147483647" step="1"'
const names=items=>items.map(x=>x.name)
const rolesAttr='list="app-roles" required'
const empty=text=>`<p class="ad-empty">${esc(text)}</p>`

function constraints(f,entities){
  switch(f.type){
    case 'integer':return label('最小值',input('min',f.min,numberAttrs+' placeholder="不限"'))+
      label('最大值',input('max',f.max,numberAttrs+' placeholder="不限"'))
    case 'enum':return label('选项（逗号分隔）',input('options',f.options.join('，'),'required'))
    case 'ref':return label('引用目标',select('ref',f.ref,names(entities),'required'))
    case 'order':return '<small>校验本项目的生产工单号</small>'
    default:return '<small>自由录入</small>'
  }
}
function fieldRow(f,i,entity,entities){
  return `<div class="ad-field" data-field="${i}">
    ${label('字段名称',input('name',f.name,'required'))}
    ${label('数据类型',select('type',f.type,Object.keys(kinds),'',kinds))}
    <div class="ad-limits">${constraints(f,entities)}</div>
    ${flag('required','必填',f.required)}${remove('field','字段',entity.fields.length===1)}
  </div>`
}
function stateRow(name,i,entity){
  const terminal=!entity.actions.some(a=>a.from===name)
  return `<div data-state="${i}" class="ad-state">
    ${label(!i?'初始状态':terminal?'终态':'中间状态',input('state',name,'required'))}
    ${i?button('initial','','ArrowLeft','title="设为初始状态" aria-label="设为初始状态"'):''}
    ${remove('state','状态',entity.states.length===1)}
  </div>`
}
function condition(a,entity){
  const f=entity.fields.find(f=>f.name===a.field)
  const op=select('op',a.op,f?.type==='integer'?comparisons:comparisons.slice(0,2),'aria-label="比较关系"')
  const value=f?.type==='enum'?select('value',a.value,f.options,'aria-label="比较值" required'):
    input('value',a.value,'aria-label="比较值" placeholder="比较值" required '+(f?.type==='integer'?numberAttrs:''))
  return `<div class="ad-condition">${select('field',a.field,['',...names(entity.fields)],'aria-label="条件字段"',{'':'无条件'})}
    ${f?op+value:''}</div>`
}
function actionRow(a,i,entity){
  return `<div data-action="${i}" class="ad-action">
    <div class="ad-transition">
      ${label('起始状态',select('from',a.from,entity.states))}
      ${svg('ArrowRight')}${label('动作名称',input('name',a.name,'required'))}
      ${svg('ArrowRight')}${label('目标状态',select('to',a.to,entity.states))}
      ${label('执行岗位',input('role',a.role,rolesAttr))}
      ${remove('action','动作')}
    </div>
    <div class="ad-guards">${condition(a,entity)}
      ${flag('reason','填写原因',a.reason)}${flag('independent','独立复核',a.independent)}
    </div>
  </div>`
}
function editor(entities,index,roles){
  const e=entities[index]
  const links=entities.map((x,i)=>`<button type="button" data-app="entity" data-index="${i}" aria-pressed="${i===index}">
    ${svg('Box')}<span><strong>${esc(x.name)}</strong><small>${x.fields.length} 个字段 · ${x.actions.length} 个动作</small></span></button>`).join('')
  return `<div class="ad-layout">
    <div class="ad-entities">${heading('业务实体','entity','新增')}${links}</div>
    <div class="ad-editor">
      <datalist id="app-roles">${roles.map(r=>option(r)).join('')}</datalist>
      <div class="ad-identity">
        ${label('实体名称',input('name',e.name,'id="app-entity-name" required'))}
        ${label('创建岗位',input('role',e.role,'id="app-entity-role" '+rolesAttr))}
        ${remove('entity','实体',entities.length===1)}
      </div>
      <section>${heading('字段与关系','field','添加字段')}
        ${e.fields.map((f,i)=>fieldRow(f,i,e,entities)).join('')}
      </section>
      <section>${heading('业务状态','state','添加状态')}
        <div class="ad-states">${e.states.map((s,i)=>stateRow(s,i,e)).join('')}</div>
      </section>
      <section>${heading('动作与条件','action','添加动作')}
        ${e.actions.map((a,i)=>actionRow(a,i,e)).join('')||empty('添加一个动作，指定岗位和可到达的目标状态。')}
        <small>所有状态都需从初始状态可达，并能到达终态。独立复核要求执行人与创建人不同。</small>
      </section>
    </div></div>`
}
function dataInput(f,records){
  const attrs=`data-input="${esc(f.name)}" ${f.required?'required':''}`
  const items=f.type==='ref'?records.filter(r=>r.entity===f.ref).map(r=>r.id):f.options
  let control
  if(items) control=select('entry','',['',...items],attrs,{'':items.length?'请选择':'暂无可关联记录'})
  else {
    const prompt=f.type==='order'?'本项目生产工单号':f.type==='integer'?
      [f.min!=null?'≥ '+f.min:'',f.max!=null?'≤ '+f.max:''].filter(Boolean).join('，')||'整数':''
    const bounds=f.type==='integer'?`type="number" step="1" min="${esc(f.min??-2147483648)}" max="${esc(f.max??2147483647)}"`:''
    control=input('entry','',`${attrs} ${bounds} placeholder="${esc(prompt)}"`)
  }
  return label(f.name+(f.type==='ref'?' · '+f.ref:'')+(f.required?' *':''),control)
}
function identity(record){
  return `<div class="ad-record-head"><strong>${esc(record.id)}</strong>
    <small>${esc(record.entity)} · 应用 v${esc(record.version)}${record.production?' · 生产 R'+esc(record.production):''} · 第 ${esc(record.revision)} 版</small><span>${esc(record.state)}</span></div>
    <dl>${Object.entries(record.data).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
}
function task(record,index,actions){
  const reason=actions.some(a=>a.reason)
  return `<div class="ad-task" data-record="${esc(record.id)}" data-index="${index}">
    ${identity(record)}
    <small>创建人 ${esc(record.actor)}${actions.some(a=>a.independent)?' · 独立复核需由其他人员执行':''}</small>
    ${label('处理原因'+(reason?'（按动作要求填写）':''),input('reason',''))}
    <div class="ad-buttons">${actions.map(a=>button('act',a.name,'ArrowRight',
      `data-task="${esc(a.name)}" title="转至 ${esc(a.to)}${a.reason?' · 须填写原因':''}${a.independent?' · 独立复核':''}"`)).join('')}</div>
  </div>`
}
function desk(app,role,actor,entity){
  const available=app.model.entities.filter(e=>e.role===role)
  const tasks=app.records.map((r,i)=>{
    const actions=r.actions.filter(a=>a.role===role)
    return actions.length?task(r,i,actions):''
  }).filter(Boolean)
  return `<div class="ad-session">
      ${label('当前岗位',select('role',role,app.roles,'id="app-role"'))}
      ${label('操作人员',input('actor',actor,'id="app-actor" required placeholder="输入人员标识"'))}
      <small>按已发布的规则生成表单与待办</small>
    </div>
    <div class="ad-work">
      <section class="ad-create"><strong>新建单据</strong>
        ${entity?`${label('业务实体',select('entity',entity.name,names(available),'id="app-new-entity"'))}
          ${label('单据编号 *',input('id','','id="app-id" required placeholder="输入唯一编号"'))}
          ${entity.fields.map(f=>dataInput(f,app.records)).join('')}
          ${button('create','创建单据','Plus','class="ad-primary"')}`:empty('当前岗位没有创建权限。')}
      </section>
      <section class="ad-tasks"><strong>岗位待办 · ${tasks.length}</strong>
        ${tasks.join('')||empty('当前岗位没有符合状态和条件的待办。')}
      </section>
    </div>`
}
function audit(app){
  return `<div class="ad-heading"><strong>${app.records.length} 张单据 · 最近 ${app.history.length} 条操作</strong>
    ${input('search','','id="app-find" type="search" aria-label="查找单据" placeholder="搜索单号或实体名称"')}</div>
    <div class="ad-audits">${app.records.map(r=>{
      const lines=app.history.filter(h=>h.entity===r.entity&&h.id===r.id)
      return `<section data-audit="${esc(r.id)}" data-entity="${esc(r.entity)}">${identity(r)}
        <ol>${lines.map(h=>`<li>
          <small>${esc(new Date(h.time_ms).toLocaleString('zh-CN',{hour12:false}))}</small>
          <span>${esc(h.role)} · ${esc(h.actor)}</span>
          <span>${esc(h.from||'新建')} → <b>${esc(h.action)}</b> → ${esc(h.to)}</span>
          <span>${esc(h.reason||'—')}</span></li>`).join('')}</ol>
          ${!lines.length?empty('本次返回的历史中没有该单据的操作。'):''}</section>`
    }).join('')||empty('创建单据后可查看版本、业务数据和操作履历。')}</div>`
}

// Keep unpublished edits separate from the active form definitions. An older
// record always carries its own server-computed actions, even after a release.
export async function designer(modal,fail,api,live=false){
  modal(live?'扩展单据':'业务应用设计与运行','<div id="app-designer" aria-busy="true">正在读取业务模型…</div>',null,null,true)
  const root=document.getElementById('app-designer')
  const find=q=>root.querySelector(q)
  const all=q=>[...root.querySelectorAll(q)]
  const dialog=root.closest('dialog')
  const scroll=root.closest('.modal-body')
  let app,draft,draftVersion,index=0,tab=live?'desk':'design',busy=false,dirty=false,role='',actor='',chosen=''
  const current=()=>draft.entities[index]
  const createEntity=()=>app.model.entities.find(e=>e.role===role&&e.name===chosen)||
    app.model.entities.find(e=>e.role===role)
  const notify=(text,error=false)=>{
    const el=find('.ad-notice')
    if(!el) return fail(text)
    el.textContent=text
    el.hidden=!text
    el.classList.toggle('ad-error',error)
  }
  function render(reset=false){
    const y=scroll.scrollTop
    const controls=[['design','模型设计','Layers'],['desk','扩展单据','ClipboardList'],['audit','操作审计','History']]
    const tabs=controls.filter(([key])=>!live||key!=='design')
      .map(([key,name,icon])=>button(key,name,icon,`aria-pressed="${tab===key}"`)).join('')
    root.innerHTML=`<div class="ad-bar"><div class="ad-tabs">${tabs}</div>
      <div class="ad-tools"><span id="app-version">已发布 v${esc(app.version)}</span>
        <small id="app-dirty" ${dirty?'':'hidden'}>草稿未发布</small>
        ${button('refresh','','RotateCcw','aria-label="重新载入" title="重新载入最新版本"')}
        ${tab==='design'?button('publish','发布模型','Save','class="ad-primary"'):''}
      </div></div>
      <div class="ad-notice" role="status" hidden></div>
      ${tab==='design'?editor(draft.entities,index,app.roles):tab==='desk'?desk(app,role,actor,createEntity()):audit(app)}`
    scroll.scrollTop=reset?0:y
  }
  async function request(body,message){
    if(busy)return
    busy=true
    root.inert=true
    root.setAttribute('aria-busy','true')
    try{
      const next=await api(endpoint,body)
      if(!root.isConnected||!dialog.open)return
      if(!next.ok)return notify(next.error||'操作失败，请核对数据后重试。',true)
      const reset=!body||body.operation==='design'
      if(reset||!dirty){
        draft=structuredClone(next.model)
        draftVersion=next.version
        index=Math.min(index,draft.entities.length-1)
        dirty=false
      }else if(draftVersion!==next.version){
        // Never rebase a local draft silently on another user's changes.
        message='业务操作已保存。模型版本有变化，发布前请重新载入并核对草稿。'
      }
      app=next
      if(!app.roles.includes(role))role=app.model.entities[0].role
      render(true)
      notify(message)
    }catch(e){
      if(root.isConnected&&dialog.open)notify(e.message,true)
    }finally{
      root.inert=false
      root.setAttribute('aria-busy','false')
      busy=false
    }
  }
  function mark(){
    dirty=true
    find('#app-dirty').hidden=false
    notify('')
  }
  function rename(selector,before,after){
    for(const el of all(selector)){
      for(const opt of el.options){
        if(opt.value===before)opt.textContent=opt.value=after
      }
    }
  }
  // A text editor may temporarily be empty while typing. Do not propagate
  // a blank name, which would turn a guard into the "no condition" option.
  const renaming=el=>el.matches('#app-entity-name,[data-field] [name=name],[name=state]')
  function renameInput(el,commit){
    const f=el.closest('[data-field]'),s=el.closest('[data-state]')
    const siblings=f?names(current().fields):s?current().states:names(draft.entities)
    const i=f?+f.dataset.field:s?+s.dataset.state:index
    // During typing, the intermediate name may belong to another field.
    // Never redirect that field's conditions or references on the next edit.
    const duplicate=siblings.some((name,j)=>j!==i&&name===el.value)
    if(!el.value.trim()||duplicate){
      if(commit){
        el.value=siblings[i]
        notify((duplicate?'名称重复':'名称不能为空')+'，已恢复原有名称。',true)
      }
      return
    }
    if(el.value!==siblings[i])update(el)
  }
  function update(el){
    const e=current(),name=el.name
    const field=el.closest('[data-field]'),state=el.closest('[data-state]'),action=el.closest('[data-action]')
    const value=el.type==='checkbox'?el.checked:el.value
    if(el.id==='app-entity-name'){
      for(const other of draft.entities){
        for(const f of other.fields)if(f.type==='ref'&&f.ref===e.name)f.ref=value
      }
      rename('[name=ref]',e.name,value)
      e.name=value
      find('.ad-entities [aria-pressed=true] strong').textContent=value
    }else if(el.id==='app-entity-role')e.role=value
    else if(state){
      const i=+state.dataset.state,old=e.states[i]
      for(const a of e.actions){
        if(a.from===old)a.from=value
        if(a.to===old)a.to=value
      }
      rename('[name=from],[name=to]',old,value)
      e.states[i]=value
    }else if(field){
      const i=+field.dataset.field,f=e.fields[i]
      if(name==='name'){
        for(const a of e.actions)if(a.field&&a.field===f.name)a.field=value
        if(f.name)rename('[name=field]',f.name,value)
        f.name=value
      }else if(name==='type'){
        const next={name:f.name,type:value,required:f.required}
        if(value==='ref')next.ref=(draft.entities.find(x=>x!==e)||e).name
        if(value==='enum')next.options=['A','B']
        e.fields[i]=next
        for(const a of e.actions){
          if(a.field===f.name){
            a.op='='
            a.value=value==='integer'?0:next.options?.[0]??''
          }
        }
        render()
      }else if(name==='min'||name==='max'){
        if(value==='')delete f[name]
        else f[name]=Number(value)
      }else if(name==='options'){
        f.options=list(value)
        e.actions.forEach((a,j)=>{
          if(a.field!==f.name)return
          if(!f.options.includes(a.value))a.value=f.options[0]??''
          find(`[data-action="${j}"] .ad-condition`).outerHTML=condition(a,e)
        })
      }else f[name]=value
    }else if(action){
      const a=e.actions[+action.dataset.action]
      if(name==='field'){
        const f=e.fields.find(f=>f.name===value)
        Object.assign(a,f?{field:value,op:'=',value:f.type==='integer'?0:f.options?.[0]??''}:noCondition)
        action.querySelector('.ad-condition').outerHTML=condition(a,e)
      }else{
        a[name]=el.type==='number'&&value!==''?Number(value):value
        if(name==='from')render()
      }
    }else return
    mark()
  }

  function edit(op,btn){
    const entities=draft.entities,e=current()
    let focus
    switch(op){
      case 'entity':index=+btn.dataset.index;render(true);return
      case 'add-entity':
        index=entities.push(newEntity(unique('新实体',names(entities))))-1
        focus='#app-entity-name'
        break
      case 'remove-entity':
        if(entities.some(x=>x!==e&&x.fields.some(f=>f.type==='ref'&&f.ref===e.name)))
          return notify('其他实体仍引用此实体，请先调整关联字段。',true)
        entities.splice(index,1)
        index=Math.min(index,entities.length-1)
        break
      case 'add-field':
        e.fields.push(newField(unique('字段',names(e.fields))))
        focus=`[data-field="${e.fields.length-1}"] [name=name]`
        break
      case 'remove-field':{
        const i=+btn.closest('[data-field]').dataset.field
        if(e.actions.some(a=>a.field===e.fields[i].name))return notify('请先移除引用该字段的动作条件。',true)
        e.fields.splice(i,1)
        break
      }
      case 'add-state':
        e.states.push(unique('状态',e.states))
        focus=`[data-state="${e.states.length-1}"] input`
        break
      case 'initial':case 'remove-state':{
        const i=+btn.closest('[data-state]').dataset.state
        if(op==='remove-state'&&e.actions.some(a=>[a.from,a.to].includes(e.states[i])))
          return notify('请先调整以此状态为起点或终点的动作。',true)
        const [name]=e.states.splice(i,1)
        if(op==='initial')e.states.unshift(name)
        break
      }
      case 'add-action':
        if(e.states.length===1)e.states.push(unique('状态',e.states))
        e.actions.push({name:unique('动作',names(e.actions)),role:'质检员',from:e.states[0],to:e.states.at(-1),
          reason:false,independent:false,...noCondition})
        focus=`[data-action="${e.actions.length-1}"] [name=name]`
        break
      case 'remove-action':e.actions.splice(+btn.closest('[data-action]').dataset.action,1);break
      default:return
    }
    mark()
    render(op==='add-entity')
    if(focus){
      find(focus).focus()
      find(focus).select()
    }
  }
  function valid(selector){
    return all(selector).every(el=>el.reportValidity())
  }
  function create(){
    const e=createEntity()
    if(!valid('.ad-create input,.ad-create select'))return
    const data=Object.create(null)
    for(const el of all('[data-input]')){
      const name=el.dataset.input,value=el.value.trim()
      if(value!=='')data[name]=el.type==='number'?Number(value):value
    }
    const id=find('#app-id').value.trim()
    return request({operation:'create',expected:app.version,entity:e.name,id,data,actor:actor.trim(),role},
      '单据 '+id+' 已创建，可在操作审计中查看。')
  }
  function act(btn){
    const row=btn.closest('[data-record]'),record=app.records[+row.dataset.index]
    const action=record.actions.find(a=>a.role===role&&a.name===btn.dataset.task)
    const input=row.querySelector('[name=reason]'),reason=input.value.trim()
    if(action.independent&&actor.trim()===record.actor)return notify('独立复核需要由创建人以外的人员执行。',true)
    if(action.reason&&!reason){
      input.focus()
      return notify('请填写处理原因。',true)
    }
    const {entity,id,revision}=record
    return request({operation:'act',entity,id,revision,actor:actor.trim(),role,action:action.name,reason},
      id+' 已执行「'+action.name+'」，当前状态为'+action.to+'。')
  }
  root.addEventListener('input',({target:el})=>{
    if(el.id==='app-actor')actor=el.value
    else if(el.id==='app-find'){
      const q=el.value.trim().toLowerCase()
      for(const item of all('[data-audit]')){
        item.hidden=![item.dataset.audit,item.dataset.entity].some(s=>s.toLowerCase().includes(q))
      }
    }else if(tab==='design'&&el.matches('input')){
      if(renaming(el))renameInput(el,false)
      else update(el)
    }
  })
  root.addEventListener('change',({target:el})=>{
    if(el.id==='app-role'){ role=el.value;chosen='';render() }
    else if(el.id==='app-new-entity'){chosen=el.value;render()}
    else if(tab==='design'&&(el.matches('select')||renaming(el))){
      if(renaming(el))renameInput(el,true)
      else update(el)
    }
  })
  root.addEventListener('click',({target})=>{
    const btn=target.closest('button[data-app]')
    if(!btn||busy)return
    const op=btn.dataset.app
    if(live&&['design','publish'].includes(op))return
    if(['design','desk','audit'].includes(op)){
      if(tab!==op){tab=op;render(true)}
    }else if(op==='refresh'){
      if(!dirty||confirm('重新载入将放弃本次未发布的模型修改。继续吗？'))request(undefined,'已载入最新版本。')
    }else if(op==='publish'){
      if(valid('.ad-editor input,.ad-editor select'))
        request({operation:'design',expected:draftVersion,model:draft},'模型已发布，岗位表单和待办规则已更新。')
    }else if(op==='create'||op==='act'){
      if(!actor.trim()){
        find('#app-actor').focus()
        return notify('请填写操作人员。',true)
      }
      if(op==='create')create()
      else act(btn)
    }else edit(op,btn)
  })
  await request(undefined,'')
}
