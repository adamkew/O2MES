import {esc,svg} from './ui.js'
import {templates,fields,comparisons,describe,compose} from './composition-model.js'
import {routeGraph} from './composition-graph.js'
import {routeText} from './mom.js'
import './composition.css'
import {diagnosticPath,offerLocation} from './compile-diagnostic.js'
import {coordination,materialForm,kitFields} from './coordination.js'

const button=(action,text,disabled=false)=>`<button type="button" data-cm="${action}" ${disabled?'disabled':''}>${text}</button>`
const options=(items,current)=>items.map(item=>{
  const [key,label]=Array.isArray(item)?item:[item,item]
  return `<option value="${esc(key)}" ${key===current?'selected':''}>${esc(label)}</option>`
}).join('')
import {hierarchy} from './hierarchy.js'
const select=(name,label,items,current)=>`<label>${label}<select name="${name}">${options(items,current)}</select></label>`
const input=(name,label,value='',numeric=false,min=1)=>`<label>${label}<input name="${name}" ${numeric?`type="number" min="${min}" step="1"`:'maxlength="100"'} value="${esc(value)}"></label>`
const templatesById=new Map(templates.map(t=>[t.id,t]))
const controlNames={params:'工序与资源',branch:'条件转移',parallel:'分批并行',rework:'不合格回退'}
function parameters(model,recipe,op,action){
  const execution=model.executions[0],poolList=kind=>model.pools.filter(p=>p.kind===kind).map(p=>p.id)
  const template=templatesById.get(action),steps=recipe.steps,at=steps.indexOf(op)
  const after=steps.slice(at+1).map(s=>s.id)
  if(action==='lane'){
    const paths=hierarchy(model)
    const machines=model.layouts[0]?.machines.map(m=>[m.asset,paths.asset(m.asset)])||[]
    return input('name','通道编号')+select('origin','起点设备',machines)+select('destination','终点设备',machines,machines[1]?.[0])+
      input('speed','速度 mm/s',1000,true)+input('slots','缓冲批位',1,true)+select('enabled','搬运状态',[['off','仅规划，关闭'],['on','启用专用车']])+'<p>启用前需要相邻工序分别可用这两台设备。实际搬运将增加时间。也可先规划，后续在制造空间启用。</p>'
  }
  if(template){
    const machine=op.requires.find(x=>poolList('machine').includes(x.pool))?.pool
    const asset=model.assets.find(a=>a.pool===machine)
    let parent=model.places.find(p=>p.id===asset?.place)
    while(parent&&parent.kind!==template.parent)parent=model.places.find(p=>p.id===parent.parent)
    const places=hierarchy(model).spaces(model.places.filter(p=>p.kind===template.parent))
    const role={station:'所属工位',line:'所属产线',shop:'所属车间'}[template.parent]
    const strategy=execution?.strategies.find(s=>s.mode==='direct')?.id
    const skill=op.requires.find(r=>poolList('skill').includes(r.pool))?.pool
    const cells=template.cells
    const positions=[['after','在 '+op.id+' 之后'],['before','在 '+op.id+' 之前']]
    if(cells)positions.push(['resource','只建设资源，不插入工序'])
    return select('position','组合方式',positions)+
      input('name',action==='line'?'工序名前缀':'工序名称')+
      (cells?select('parent',role,places,parent?.id)+input('prefix',action==='line'?'产线与设备编号前缀':'新设备编号')+
        (model.operations.length?input('serial',action==='line'?'实物序列号前缀':'实物序列号'):'')+
        select('shift','设备班次',model.shifts.map(s=>s.id),asset?.shift)+
        (action==='device'?select('shape','设备轮廓',[['mill','加工单元'],['bench','工作台'],['oven','封闭单元'],['probe','检测台'],['line','输送单元'],['pack','包装单元']]):''):
        select('pool','设备能力组',poolList('machine'),machine))+
      select('skill','人员技能',[['','不要求人员'],...poolList('skill')],skill)+
      input('cycle','每道工序周期 ms',op.cycle,true)+
      (execution?select('strategy','开工策略',execution.strategies.map(s=>[s.id,s.id+'（'+(s.mode==='direct'?'直接开工':'确认开工')+'）']),strategy)+
        select('policy','异常策略',execution.policies.map(p=>p.id),op.controls[0]?.policy):'')+
      (cells?`<p>${action==='line'?'新增一条产线和两个工位，按 -1、-2 编号。':action==='device'?'在所选工位新增设备。':'新增工位及设备。'}每台设备独立建组。${model.layouts.length?'自动寻找空位，尺寸 2000 × 1400 mm。':'未配置厂房尺寸，仅在布局中自动排布。'}${action==='robot'?'使用通用轮廓，不下发机器人程序。':''}</p>`:'<p>按能力组派工，不指定具体设备。</p>')
  }
  if(action==='params')return input('cycle','周期 ms',op.cycle,true)+input('setup','准备 ms',op.setup,true,0)+input('capacity','单次容量',op.capacity,true)+op.requires.map((r,n)=>{
    const kind=model.pools.find(p=>p.id===r.pool).kind
    return select('pool'+n,({machine:'设备',skill:'人员技能',tool:'工具',fixture:'夹具'}[kind]||'资源')+'要求 '+(n+1),poolList(kind),r.pool)
  }).join('')+kitFields(model,op)+'<p>保留其他绑定、投料、检验和控制定义。由内核重新校验可用资源。</p>'
  if(action==='branch')return select('field','判断依据',Object.entries(fields))+select('operator','比较',Object.entries(comparisons))+input('value','比较值',1,true,0)+select('to','满足时转至',after,after[1])+'<p>点图中后续节点选择目标。按列表顺序取第一条满足的条件，否则按原顺序继续。只能跳过允许略过的加工步骤。</p>'
  if(action==='parallel')return select('second','第二路起点',after.slice(1))+select('join','汇合工序',after.slice(2))+`<p>第一路从 ${esc(after[0])} 开始。两路按工序顺序分段，汇合后继续。拆分同一批，单件仅走第一路，不复制工件。</p>`
  if(action==='rework')return select('to','回退至',steps.slice(0,at).filter(o=>o.kind!=='first').map(o=>o.id),op.rework)+input('limit','最多返工次数',op.limit||1,true)+'<p>点击图中前序加工节点可指定目标。上限为 100 次。</p>'
  throw Error('未识别的设计操作。')
}
function properties(recipe,op,verified,unit){
  const dispatches=verified?.events.filter(({event:e})=>e[0]==='dispatched'&&e[10]===recipe.id&&e[3]===op.id)
  const i=recipe.steps.indexOf(op),later=recipe.steps.length-i-1
  const rule=(kind,index,text)=>`<div class="cm-rule"><span>${esc(text)}</span><button type="button" data-unlink="${kind}" data-index="${index}">移除</button></div>`
  return `<h3>${esc(op.id)}</h3><p>准备 ${op.setup} ms　周期 ${op.cycle} ms<br>单次容量 ${op.capacity}　${esc(op.requires.map(r=>r.pool).join(' / '))}</p>
    ${dispatches?`<div class="cm-evidence"><b>预演派工 ${dispatches.length} 次</b>${dispatches.slice(0,3).map(({time_ms,event:e})=>`<p>${time_ms} ms · ${esc(e[4]||'无设备')} · ${e[6]} ${esc(unit)}</p>`).join('')}${dispatches.length>3?'<p>仅列出前三次</p>':''}</div>`:''}
    ${button('params','修改节拍与资源')}<div class="cm-row">${button('up','上移',!i)}${button('down','下移',!later)}</div>
    <h4>流转规则</h4><p>${esc(routeText(recipe,i))}</p>
    ${op.branches.map((b,n)=>rule('branch',n,`${n+1}. ${describe(b)} → ${b.to}`)).join('')}
    ${op.parallels.map(p=>rule('parallel',0,`分批至 ${p.second}，汇合于 ${p.join}`)).join('')}
    ${op.limit?rule('rework',0,`不合格 → ${op.rework}，最多 ${op.limit} 次`):''}
    ${button('branch','添加条件转移',!later||op.parallels.length)}${button('parallel','设置分批并行',later<3||op.branches.length||op.parallels.length)}
    ${['inspect','test'].includes(op.kind)?button('rework',op.limit?'修改返工回路':'添加返工回路',!i):''}
    <p>连线表示可选执行路径。并行按批量分路，单件只执行第一路。</p>`
}

export function composition(run,initial,modal,api,save,currentDraft=()=>true){
  const source=run.model
  if(!source.recipes.length)return modal('制造组合设计器','<p>请先在工厂主数据中建立产品与首个工艺版本。</p>')
  const [requested,operation,initialMode]=initial?JSON.parse(initial):[]
  let matrix=initialMode==='matrix',materials=[]
  const first=source.recipes.find(r=>r.id===requested)||source.recipes[0]
  let route=first.id,selected=first.steps.find(o=>o.id===operation)?.id||first.steps[0].id
  let model=source,action='',verified=null,busy=false,saving=false,disposed=false
  const undo=[],redo=[]
  const recipe=()=>model.recipes.find(r=>r.id===route),op=()=>recipe().steps.find(o=>o.id===selected)
  const routePath=hierarchy(source).recipe
  const form=modal('制造组合设计器',`<section class="cm" aria-label="制造组合设计器">
    <div class="cm-bar"><div class="co-toggle">${button('flow','工艺流程')}${button('matrix','用料与资源')}</div>${select('recipe','工艺版本',source.recipes.map(r=>[r.id,routePath(r.id)]),route)}<div class="cm-row">${button('undo','撤销')}${button('redo','重做')}</div><span class="cm-count"></span></div>
    <div class="cm-work"><aside class="cm-library"><h3>制造组件库</h3><p>点击组件，或拖到工序上。</p>
      ${templates.map(t=>`<button type="button" draggable="true" data-template="${t.id}">${svg(t.icon)}${t.label}</button>`).join('')}
      <h4>本次变更</h4><ol></ol></aside>
      <section class="cm-map"><div class="cm-mapbar">${select('selected','工序',[])}<div class="cm-row">${button('out','缩小')}${button('fit','全图')}${button('in','放大')}</div></div>
        <div class="cm-surface"><div class="cm-graph"></div></div><div class="cm-key"><span>顺序 / 分批</span><span>条件</span><span>返工</span></div></section>
      <aside class="cm-library co-library" hidden></aside><section class="co-map" hidden></section><aside class="cm-panel"></aside></div>
    <div class="cm-check">${button('preview','编译并预演')}<div role="status"></div></div></section>`,'保存组合草稿',commit,true)
  const el=s=>form.querySelector(s),btn=k=>el(`[data-cm="${k}"]`)
  const host=el('.cm'),panel=el('.cm-panel'),submit=el('[type=submit]'),dialog=form.closest('dialog')
  const graph=routeGraph(el('.cm-graph'),pick,(key,target)=>{
    if(!action&&!busy&&templatesById.has(key)&&!el(`[data-template="${key}"]`).disabled){pick(target);start(key)}
  })
  form.hasEdits=()=>!!(undo.length||action)
  const blockClose=e=>{if(saving){e.preventDefault();e.stopImmediatePropagation()}}
  dialog.addEventListener('cancel',blockClose,{capture:true})
  form.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('input'))e.preventDefault()})
  const errors=new MutationObserver(()=>{
    if(saving&&el('#problem').textContent){saving=busy=false;host.inert=false;controls()}
  })
  errors.observe(el('#problem'),{childList:true,subtree:true})
  dialog.addEventListener('close',()=>{
    disposed=true;errors.disconnect();graph.dispose();dialog.removeEventListener('cancel',blockClose,true)
  },{once:true})
  const message=(text,error=false)=>{el('[role=status]').textContent=text;el('[role=status]').classList.toggle('cm-error',error)}
  const hint=()=>matrix?'点击工序查看资源，点击物料或用量分配定额。预演后可核对送达和实耗。':'先选择工序，再从左侧插入组件。仅保存已预演的组合，不会发布到现场。'
  function controls(){
    submit.disabled=busy||!!action||!verified||!undo.length
    submit.textContent=verified&&!verified.status.fulfilled?'保存未履约草稿':'保存组合草稿'
    for(const b of form.querySelectorAll('[data-act=close]'))b.disabled=saving
    btn('undo').disabled=busy||!!action||!undo.length
    btn('redo').disabled=busy||!!action||!redo.length
    btn('preview').disabled=busy||!!action
    el('[name=recipe]').disabled=busy||!!action
    for(const key of ['flow','matrix']){btn(key).disabled=busy||!!action;btn(key).setAttribute('aria-pressed',String(matrix===(key==='matrix')))}
    for(const n of host.querySelectorAll('.co-library button,.co-library select,.co-map button'))n.disabled=busy||!!action
    el('[name=selected]').disabled=busy||!!action
    el('.cm-count').textContent=`${recipe().steps.length} 道工序　${model.assets.length} 项资源　${undo.length} 项变更`
    for(const t of templates){
      const item=el(`[data-template="${t.id}"]`)
      const unavailable=t.parent&&!model.places.some(p=>p.kind===t.parent)?'请先在主数据中建立对应上级位置':t.id==='lane'&&!(model.layouts[0]?.machines.length>=2)?'请先配置两台设备的空间布局':''
      item.disabled=!!(busy||action||unavailable);item.draggable=!item.disabled;item.title=unavailable||`${t.label} v${t.version}`
    }
  }
  function show(){
    action='';host.classList.toggle('co-open',matrix)
    el('.cm-library:not(.co-library)').hidden=matrix;el('.cm-map').hidden=matrix
    const left=el('.co-library'),map=el('.co-map');left.hidden=map.hidden=!matrix
    if(matrix){
      const view=coordination(model,recipe(),op(),verified)
      materials=view.rows;left.innerHTML=view.left;map.innerHTML=view.table;panel.innerHTML=view.right
      left.querySelector('[name=coProduct]').onchange=e=>product(e.target.value)
    }else panel.innerHTML=properties(recipe(),op(),verified,model.parts.find(p=>p.id===recipe().part)?.unit)
    panel.scrollTop=0;controls()
  }
  function product(part){
    const r=model.recipes.find(r=>r.part===part)
    if(!r||action)return
    route=r.id;selected=r.steps[0].id;draw()
  }
  function allocation(i){
    const a=materials[i]
    if(!a||action)return
    if(a.locked)return message(`${a.part.label}：${a.locked}`,true)
    action='allocation'
    panel.innerHTML=materialForm(model,recipe(),a.part.id)+`<div class="cm-row">${button('accept','应用分配')}${button('cancel','取消')}</div>`
    controls();panel.scrollTop=0
    if(matchMedia('(max-width:840px)').matches)panel.scrollIntoView({block:'start'})
  }
  function draw(){
    el('[name=recipe]').value=route
    el('[name=selected]').innerHTML=options(recipe().steps.map(s=>s.id),selected)
    el('.cm-library ol').innerHTML=undo.map(x=>`<li>${esc(x.summary)}</li>`).join('')||'<li class="cm-empty">尚未修改</li>'
    const counts=verified?new Map():null
    if(counts)for(const {event:e} of verified.events)if(e[0]==='dispatched'&&e[10]===route)counts.set(e[3],(counts.get(e[3])||0)+1)
    graph.draw(recipe(),selected,counts);show()
  }
  function pick(key){
    if(busy)return
    if(action){
      const second=panel.querySelector('[name=second]')
      const target=second?(panel.dataset.join==='yes'?panel.querySelector('[name=join]'):second):panel.querySelector('[name=to]')
      if(target&&[...target.options].some(o=>o.value===key)){
        target.value=key
        panel.dataset.join=target===second?'yes':'no'
        message(target===second?'已选第二路起点，请点选后续汇合工序。':`已选择 ${key}，请核对后应用到图中。`)
      }
      else message('请在右侧完成或取消当前操作，再切换工序。',true)
      return
    }
    selected=key;el('[name=selected]').value=key;graph.mark(key);show()
  }
  function start(key){
    action=key;panel.dataset.join='no'
    panel.innerHTML=`<h3>${esc(templatesById.get(key)?.label||controlNames[key])}</h3><p>当前工序：${esc(selected)}</p><div class="cm-fields">${parameters(model,recipe(),op(),key)}</div>
      <div class="cm-row">${button('accept','应用到图中')}${button('cancel','取消')}</div>`
    const position=panel.querySelector('[name=position]')
    if(position)position.onchange=()=>{
      for(const field of ['name','cycle','skill','strategy','policy']){
        const el=panel.querySelector(`[name="${field}"]`)
        if(!el)continue
        el.disabled=position.value==='resource';el.closest('label').hidden=el.disabled
      }
    }
    controls();panel.scrollTop=0;panel.querySelector('input,select')?.focus({preventScroll:true})
    if(matchMedia('(max-width:840px)').matches)panel.scrollIntoView({block:'start'})
    message(key==='parallel'?'可在图中依次点击第二路起点和汇合工序。':'应用到图中只更新本次组合，不会保存草稿。')
  }
  panel.oninput=()=>{if(action&&el('.cm-error'))message('已调整输入，请核对后应用到图中。')}
  const snapshot=summary=>({model,route,selected,summary})
  function changed(){
    verified=null;draw();message(undo.length?'仅在本窗口修改。请重新编译并预演。':'未修改项目草稿。')
  }
  function propose(input){
    try{
      const result=compose(model,run.schema,route,selected,input)
      undo.push(snapshot(result.summary));redo.length=0
      model=result.model;selected=result.focus;changed()
    }catch(e){message(e.message,true)}
  }
  function restore(from,to){
    const item=from.pop();to.push(snapshot(item.summary))
    model=item.model;route=item.route;selected=item.selected;changed()
  }
  function report(){
    const count=verified.events.filter(e=>e.event[0]==='dispatched').length
    const {fulfilled,seq,time_ms}=verified.status
    message(`预演${fulfilled?'已完成':'未全部履约'}：${seq} 条事件，${count} 次派工，${time_ms} ms。${fulfilled?'图中为本场景派工次数，未发布。':'仅可保存草稿，不表示通过验收。'}`,!fulfilled)
  }
  async function preview(){
    busy=true;verified=null;controls();host.inert=true;el('#problem').textContent=''
    message('正在编译当前组合并预演项目场景…')
    try{
      const compiled=await api('/api/compile',{model})
      if(disposed||!dialog.open||!form.isConnected)return
      if(!compiled.ok){
        message(`未保存：${compiled.error}`,true)
        const proposal=model,path=diagnosticPath(proposal,compiled.diagnostic)
        if(path&&proposal.recipes.includes(path[0])&&path[0].steps.includes(path[1])){
          offerLocation(el('[role=status]'),()=>{
            if(action||busy)return
            route=path[0].id;selected=path[1].id;draw();el('[name=selected]').focus()
          },()=>!disposed&&form.isConnected&&dialog.open&&model===proposal&&currentDraft())
        }
        return
      }
      const trial=await api('/api/preview',{source:compiled.source,scenario:run.scenario})
      if(disposed||!dialog.open)return
      if(!trial.ok)throw Error(trial.error)
      if(trial.source!==compiled.source)throw Error('预演与编译版本不一致。')
      verified=trial;report()
    }catch(e){message(`未保存：${e.message}`,true)}
    finally{if(!disposed&&dialog.open){host.inert=false;busy=false;draw()}}
  }
  function commit(){
    if(!verified||!undo.length||busy||action)return
    if(!verified.status.fulfilled&&!confirm('本次预演未全部履约。仍保存为项目草稿？此操作不会发布。'))return
    busy=saving=true;host.inert=true;controls();el('#problem').textContent=''
    save(verified.source,run.scenario)
  }
  host.ondragstart=e=>{
    const item=e.target.closest('[data-template]')
    if(!item||item.disabled)return e.preventDefault()
    e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('application/o2mes-component',item.dataset.template)
  }
  el('[name=recipe]').onchange=e=>{route=e.target.value;selected=recipe().steps[0].id;draw()}
  el('[name=selected]').onchange=e=>pick(e.target.value)
  host.onclick=e=>{
    const target=e.target.closest('button')
    if(!target||target.disabled||busy)return
    const {cm,template,unlink,index,subpart,material,selectStep,alloc}=target.dataset
    if(cm==='matrix'||cm==='flow'){
      matrix=cm==='matrix';show();if(!matrix)graph.fit()
      if(!verified&&!undo.length)message(hint())
      return
    }
    if(subpart)return product(subpart)
    if(material!==undefined)return allocation(+material)
    if(selectStep!==undefined){pick(recipe().steps[+selectStep].id);if(alloc!==undefined)allocation(+alloc);return}
    if(template)return start(template)
    if(unlink)return propose({action:'unlink',kind:unlink,index})
    if(Object.hasOwn(controlNames,cm))return start(cm)
    switch(cm){
      case 'preview':return preview()
      case 'undo':return restore(undo,redo)
      case 'redo':return restore(redo,undo)
      case 'up':case 'down':return propose({action:'move',direction:cm})
      case 'cancel':show();return verified?report():message('未应用此次输入。')
      case 'accept':return propose({...Object.fromEntries(new FormData(form)),action})
      case 'fit':return graph.fit()
      case 'in':case 'out':return graph.zoom(cm==='in'?.15:-.15)
    }
  }
  draw();message(hint())
}
