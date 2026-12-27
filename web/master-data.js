import {$,esc,svg} from './ui.js'
import './master-data.css'
import {trialFields} from './trial-fields.js'
import {objectKey} from './workbench-model.js'

const groups=[
  ['产品与工艺','part need recipe op require identify feed dose handoff program program-image setting control release-rule substitute consume-at'],
  ['组织与资源','operations area place pool asset physical person certificate shift shift-override'],
  ['制造闭环与来料','fulfillment-standard incoming-plan incoming-check rework-material'],
  ['生产与库存','schedule job stock batch optional-step wip-entry route-if parallel wait-limit dedicate'],
  ['质量与维护','standard inspection-file applies inspection-plan specification specification-file calibration service-plan policy alternative strategy'],
  ['运营保障与作业指导','assurance-standard spc-plan preventive-plan calibration-plan calibration-point work-instruction instruction-step standard-adoption standard-binding'],
  ['业务动作与规则','define-rule test use-rule define-quality-rule quality-rule define-operation input require-rule transaction effect argument emit'],
  ['状态与作业界面','define-application define-transition guard use-application station-standard station-panel field-caption kit-standard first-standard case-standard case-panel'],
  ['业务流程','workflow stage on-result after-ms hook'],
  ['制造业务应用','business-app app-object app-field app-relation app-calc app-operand app-state app-task app-entry app-edge app-test app-link app-page app-block'],
]
const button=(id,label,icon='',disabled=false)=>`<button type="button" class="btn" data-md="${esc(id)}"
  ${disabled?'disabled':''}>${icon?svg(icon):''}${esc(label)}</button>`
const option=(key,label,selected=false)=>`<option value="${esc(key)}" ${selected?'selected':''}>${esc(label)}</option>`
const terms={action:{record:'记录结果',review:'独立复核',authorize:'独立放行或暂缓',repair:'核验维修单',call:'调用子流程'},
  event:{divert:'临时离线',rework:'返工'},kind:{make:'自制件',buy:'外购件',finish:'成品',run:'加工',test:'测试',inspect:'检验',
    first:'首件',heat:'合炉',pack:'包装',machine:'设备',skill:'技能',shop:'车间',line:'产线',station:'工位',store:'仓库',bin:'库位'},
  mode:{confirmed:'接单后开工',direct:'直接开工',scan:'扫码',begin:'开工时',dispatch:'派工时',all:'全部满足',any:'满足任一'},
  type:{barcode:'扫码',text:'文本',positive:'正整数'},role:{operator:'操作员','operator+edge':'操作员或派工设备'},
  state:{dispatched:'已派工',accepted:'已接单',running:'加工中',retired:'令牌已结束'},
  level:{site:'工厂策略',mandatory:'强制策略'},effect:{'expand-all':'升级全检'},
  command:{ack:'接单','bind-unit':'登记实物','fit-input':'核验安装件','scan-material':'扫码投料','consume-input':'确认实耗',
    'begin-work':'开工','finish-work':'完工',divert:'转线外复核'}}
const term=(k,v)=>Object.hasOwn(terms[k]||{},v)?terms[k][v]:v
const caption=(def,obj)=>def.fields.map(f=>term(f.key,obj[f.key])).filter(v=>v!==''&&v!=null).slice(0,3).join(' · ')||'新建'+def.label
const limit=(array,c)=>c.max!=null&&array.length>=c.max

import {hierarchy} from './hierarchy.js'
// Use the same graph for rows, reference options and nested forms. New rows
// can refer to one another before committing one validated project generation.
export function masterData(run,modal,apply,initial='part'){
  const model=structuredClone(run.model)
  const defs=new Map(run.schema.entities.map(e=>[e.id,e]))
  const top=run.schema.entities[0],start=JSON.stringify(model)
  const typeOf=obj=>rows.find(x=>x.obj===obj)
  let rows,parents,paths,kind=defs.has(initial)?initial:'part',current,selectedParent
  const draft=()=>start!==JSON.stringify(model)||trial.changed()
  const form=modal('工厂主数据与业务流程',`<div id="md">
    <div class="md-bar"><label>业务对象<select id="md-kind"></select></label>
    <label>查询<input type="search" id="md-query" placeholder="编号、名称、所属对象或字段值"></label></div>
    <div id="md-top"></div><div class="md-body"><div id="md-list"></div><div id="md-edit"></div></div>
    <div id="md-status" role="status"></div><div id="md-trial"></div></div>`,'校验并保存草稿',save,true)
  const trial=trialFields(run,$('md-trial'),status)
  form.hasEdits=draft
  function index(){
    rows=[]
    paths=hierarchy(model)
    parents=[]
    function walk(def,obj,parent,link,pos,recipe){
      const row={def,obj,parent,link,pos,recipe:def.id==='recipe'?obj:recipe}
      rows.push(row)
      for(const c of def.children){
        parents.push({parent:row,link:c})
        obj[c.key].forEach((child,i)=>walk(defs.get(c.entity),child,row,c,i,row.recipe))
      }
    }
    walk(top,model)
  }
  function path(row){
    if(!row)return ''
    const trail=paths.trail[row.def.id]
    if(trail&&row.obj.id)return trail(row.obj.id)
    if(row.def.id==='invoke-unit')return paths.instance(row.obj.instance)+' / '+row.obj.id
    return (row.parent?path(row.parent)+' / ':'')+caption(row.def,row.obj)
  }
  function owner(row){
    const x=row.obj
    switch(row.def.id){
      case 'place':return paths.place(x.parent)
      case 'asset':return paths.place(x.place)
      case 'recipe':return paths.part(x.part)
      case 'unit-instance':return `${x.definition} v${x.revision}`
      case 'invoke-unit':return paths.instance(x.instance)
      default:return path(row.parent)
    }
  }
  function blank(def){
    const out={}
    for(const f of def.fields)out[f.key]=f.default??(f.type==='integer'?Math.max(0,f.min):f.type==='ref'&&f.constants.includes('-')?'-':'')
    for(const c of def.children)out[c.key]=Array.from({length:c.min},()=>blank(defs.get(c.entity)))
    return out
  }
  function choices(f,row){
    const {obj,recipe,def}=row
    const board=def.id==='feed'&&f.key==='sourceRecipe'&&obj.station&&obj.station!=='-'&&
      model.parts.some(p=>p.id===obj.part&&p.kind==='make')
    const pick=t=>{
      if(!f.targets.includes(t.def.id))return false
      // Operation names are local to their route. The input board route
      // is instead selected from the routes that produce the BOM component.
      if(t.def.id==='op'&&recipe)return t.recipe===recipe
      if(t.def.id==='recipe'&&def.id==='feed')return board&&t.obj.part===obj.part&&t.obj.steps[0]?.identities.length
      if(t.def.id==='recipe'&&def.id==='job')return t.obj.part===obj.part
      if(t.def.id==='part'&&['feed','dose'].includes(def.id))return model.parts.find(p=>p.id===recipe.part)?.bom.some(n=>n.part===t.obj.id)
      if(t.def.id==='place'&&f.key==='bin')return t.obj.kind==='bin'
      if(t.def.id==='workflow'&&def.id==='stage')return row.parent.obj!==t.obj
      if(t.def.id==='stage'&&def.id==='on-result')return t.parent===row.parent.parent&&t.pos>row.parent.pos&&t.obj.action!=='call'
      if(t.def.id==='pool'&&['stage','after-ms','service-plan','certificate'].includes(def.id))return t.obj.kind==='skill'
      return true
    }
    return [...new Set([...(board?[]:f.constants),...rows.filter(pick).map(t=>t.obj.id).filter(Boolean)])]
  }
  function field(f,row){
    const v=row.obj[f.key],attrs=`required name="md-${esc(f.key)}" data-field="${esc(f.key)}"`
    const values=f.type==='ref'&&choices(f,row)
    const target=values&&f.targets.length===1&&f.targets[0]
    const describe=k=>{
      if(f.constants.includes(k))return k==='@factory'?paths.place(k):term(f.key,k)
      if(paths.trail[target])return paths.trail[target](k)
      if(target==='op')return [paths.recipe(row.recipe?.id||row.obj.recipe),k].filter(Boolean).join(' / ')
      if(target==='stage'&&row.parent?.parent)return path(row.parent.parent)+' / '+k
      return term(f.key,k)
    }
    if(target==='place')values.sort((a,b)=>paths.order(a)-paths.order(b))
    const input=values?`<select ${attrs}>${option('','请选择',!v)}
       ${v&&!values.includes(v)?option(v,v+'（引用待修正）',true):''}
       ${values.map(k=>option(k,describe(k),v===k)).join('')}</select>`:
       `<input ${attrs} value="${esc(v)}" ${f.type==='integer'?`type="number" min="${f.min}" max="${f.max}" step="1"`:'maxlength="100"'}>`
    return `<label>${esc(f.label)}${input}</label>`
  }
  function list(){
    paths=hierarchy(model)
    const q=$('md-query').value.trim().toLowerCase()
    const matches=rows.filter(x=>x.def.id===kind&&
      (!q||[path(x),...x.def.fields.map(f=>x.obj[f.key])].join(' ').toLowerCase().includes(q)))
    if(kind==='place'||kind==='asset'){
      const rank=r=>paths.order(kind==='place'?r.obj.id:r.obj.place)
      matches.sort((a,b)=>rank(a)-rank(b))
    }
    $('md-list').innerHTML=`<small>查询结果 · ${matches.length} 项</small>`+matches.map(x=>
      `<button type="button" data-md="go:${rows.indexOf(x)}" aria-pressed="${x.obj===current}">
      <b>${esc(caption(x.def,x.obj))}</b><small>${esc(owner(x))}</small></button>`).join('')
    if(!matches.length)$('md-list').insertAdjacentHTML('beforeend','<p>没有匹配的记录</p>')
  }
  function status(){
    $('md-status').textContent=draft()?'改动暂存在本窗口。可继续补齐关联数据，一起校验并保存。':'仅编辑草稿。已发布的模型和生产记录保留原值。'
  }
  function flowDiagram(row){
    const nodes=row.obj.stages
    const triggers=rows.filter(t=>t.def.id==='hook'&&t.obj.workflow===row.obj.id)
    const callers=rows.filter(t=>t.def.id==='stage'&&t.obj.child===row.obj.id&&t.obj.action==='call')
    const links=triggers.concat(callers).map(t=>button('go:'+rows.indexOf(t),
      t.recipe?t.recipe.id+' / '+t.parent.obj.id+' · '+term('event',t.obj.event):'子流程来自 '+t.parent.obj.id,'Workflow')).join('')
    return `<div class="md-section"><b>流程入口</b><div class="md-tools">${links||'尚未绑定工序或上级流程'}
      ${button('type:hook','配置工序触发','GitBranch')}</div>
      <div class="md-tools"><b>执行顺序</b>${button('add:stages','新增节点','Plus',nodes.length>=64)}</div>
      <ol class="md-flow">${nodes.map((n,i)=>{
        const sub=n.action==='call'&&model.workflows.find(w=>w.id===n.child)
        const why=n.action==='call'?'调用 '+(n.child||'待指定'):((n.skill||'未选择资格')+' · '+(term('action',n.action)||'未选择动作'))+
          n.deadlines.map(d=>' · '+d.delay+' ms 后转 '+d.skill).join('')+n.outcomes.map(o=>' · '+o.result+' → '+o.target).join('')
        return `<li><span>${i+1}</span>${button('go:'+rows.indexOf(typeOf(n)),n.id||'配置节点','SquarePen')}
          <small>${esc(why)}</small>${sub?button('go:'+rows.indexOf(typeOf(sub)),'查看子流程','ChevronRight'):''}</li>`
      }).join('')}</ol>
      <small>无分支时依次办理。超时只转办，不自动批准。返工流程须等原工序复检通过才能结案。</small></div>`
  }
  function businessDiagram(row){
    if(!['define-application','define-operation','define-rule','define-quality-rule'].includes(kind))return ''
    const x=row.obj,go=(obj,label)=>obj?button('go:'+rows.indexOf(typeOf(obj)),label,'SquarePen'):esc(label+'（未定义）')
    const rule=id=>go(model.rules.find(r=>r.id===id),id)
    const steps=items=>`<ol class="md-flow">${items.map((s,i)=>`<li><span>${i+1}</span>${s}</li>`).join('')}</ol>`
    let view
    if(kind==='define-application')view=steps(x.transitions.map(t=>{
      const a=model.actions.find(a=>a.id===t.action)
      const guards=[...(a?.requirements||[]),...t.guards].map(g=>rule(g.rule)).join(' ')
      return `<b>${esc(term('state',t.from))} → ${esc(term('state',t.to))}</b>${go(t,t.label)}${go(a,t.action)}
        <small>${esc(t.instruction)}</small>${guards?'<b>须满足</b>'+guards:''}`
    }))
    if(kind==='define-operation')view='<b>作业表单预览</b><div class="eng-grid">'+x.inputs.map(i=>
      `<label>${esc(i.label)}<input disabled placeholder="${esc(term('type',i.type))}"></label>`).join('')+'</div>'+
      steps(x.transactions.flatMap(t=>t.effects).map(e=>go(e,term('command',e.command))+'<small>'+esc(e.arguments.map(a=>
        a.source==='input'?'$'+a.value:a.value).join('，'))+'</small>'))+'<small>全部成功才记录：'+esc(x.outputs[0]?.name||'待定义')+'</small>'
    if(kind==='define-rule')view=esc(term('mode',x.mode))+steps([...x.tests.map(t=>go(t,`${t.fact} ${t.compare} ${t.value}`)),
      ...x.dependencies.map(d=>rule(d.rule))])
    if(kind==='define-quality-rule')view=rule(x.condition)+' → '+esc(term('effect',x.effect))
    return `<div class="md-section" data-business-preview>${view}</div>`
  }
  function render(){
    index()
    const def=defs.get(kind),row=typeOf(current)
    const containers=parents.filter(x=>x.link.entity===kind)
    const parentIndex=Math.max(0,containers.findIndex(x=>x.parent.obj===(selectedParent||row?.parent?.obj)))
    const container=containers[parentIndex]
    const grouped=new Set()
    function group(title,items){
      const opts=items.filter(k=>defs.has(k)&&!grouped.has(k)).map(k=>{
        grouped.add(k)
        return option(k,defs.get(k).label+' · '+rows.filter(t=>t.def.id===k).length,kind===k)
      })
      return `<optgroup label="${title}">${opts.join('')}</optgroup>`
    }
    $('md-kind').innerHTML=groups.map(([label,keys])=>group(label,keys.split(' '))).join('')+group('全部其他对象',[...defs.keys()])
    const owners=[...defs.values()].filter(e=>e.children.some(c=>c.entity===kind))
    $('md-top').innerHTML=container?`<label>新增到<select id="md-parent">${containers.map((x,i)=>option(i,path(x.parent),i===parentIndex)).join('')}</select></label>`+
      button('new','新增'+def.label,'Plus',limit(container.parent.obj[container.link.key],container.link)):
      owners.map(d=>button('type:'+d.id,'请先建立'+d.label)).join('')
    if($('md-parent'))$('md-parent').onchange=e=>{selectedParent=containers[+e.target.value].parent.obj;render()}
    list()
    status()
    if(!row){
      $('md-edit').innerHTML='<p>此类对象还没有记录。请在上方选择所属对象并新增。</p>'
      return
    }
    const siblings=row.parent?.obj[row.link.key]
    const nested=kind==='workflow'?flowDiagram(row):def.children.map(c=>{
      const items=row.obj[c.key]
      return `<div class="md-section"><div class="md-tools"><b>${esc(defs.get(c.entity).label)} · ${items.length}${c.min?'（至少 '+c.min+'）':''}</b>
        ${button('add:'+c.key,'新增','Plus',limit(items,c))}</div>
        ${items.map(obj=>button('go:'+rows.indexOf(typeOf(obj)),caption(defs.get(c.entity),obj),'SquarePen')).join('')}</div>`
    }).join('')
    const actions=siblings?button('parent','上级','ChevronLeft')+button('copy','复制','Copy',limit(siblings,row.link))+
      button('up','上移','ChevronUp',!row.pos)+button('down','下移','ChevronDown',row.pos===siblings.length-1)+
      button('remove','移除','Trash2',siblings.length<=row.link.min):''
    $('md-edit').innerHTML=`<div class="md-tools">${actions}</div><small>${esc(owner(row))}</small>
       <h3>${esc(def.label)}</h3><div class="eng-grid">${def.fields.map(f=>field(f,row)).join('')}</div>${businessDiagram(row)}${nested}`
  }
  function go(obj,next){
    index()
    kind=next||typeOf(obj).def.id
    current=obj||rows.find(r=>r.def.id===kind)?.obj
    selectedParent=null
    $('md-query').value=''
    render()
    $('md-edit').scrollTop=0
    $('md-list').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
  }
  function warn(msg){
    $('problem').textContent=msg
  }
  function save(){
    index()
    for(const row of rows)for(const f of row.def.fields){
      const v=row.obj[f.key]
      if(typeof v==='string'&&!v.trim()||f.type==='integer'&&(!Number.isSafeInteger(v)||v<f.min||v>f.max)
        ||f.type==='ref'&&!choices(f,row).includes(v)){
        go(row.obj)
        form.elements.namedItem('md-'+f.key).focus()
        return warn('请检查'+row.def.label+'的「'+f.label+'」')
      }
    }
    const script=trial.input()
    if(script!==null)apply(structuredClone(model),script)
  }
  $('md-kind').onchange=e=>go(null,e.target.value)
  $('md-query').oninput=list
  $('md-query').onkeydown=e=>{if(e.key==='Enter')e.preventDefault()}
  $('md-edit').oninput=e=>{
    const k=e.target.dataset.field
    if(!k)return
    current[k]=e.target.type==='number'&&e.target.value!==''?Number(e.target.value):e.target.value
    if(k==='part'&&['feed','job'].includes(kind)){
      const recipes=model.recipes.filter(x=>x.part===current.part)
      if(kind==='job'){
        current.unit=model.parts.find(x=>x.id===current.part)?.unit||''
        current.recipe=recipes.length===1?recipes[0].id:''
      }else{
        const options=choices(defs.get('feed').fields.find(f=>f.key==='sourceRecipe'),typeOf(current))
        current.sourceRecipe=options.length===1?options[0]:''
      }
      render()
      return
    }
    list()
    status()
    warn('')
  }
  $('md-edit').onchange=e=>{
    if(kind!=='feed'||e.target.dataset.field!=='station')return
    const f=defs.get(kind).fields.find(f=>f.key==='sourceRecipe'),row=typeOf(current)
    const options=choices(f,row)
    if(!options.includes(current.sourceRecipe))current.sourceRecipe=options.length===1?options[0]:''
    form.elements.namedItem('md-sourceRecipe').parentElement.outerHTML=field(f,row)
    list()
    status()
  }
  form.addEventListener('click',e=>{
    const action=e.target.closest('[data-md]')?.dataset.md
    if(!action)return
    warn('')
    const [key,arg]=action.split(':')
    const row=typeOf(current)
    if(key==='go')return go(rows[+arg].obj)
    if(key==='type')return go(null,arg)
    if(key==='parent')return go(row.parent.obj)
    if(key==='new'||key==='add'){
      const {parent,link}=key==='new'?parents.filter(p=>p.link.entity===kind)[+$('md-parent').value]:
        {parent:row,link:row.def.children.find(c=>c.key===arg)}
      const child=blank(defs.get(link.entity))
      parent.obj[link.key].push(child)
      return go(child)
    }
    const parent=row.parent.obj,items=parent[row.link.key],i=row.pos
    if(key==='copy'){
      const child=structuredClone(current)
      if('id' in child)child.id=''
      items.splice(i+1,0,child)
      return go(child)
    }
    if(key==='remove'){
      if(!confirm('从草稿移除「'+caption(row.def,row.obj)+'」和下级记录？保存时将检查剩余引用。'))return
      items.splice(i,1)
      return go(items[i]||items[i-1]||parent)
    }
    const j=i+(key==='up'?-1:1)
    if(items[j]){items.splice(j,0,...items.splice(i,1));render()}
  })
  // Resolve an engineering selection inside this editor's private clone. Never edit
  // the first row as a fallback if the selected model object no longer exists.
  if(initial.startsWith('@')){
    const [operation,key]=JSON.parse(initial.slice(1))
    index()
    const row=rows.find(x=>objectKey(x.def.id,x.obj.id,x.def.id==='op'?x.recipe.id:'')===key)
    if(!row){go(null,kind);return warn('对象已变更，请关闭并重新选择。')}
    if(operation==='edit')return go(row.obj)
    const rootPlace=['shop','store'].includes(operation)
    const parent=operation==='op'?row:rows[0]
    const link=parent.def.children.find(c=>c.entity===(rootPlace?'place':operation))
    if(!link||limit(parent.obj[link.key],link)){go(row.obj);return warn('不能在这里继续新增。')}
    const child=blank(defs.get(link.entity))
    if(rootPlace){child.parent='@factory';child.kind=operation}
    if(operation==='place'){
      child.parent=row.obj.id
      child.kind=({shop:'line',line:'station',store:'bin'})[row.obj.kind]||''
    }
    if(operation==='asset')child.place=row.obj.id
    if(operation==='recipe')child.part=row.obj.id
    parent.obj[link.key].push(child)
    return go(child)
  }
  go(null,kind)
}
