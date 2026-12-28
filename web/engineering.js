import {$,esc,svg,seconds} from './ui.js'
import {selection,selectOperation} from './selection.js'
import {schemaView} from './modeling.js'
import {hierarchy} from './hierarchy.js'
import './engineering.css'
import {diagnosticPath} from './compile-diagnostic.js'
import {languageClient} from './language-client.js'

const options=(items,current)=>items.map(row=>{
  const [key,name]=Array.isArray(row)?row:[row,row]
  return `<option value="${esc(key)}" ${String(key)===String(current)?'selected':''}>${esc(name)}</option>`
}).join('')
const menu=(name,title,items,current)=>`<label>${esc(title)}<select name="${name}">${options(items,current)}</select></label>`
const btn=(key,label,icon='Plus')=>`<button class="btn" type="button" data-edit="${key}">${svg(icon)}${esc(label)}</button>`
const intro=(title,desc)=>`<div class="eng-intro"><b>${esc(title)}</b><p>${esc(desc)}</p></div>`
const decimal=(name,label,v,min=0.001)=>`<label>${esc(label)}<input type="number" name="${name}" required min="${min}" step=".001" max="2147483.647" value="${v}"></label>`
const kinds={part:['物料','parts'],asset:['资源','assets'],recipe:['工艺版本','recipes'],place:['位置','places']}
const typeLabels={text:'文本',integer:'整数',boolean:'是 / 否'}
const pick=(obj)=>Object.entries(obj).map(([key,title])=>[key,Array.isArray(title)?title[0]:title])
const data=form=>Object.fromEntries(new FormData(form))

// A field definition and all its values are one model edit. Changing a
// definition cannot leave the saved draft with a dangling owner.
function attributeForm(model,index,modal,apply){
  const current=model.attributes[index]
  const item=current||{id:'',label:'',scope:'part',datatype:'text',required:'optional',entries:[]}
  const form=modal(current?'编辑项目字段':'添加项目字段',intro('定义车间需要记录的信息','例如给物料增加图纸号，或为设备记录最大转速。必填字段需要为所有适用对象填写值。')+
    `<div class="eng-grid">
    <label>字段名称<input required name="fieldLabel" maxlength="100" placeholder="例如 图纸号" value="${esc(item.label)}"></label>
    <label>字段代码<input required name="fieldKey" maxlength="100" placeholder="例如 drawing" value="${esc(item.id)}"></label>
    ${menu('scope','适用对象',pick(kinds),item.scope)}${menu('datatype','数据类型',pick(typeLabels),item.datatype)}
    ${menu('requiredMode','填写要求',[['optional','选填'],['required','必填']],item.required)}
    </div><div id="attribute-values" class="eng-grid"></div>`,
    '校验并保存草稿',d=>{
      const id=d.fieldKey.trim()
      if(model.attributes.some((a,i)=>i!==index&&a.id===id))return $('problem').textContent='该代码已使用，请更换字段代码'
      const entries=model[kinds[d.scope][1]].flatMap((x,i)=>d['value'+i].trim()?[{owner:x.id,value:d['value'+i].trim()}]:[])
      const proposal=structuredClone(model)
      proposal.attributes[index]={id,label:d.fieldLabel.trim(),scope:d.scope,datatype:d.datatype,required:d.requiredMode,entries}
      apply(proposal)
    },true)
  const values=new Map(item.entries.map(e=>[item.scope+'/'+e.owner,e.value]))
  let prior=[]
  function redraw(){
    const d=data(form)
    prior.forEach((key,i)=>values.set(key,d['value'+i]))
    const list=model[kinds[d.scope][1]]
    prior=list.map(x=>d.scope+'/'+x.id)
    $('attribute-values').innerHTML=list.map((x,i)=>{
      const value=values.get(prior[i])??'',required=d.requiredMode==='required'?'required':''
      const input=d.datatype==='boolean'
        ?`<select name="value${i}" ${required}>${options([['','未设置'],['true','是'],['false','否']],value)}</select>`
        :`<input name="value${i}" ${required} ${d.datatype==='integer'?'type="number" step="1"':'maxlength="100"'} value="${esc(value)}">`
      return `<label>${esc(x.id)} ${esc(x.label||'')}${input}</label>`
    }).join('')
  }
  for(const k of ['scope','datatype','requiredMode'])form.elements[k].onchange=redraw
  redraw()
}

// Walk the actual schema, including nested rules. The compiler still checks
// typed references, local recipe scopes and downstream business conditions.
export function schemaEditor(run,modal,apply,committed){
  const model=structuredClone(run.model),defs=run.schema.entities
  const records=new Map(defs.map(e=>[e.id,[]])),paths=model.parts&&hierarchy(model)
  function collect(e,obj,path,recipe,address=[]){
    if(e.id==='recipe'||e.id==='route')recipe=obj
    const name=e.id==='applies'?[obj.standard,obj.part,obj.recipe==='-'?'全部路线（含新增）':obj.recipe,obj.step].join(' / ')
      :paths?.trail[e.id]?.(obj.id)??obj[e.fields[0]?.key]??e.label
    records.get(e.id).push({obj,path:[...path,name].join(' / '),recipe,address})
    for(const c of e.children){
      const spec=defs.find(t=>t.id===c.entity),first=spec.fields[0]
      obj[c.key].forEach((child,i)=>collect(spec,child,[...path,name],recipe,
        [...address,[spec.id,first?.type==='id'?child[first.key]:i+1]]))
    }
  }
  collect(defs[0],model,[])
  const used=defs.filter(e=>records.get(e.id).length&&e.fields.length&&!e.id.startsWith('attribute'))
  const home=()=>{
    const custom=model.attributes?`<div class="eng-heading"><b>项目扩展字段</b>${btn('add','添加字段')}</div>
      <div class="eng-list">${model.attributes.map((x,i)=>`<div><span><b>${esc(x.label)}</b> · ${kinds[x.scope][0]} · ${typeLabels[x.datatype]} · ${x.required==='required'?'必填':'选填'} · 已填 ${x.entries.length} 项</span>
        ${btn('edit-'+i,'编辑','SquarePen')}${btn('remove-'+i,'移除','Trash2')}</div>`).join('')||'<p>例如为物料增加图纸号。字段、类型和填写要求随当前项目保存。</p>'}</div>`:''
    const form=modal('元模型 · 字段与对象',intro('定义项目字段，维护对象数据','选择对象可直接改值，修改经内核检查后写入项目草稿。内置类型由各项目共用，下方可查阅定义和引用。')+
      custom+`<div class="eng-grid">${menu('objectType','对象类型',used.map(e=>[e.id,e.label+' · '+records.get(e.id).length+' 项']),model.parts?'op':'step')}
        <label>选择对象<select name="objectIndex"></select></label></div>
        <div role="status" id="edit-count"></div><div class="eng-grid" id="object-values"></div>
        ${committed?'<button type="button" class="btn" data-linked>关联预审</button><p data-linked-result role="status"></p>':''}
        <div class="eng-heading"><b>内置类型参考</b><input type="search" id="schema-filter" placeholder="查找名称或字段" aria-label="查找名称或字段"></div>`+schemaView(run),
      '校验并保存草稿',d=>{
        if(!capture())return
        apply(snapshot(true))
      },true)
    const {objectType,objectIndex}=form.elements
    const edits=new Map()
    let row,entity,index
    function snapshot(select=false){
      const backups=[]
      for(const [r,values] of edits){backups.push([r.obj,{...r.obj}]);Object.assign(r.obj,values)}
      try{
        if(select&&entity.id==='op')selectOperation(row.recipe,row.obj)
        return structuredClone(model)
      }finally{for(const [obj,prior] of backups)Object.assign(obj,prior)}
    }
    if(committed){
      const client=languageClient(run,form),button=form.querySelector('[data-linked]'),out=form.querySelector('[data-linked-result]')
      let review=null
      form.addEventListener('input',()=>{review=null;button.textContent='关联预审';out.textContent=''})
      button.onclick=async()=>{
        if(!capture()||!client.current())return
        form.inert=true
        try{
          if(review){
            const saved=await client.save(review)
            edits.clear();committed(saved);return
          }
          if(!edits.size)throw Error('请先修改对象字段。')
          const list=await client.call('catalog')
          if(!list.ok)throw Error(list.error)
          const ids=new Map(list.objects.map(o=>[JSON.stringify(o.path),o.objectId]))
          // Only explicit edits against original rows, never a diff inferred
          // from the final values. The server checks the entire JSON result.
          const left=[]
          for(const [r,values] of edits){
            const uid=ids.get(JSON.stringify(r.address))
            if(!uid)throw Error('未找到原工程对象，请核对草稿。')
            for(const [field,after] of Object.entries(values))left.push({uid,field,before:r.obj[field],after})
          }
          const data={left,model:snapshot()},action='editor-preview',preview=await client.call(action,data)
          if(!client.current())return
          if(!preview.ok)throw Error(preview.error)
          if(!preview.valid)throw Error(preview.diagnostics.map(d=>d.message).join('；'))
          out.textContent=preview.diff.map(d=>`${d.path.map(x=>x[1]).join(' / ')} ${d.field}：${d.before} → ${d.after}`).concat(
            [...preview.analysis.findings,...preview.warnings,...preview.diagnostics].map(d=>d.message||d.code)).join('；')
          review={action,data,preview};button.textContent='确认关联保存草稿'
        }catch(e){out.textContent=e.message}
        finally{form.inert=false}
      }
    }
    function capture(){
      if(!row)return true
      const input=$('object-values').querySelector(':invalid')
      if(input){
        objectType.value=entity.id
        objectIndex.value=index
        input.reportValidity()
        return false
      }
      const values={}
      for(const f of entity.fields){
        const control=form.elements.namedItem('obj-'+f.key)
        if(!control)continue
        const v=f.type==='integer'?Number(control.value):control.value.trim()
        if(v!==row.obj[f.key])values[f.key]=v
      }
      if(Object.keys(values).length)edits.set(row,values)
      else edits.delete(row)
      $('edit-count').textContent=edits.size?'已保留 '+edits.size+' 个对象的改动 · 保存时一起校验':'修改仅写入草稿'
      return true
    }
    form.hasEdits=()=>!capture()||edits.size>0
    $('object-values').oninput=()=>{if(!$('object-values').querySelector(':invalid'))capture()}
    function editRow(){
      const e=used.find(x=>x.id===objectType.value)
      entity=e
      index=objectIndex.value
      row=records.get(e.id)[+index]
      const obj={...row.obj,...edits.get(row)},recipe=row.recipe
      $('object-values').innerHTML=e.fields.map(f=>{
        const k='obj-'+f.key,v=obj[f.key]
        if(f.type==='ref'){
          const choices=new Map(f.targets.flatMap(t=>records.get(t).filter(x=>!recipe||!x.recipe||x.recipe===recipe).map(x=>[x.obj.id,x.path])))
          for(const id of [...f.constants,v])if(!choices.has(id))choices.set(id,id)
          return menu(k,f.label,[...choices],v)
        }
        return `<label>${esc(f.label)}${f.key==='cycle'&&!f.label.includes('毫秒')?'（毫秒）':''}<input name="${k}" required value="${esc(v)}" ${f.type==='integer'?`type="number" min="${f.min}" max="${f.max}" step="1"`:'maxlength="100"'}></label>`
      }).join('')
    }
    objectIndex.onchange=()=>{if(capture())editRow()}
    objectType.onchange=()=>{
      if(!capture())return
      const items=records.get(objectType.value)
      const selected=objectType.value==='op'?selection(model):null
      objectIndex.innerHTML=options(items.map((x,i)=>[i,x.path]),Math.max(0,items.findIndex(x=>x.obj===selected?.op)))
      editRow()
    }
    objectType.onchange()
    form.diagnosticLocator=diagnostic=>{
      const pending=new Map([...edits].map(([entry,values])=>[entry.obj,values]))
      const path=diagnosticPath(model,diagnostic,(obj,key)=>pending.get(obj)?.[key]??obj[key])
      if(!path)return null
      const type=diagnostic.path.at(-1).entity
      const target=records.get(type)?.findIndex(item=>item.obj===path.at(-1))
      if(!(target>=0)||!used.some(e=>e.id===type&&e.fields.some(f=>f.key===diagnostic.field)))return null
      return ()=>{
        if(!capture())return
        objectType.value=type
        objectIndex.innerHTML=options(records.get(type).map((x,i)=>[i,x.path]),target)
        editRow()
        form.elements.namedItem('obj-'+diagnostic.field)?.focus()
      }
    }
    $('schema-filter').oninput=e=>{
      const needle=e.target.value.toLowerCase().trim()
      for(const node of form.querySelectorAll('.entity-grid section'))node.hidden=!node.textContent.toLowerCase().includes(needle)
    }
    form.onclick=e=>{
      const action=e.target.closest('[data-edit]')?.dataset.edit
      if(!action)return
      if(form.hasEdits())return $('problem').textContent='请先保存对象改动，再编辑项目字段。'
      const [key,num]=action.split('-'),i=Number(num)
      if(key==='remove'){
        const item=model.attributes[i]
        return modal('移除项目字段',`<p>将从草稿中移除「${esc(item.label)}」和 ${item.entries.length} 条字段值。保存后可在建模页撤销。</p>`,
          '移除并保存',()=>{const next=structuredClone(model);next.attributes.splice(i,1);apply(next)})
      }
      attributeForm(model,key==='add'?model.attributes.length:i,modal,apply)
    }
  }
  home()
}

export function ruleFields(recipe,i,locations){
  const op=recipe.steps[i],forward=recipe.steps.slice(i+1).filter(x=>x.kind!=='first'&&!x.choices.length)
  const available=op.kind!=='first'&&!op.choices.length&&forward.length
  const targets=forward.map(x=>x.id)
  const device=op.devices?.[0]
  const waits=op.waitLimits,locks=op.dedications
  const summary=[...waits.map(w=>`${w.target} 在 ${seconds(w.maxMs)} 秒内开工，逾期${w.policy==='hold'?'暂停':'提醒'}`),
    ...locks.map(w=>'回到原机执行 '+w.target)]
  return `<details class="eng-rules"><summary>${svg('SlidersHorizontal')}${available?'节拍与跨工序规则':'工序节拍'} · ${seconds(op.cycle)} 秒${summary.length?'　'+esc(summary.join(' · ')):''}</summary>
    <div class="eng-grid">${decimal('cycle'+i,'节拍（秒）',seconds(op.cycle))}
    ${decimal('setup'+i,'准备时间（秒）',seconds(op.setup),0)}</div>
    ${device?`<p>设备回执 · 单件开工和完成均需工件号。搬运和上架还需确认交付位置及数量。</p>
      <div class="eng-grid">
      ${menu('action'+i,'作业类型',[['process','加工或检测'],['transfer','搬运'],['putaway','上架']],device.action)}
      ${menu('origin'+i,'取料位置',locations,device.origin)}
      ${menu('destination'+i,'交付位置',locations,device.destination)}
      <label>结果特性或数量<input required name="metric${i}" maxlength="100" value="${esc(device.metric)}"></label>
      <label>单位<input required name="unit${i}" maxlength="100" value="${esc(device.unit)}"></label>
      ${menu('reconnect'+i,'失联接管',[['manual','调度员复核'],['verified','凭设备实证自动接管']],device.reconnect)}
      ${menu('discrepancy'+i,'证据异常处置',[['hold','保持锁定'],['onsite','现场扫码与调度复核']],device.discrepancy)}</div>
      <p>自动接管限于同一次派工、同一实物和同一工件。离线完工后仍需现场报工。</p>`:''}
    ${available?`<p>从本工序合格报工起计时，直到目标工序实际开工。搬运、排队和等待接单都计入等待。</p>
    ${[...waits,{}].map((w,n)=>`<div class="eng-grid wait-row">
      ${menu('wait'+i+'-'+n,'最迟开工工序',[['','不限制'],...targets],w.target)}
      ${decimal('max'+i+'-'+n,'最长等待（秒）',seconds(w.maxMs??60000))}
      ${menu('policy'+i+'-'+n,'超过期限时',[['hold','暂停，等待复核'],['warn','提醒并继续']],w.policy)}</div>`).join('')}
    <div class="eng-grid">${[...locks,{}].map((w,n)=>menu('pin'+i+'-'+n,'专机继承',[['','不指定'],...targets.map(t=>[t,t+' · 沿用本次主设备'])],w.target)).join('')}</div>
    <p>目标工序必须能使用本工序的主设备。原机离线时等待恢复，其他空闲设备不能代替。</p>`:''}</details>`
}
export function collectRules(op,i,d){
  op.cycle=Math.round(+d['cycle'+i]*1000)
  op.setup=Math.round(+d['setup'+i]*1000)
  if(op.devices?.length&&d['action'+i])for(const key of ['action','origin','destination','metric','unit','reconnect','discrepancy'])op.devices[0][key]=d[key+i].trim()
  if(d['wait'+i+'-0']===undefined)return
  op.waitLimits=[...op.waitLimits,{}].flatMap((_,n)=>{
    const key=i+'-'+n,target=d['wait'+key]
    return target?[{target,maxMs:Math.round(+d['max'+key]*1000),policy:d['policy'+key]}]:[]
  })
  op.dedications=[...op.dedications,{}].flatMap((_,n)=>d['pin'+i+'-'+n]?[{target:d['pin'+i+'-'+n]}]:[])
}

const outcomes={
  'wait-limit':'超出允许等待时间，需复核放行',dedication:'目标工位与原机不一致',material:'原料不足，请检查到料',
  'unit-capacity':'等待单元批位',offline:'设备还未恢复',busy:'资源占用中',qualification:'等待有效资质',shift:'等待开班',choice:'待决定是否执行',
  load:'未达到组批条件',first:'等待首件放行',hold:'作业已挂起',quarantine:'等待解除隔离',carrier:'等待搬运车辆'
}
export function explain(lot){
  const expired=lot.constraints?.find(e=>e.status==='expired'&&e.policy==='hold'&&e.target===lot.step)
  return expired?`从${expired.source}到${expired.target}已超时，等待复核${lot.required_machine?'，需用 '+lot.required_machine:''}`:
    `${outcomes[lot.reason]||'等待工序回执'}${lot.detail?' · '+lot.detail:''}${lot.required_machine?' · 指定 '+lot.required_machine:''}`
}
const count=(r,kind)=>r.events.filter(x=>x.event[0]===kind).length
function summary(run,title){
  const s=run.status
  const blocked=s.wip.filter(l=>l.reason).slice(0,4)
  return `<article><b>${esc(title)}</b><strong>${s.fulfilled?'已履约':'未履约'}</strong>
    <p>订单入库 ${s.orders.reduce((n,x)=>n+x.good,0)} / ${s.orders.reduce((n,x)=>n+x.qty,0)}　·　在制 ${s.wip.length} 批</p>
    <p>仿真至 ${seconds(s.time_ms)} 秒　·　超期 ${count(run,'wait-expired')} 次</p>
    ${blocked.map(l=>`<p class="warn">${esc(l.id+' · '+l.step+' · '+explain(l))}</p>`).join('')}
    ${s.runs.filter(x=>['unknown','pending','inspecting'].includes(x.state)).slice(0,3).map(x=>`<p class="warn">${esc(x.step)} · ${{unknown:'回执失联，需核实',pending:'等待恢复审批',inspecting:'等待实测结果'}[x.state]}</p>`).join('')}
    </article>`
}
const taskNames={'unit-entered':'单元准入','unit-assigned':'单元关联派工','unit-exited':'单元出站',accepted:'接单',started:'开工',dispatched:'派工',reported:'报工',fault:'停机',restored:'复机',waiting:'等待',
  'wait-opened':'开始计时','wait-expired':'超出等待期限','visit-unit':'逐件回执','unit-evidence':'单件证据','work-completed':'加工完成',
  'machine-bound':'确定专机','machine-match':'原机开工','wait-met':'按期开工','resource-claimed':'占用设备','visit-opened':'工序开工'}
function firstChange(a,b){
  const i=Array.from({length:Math.max(a.length,b.length)},(_,i)=>i).find(i=>a[i]?.time_ms!==b[i]?.time_ms||
    JSON.stringify(a[i]?.event)!==JSON.stringify(b[i]?.event))
  function label(x){
    if(x){
      const [kind,lot,from,to,id,value]=x.event
      const when=seconds(x.time_ms)+' 秒 · '+lot
      if(kind==='wait-opened')return when+' '+from+' → '+to+'，最晚第 '+seconds(value)+' 秒开工'
      if(kind==='dispatched')return when+' 派工 '+to+' 至 '+id+'，耗时 '+seconds(value)+' 秒'
    }
    return !x?'无后续事件':seconds(x.time_ms)+' 秒 · '+(taskNames[x.event[0]]||'执行状态变化')+' '+x.event.slice(1).filter(v=>typeof v==='string'&&v&&!v.startsWith('@obs')&&!v.startsWith('@visit')).slice(0,2).join(' ')
  }
  return i===undefined?'两次运行的事件和时刻一致':`首个变化在第 ${i+1} 条记录。原方案为 ${label(a[i])}，实验方案为 ${label(b[i])}。`
}
export function experiment(run,modal,api,apply,saveScenario,inventory,outputUnit){
  const {model}=run
  const operations=model.recipes.flatMap(r=>r.steps.map(o=>[r,o]))
  const machines=model.assets.filter(a=>model.pools.some(p=>p.id===a.pool&&p.kind==='machine'))
  const limits=operations.flatMap(([r,o])=>o.waitLimits.map(w=>[r,o,w]))
  const choices=[...(machines.length?[['outage','模拟设备停机']]:[]),['cycle','调整工序节拍'],...(limits.length?[['limit','调整等待期限']]:[])]
  const form=modal('验证实验 · 对照运行',intro('同一批订单，改变一个条件','先选择要验证的变化和通过标准。两次运行的结果会并排显示，只有点击保存才修改项目。')+
    `<div class="eng-grid">${menu('factor','实验条件',choices)}${menu('criterion','通过标准',[['complete','所有订单履约'],['time','履约且没有等待超期'],['same','履约且不晚于原方案']])}</div>
    <div id="trial-design" class="eng-grid"></div>
    <div class="eng-heading">${btn('run','运行实验','Play')}<small>仅在仿真环境运行</small></div>
    <div id="trial-result" aria-live="polite"></div>
    <div id="factory-check">正在检查当前草稿…</div>`,null,null,true)
  const design=$('trial-design'),report=$('trial-result'),check=$('factory-check')
  const execute=form.querySelector('[data-edit=run]')
  let generation=0
  function reset(){
    generation++
    report.replaceChildren()
    $('problem').textContent=''
  }
  function build(){
    reset()
    const what=form.elements.factor.value
    if(what==='outage'){
      design.innerHTML=menu('machine','停机设备',machines.map(x=>x.id))+
        decimal('start','从第几秒停机',7,0)+decimal('duration','停机秒数',16)
      return
    }
    const list=what==='cycle'?operations:limits
    design.innerHTML=menu('operation','工艺和工序',list.map(([r,o,w],i)=>[i,r.id+' · '+o.id+(w?' → '+w.target:'')]))+
      decimal('value',what==='cycle'?'新节拍（秒）':'新期限（秒）',1)
    const update=()=>{
      const [,op,w]=list[+form.elements.operation.value]
      const value=seconds(w?w.maxMs:op.cycle)
      form.elements.value.value=Math.max(.001,+(value*1.5).toFixed(3))
      form.elements.value.title='当前为 '+value+' 秒'
      form.elements.value.parentNode.firstChild.textContent=(w?'新期限':'新节拍')+'（当前 '+value+' 秒）'
    }
    form.elements.operation.onchange=update
    update()
  }
  form.elements.factor.onchange=build
  form.oninput=e=>{if(!report.contains(e.target))reset()}
  build()
  api('/api/validate',{source:run.source,scenario:run.scenario}).then(result=>{
    if(!check.isConnected)return
    if(!result.ok){check.textContent=result.error;return}
    const c=result.candidate
    const received=outputUnit?`成品入库 ${c.serial} ${esc(outputUnit)}`:`交付批次 ${run.status.trace.length} 批`
    check.innerHTML=`<div class="eng-intro"><b class="diagnosis ${c.publishable?'':'warning'}">当前草稿 · ${c.publishable?'通过发布检查':'仍有待处理事项'}</b>
      <p>已核验 ${c.verification.checked} 次派工　·　${received}　·　在制 ${c.open} 批　·　离线 ${c.offline.length} 项　·　隔离 ${c.held.length} 项</p>
      <details><summary>物料平衡及发布依据</summary>${inventory}<button type="button" class="btn" data-act="factory-compare">基线对照</button></details></div>`
  })
  execute.onclick=async()=>{
    reset()
    if(!form.reportValidity())return
    const request=generation,d=data(form),next=structuredClone(model),payload={source:run.source,scenario:run.scenario}
    const current=()=>form.isConnected&&generation===request
    execute.disabled=true
    execute.textContent='正在运行…'
    try{
      if(d.factor==='outage'){
        payload.outage={asset:d.machine,start:Math.round(+d.start*1000),duration:Math.round(+d.duration*1000)}
      }else{
        const [recipe,op,w]=(d.factor==='cycle'?operations:limits)[+d.operation]
        const target=next.recipes.find(r=>r.id===recipe.id).steps.find(o=>o.id===op.id)
        if(w)target.waitLimits.find(x=>x.target===w.target).maxMs=Math.round(+d.value*1000)
        else target.cycle=Math.round(+d.value*1000)
        const res=await api('/api/compile',{model:next})
        if(!res.ok)throw Error(res.error)
        payload.source=res.source
      }
      const trial=await api('/api/preview',payload)
      if(!current())return
      if(!trial.ok)throw Error(trial.error)
      const finish=s=>Math.max(0,...s.orders.map(o=>o.closed||0))
      const success=trial.status.fulfilled&&(d.criterion==='complete'||(d.criterion==='time'?!count(trial,'wait-expired'):
        run.status.fulfilled&&finish(trial.status)<=finish(run.status)))
      const delta=finish(trial.status)-finish(run.status)
      report.innerHTML=`<div class="eng-intro ${success?'ok':'warn'}"><b>${success?'实验通过':d.criterion==='same'&&!run.status.fulfilled?'原方案未履约，无法比较交付时间':'未达到标准'} · ${esc(form.elements.criterion.selectedOptions[0].textContent)}</b>
        <p>${esc(firstChange(run.events,trial.events))}${trial.status.fulfilled&&run.status.fulfilled?' 交付'+(delta?((delta>0?'延后':'提前')+seconds(Math.abs(delta))+' 秒'):'用时相同')+'。':''}</p></div>
        <div class="eng-pair">${summary(run,'原方案')}${summary(trial,'实验方案')}</div>
        <div class="eng-heading">${payload.outage?`<label>另存为场景<input name="caseName" required maxlength="100" value="${esc(d.machine)} 停机 ${d.duration} 秒"></label>`:'<small>采纳后会重新检查草稿，生产发布版保持原样。</small>'}
        ${btn('save',payload.outage?'保存为新场景':'采纳到草稿','Save')}</div>`
      report.querySelector('[data-edit=save]').onclick=()=>{
        if(!form.reportValidity()||!current())return
        if(!payload.outage)return apply(next)
        const title=form.elements.caseName.value.trim()
        if(!title)return $('problem').textContent='请填写场景名称'
        saveScenario(trial.scenario,title)
      }
      report.scrollIntoView({block:'nearest'})
    }catch(e){if(current())$('problem').textContent=e.message}
    finally{execute.disabled=false;execute.textContent='运行实验'}
  }
}
