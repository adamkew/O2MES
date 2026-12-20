import {hierarchy} from './hierarchy.js'
import {esc,svg} from './ui.js'
import {workspace,api} from './projects.js'
import {floorPlan} from './space.js'
import {blocks,compatible,factory,kinds,spaceIndex,templateBox,proposeSpace,validateSpace,internalLinks} from './space-units.js'
import {spaceBoard,bindBoard,showPlacement} from './space-board.js'
import './space-studio.css'
import {contractSelector,bindingFields,wireBinding,wireContract,portTitle} from './coordination.js'
import {assembly,assemblyFields,wireAssembly,assemblyValue} from './space-assembly.js'

const button=(key,label,disabled=false)=>`<button type="button" data-su="${key}" ${disabled?'disabled':''}>${label}</button>`
const input=(key,label,value='',numeric=false)=>`<label>${label}<input name="${key}" value="${esc(value)}" ${numeric?'type="number" step="1"':'maxlength="100"'}></label>`
const options=(items,value)=>items.map(([id,label])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`).join('')
const select=(key,label,items,value)=>`<label>${label}<select name="${key}">${options(items,value)}</select></label>`
const size=box=>input('width','宽 mm',box.width,true)+input('depth','深 mm',box.depth,true)
const coord=(x,z)=>input('x','X mm',x,true)+input('z','Z mm',z,true)
const pair=body=>`<div class="cm-fields">${body}</div>`
const meta=t=>`${t.places.length} 个位置，${t.equipment.length} 台设备，${t.lanes.length} 条内部通道`
const title=t=>esc(t.name)+(t.revision?` v${t.revision}`:'')
export function spaceStudio(run,initial,modal,save){
  const project=workspace(),generation=project.generation,plan=floorPlan(run.model)
  const layout={lanes:[],mounts:[],...plan.layout}
  for(const b of layout.machines)b.twins??=[]
  let model={...run.model,layouts:[layout]},areas
  try{areas=spaceIndex(model)}catch(e){return modal('多级空间设计',`<p>${esc(e.message)}</p>`)}
  let id=areas.has(initial)?initial:factory,scope=areas.get(id),selected=null,action='',chosen=null,verified=null
  let busy=false,saving=false,closed=false,pending=false,cancelDrag,catalog=[],projects=[],loadError=''
  const undo=[],redo=[],poses=new Map()
  let spatial=false,gpu
  const form=modal('多级空间设计',`<section class="cm su" aria-label="多级空间设计">
    <div class="cm-bar"><nav aria-label="空间路径"></nav><div class="cm-row">${button('undo','撤销')}${button('redo','重做')}</div><span class="cm-count"></span></div>
    <div class="cm-work"><aside class="cm-library"></aside><section class="su-map"><div class="cm-mapbar"></div><div class="su-drawing"></div><div class="su-index"></div></section><aside class="cm-panel"></aside></div>
    <div class="cm-check">${button('preview','编译并预演')}<div role="status"></div></div></section>`,'保存空间草稿',commit,true)
  const el=s=>form.querySelector(s),host=el('.su'),panel=el('.cm-panel'),submit=el('[type=submit]'),dialog=form.closest('dialog')
  const btn=k=>el(`[data-su="${k}"]`),data=()=>Object.fromEntries(new FormData(form))
  const notify=(text,error=false)=>{const s=el('[role=status]');s.textContent=text;s.classList.toggle('cm-error',error)}
  const fail=e=>notify(e.message,true)
  const lock=value=>{busy=value;host.inert=value;controls()}
  function controls(){
    submit.disabled=busy||pending||!!action||!verified||!undo.length
    btn('undo').disabled=busy||!!action||!undo.length;btn('redo').disabled=busy||!!action||!redo.length
    btn('preview').disabled=busy||pending||!!action||!undo.length
    for(const b of form.querySelectorAll('[data-act=close]'))b.disabled=saving
    if(btn('view'))btn('view').disabled=busy||pending||!!action
    if(btn('rotate'))btn('rotate').disabled=pending
  }
  form.hasEdits=()=>!!(undo.length||action||pending)
  const stage=el('.su-drawing')
  const resize=new ResizeObserver(()=>{if(!closed&&!spatial&&!cancelDrag?.()){paint();if(action==='add')panel.oninput()}})
  resize.observe(stage)
  const errors=new MutationObserver(()=>{if(saving&&el('#problem').textContent){saving=false;lock(false)}})
  errors.observe(el('#problem'),{childList:true,subtree:true})
  const cancel=e=>{if(saving||cancelDrag?.()){e.preventDefault();e.stopImmediatePropagation()}}
  dialog.addEventListener('cancel',cancel,true)
  dialog.addEventListener('close',()=>{closed=true;gpu?.dispose();resize.disconnect();errors.disconnect();dialog.removeEventListener('cancel',cancel,true)},{once:true})
  form.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('input'))e.preventDefault()})
  const available=()=>[...blocks,...catalog]
  function library(){
    const entry=(t,i)=>`<button type="button" draggable="${!spatial}" data-unit="${i}" ${action?'disabled':''}>${svg(t.revision?'Boxes':'Plus')}<span>${title(t)}${t.revision?`<small>${kinds[t.kind]} / ${esc(t.owner===project.id?'本项目':t.owner)}</small>`:''}</span></button>`
    const here=available().map((t,i)=>compatible(t,scope)?entry(t,i):'')
    const list=here.slice(blocks.length).join('')
    el('.cm-library').innerHTML=`<h3>搭建${kinds[scope.kind]||'工厂'}</h3><p>${spatial?'点击积木，返回平面定位。':'点击或拖到图中，以左上角定位。'}</p>${here.slice(0,blocks.length).join('')}
      <h4>工程资产库</h4>${list||'<p>本层暂无适用模板。</p>'}${button('browse',`全部版本 (${catalog.length})`,!!action)}
      ${button('capture','当前层存为模板',!!action||id===factory||!!undo.length||!!loadError)}
      <p>${loadError?esc(loadError):undo.length?'先保存空间草稿，再重新进入提取模板。':id===factory?'进入车间、产线或工位可提取模板。':'仅提取已保存的设计，不含生产记录。'}</p>
      ${undo.length?`<h4>本次变更</h4><ol>${undo.map(x=>`<li>${esc(x.label)}</li>`).join('')}</ol>`:''}`
  }
  function paint(){
    gpu?.dispose();gpu=null;cancelDrag=null
    stage.classList.toggle('su-3d',spatial)
    if(spatial){
      if(!poses.has(id))poses.set(id,{yaw:.39,pitch:.79,zoom:1,dx:0,dy:0})
      gpu=assembly(stage,floorPlan(model),scope,selected?.device,poses.get(id),verified,pick)
      return
    }
    stage.innerHTML=spaceBoard(scope,model.layouts[0],selected,stage)
    cancelDrag=bindBoard(el('.su-board'),scope,{select:pick,move,drop:start,enter,notify})
  }
  function draw(){
    pending=false;areas=spaceIndex(model);scope=areas.get(id)||areas.get(factory);id=scope.id
    const trail=[]
    for(let a=scope;a;a=areas.get(a.parent))trail.unshift(a)
    el('nav').innerHTML=trail.map(a=>`<button type="button" data-enter="${esc(a.id)}" ${a===scope?'aria-current="location"':''}>${esc(a.id===factory?'工厂':a.id)}</button>`).join(svg('ChevronRight'))
    el('.cm-count').textContent=`${scope.machines.length} 台设备 / ${undo.length} 项变更`
    const choices=hierarchy(model).spaces([...areas.values()])
    el('.cm-mapbar').innerHTML=select('scope','图层',choices,id)+`<span>${scope.width/1000} × ${scope.depth/1000} m　${scope.auto?'自动取景':id===factory?'厂房':'局部图框'}</span>`+button('view',spatial?'返回平面':'三维装配')
    el('[name=scope]').onchange=e=>enter(e.target.value)
    stage.inert=false;paint()
    el('.su-index').innerHTML=scope.children.map(a=>`<button type="button" data-child="${esc(a.id)}" aria-pressed="${selected?.region===a.id}">${esc(a.id)}${a.empty?'（空）':''}</button>`).join('')+
      `<p>原点在全厂 X ${scope.x}，Z ${scope.z} mm。${spatial?'仅显示本层设备。拖动画面旋转视角，设备移动需在属性中应用。':'虚线为下级图框，不是墙体。'}${plan.provisional?'包含自动排布，保存后写入全厂布局。':''}</p>`
    library();properties();panel.scrollTop=0;controls()
  }
  function properties(){
    const a=areas.get(selected?.region),b=scope.machines.find(b=>b.asset===selected?.device)
    const paths=hierarchy(model)
    const devices=scope.machines.length?select('equipment','定位设备',[['','选择本层设备'],...scope.machines.map(m=>[m.asset,paths.asset(m.asset)])],b?.asset):''
    if(a){
      panel.innerHTML=`<h3>${esc(a.id)}</h3><p>${kinds[a.kind]}，${a.machines.length} 台设备。${a.auto?'自动取景，未设图框。':''}</p>${button('enter','进入'+kinds[a.kind])}
        <h4>图框左上角与尺寸</h4>${pair(coord(a.x-scope.x,a.z-scope.z)+size(a))}
        ${button('move','连同设备一起移动')}${button('frame','只调整图框')}<p>只调整图框时，设备与子图框的全厂坐标不变。</p>${devices}`
    }else if(b){
      panel.innerHTML=`<h3>${esc(b.asset)}</h3>${devices}<p>全厂中心 X ${b.x}，Z ${b.z} mm</p><h4>本层中心坐标</h4>${pair(coord(b.x-scope.x,b.z-scope.z))}${spatial?assemblyFields(b,{input,size,pair,select,button}):button('position','调整设备')}${button('rotate','顺时针旋转 90°')}`
      if(spatial)wireAssembly(panel,b)
    }else{
      const version=catalog.find(t=>scope.version===`${t.uid} / v${t.revision}`)
      panel.innerHTML=`<h3>${esc(id===factory?model.name:id)}</h3><p>${scope.children.length} 个下级位置，${scope.machines.length} 台设备。</p>
        ${scope.version?`<p>实例来源：${version?title(version):esc(scope.version)}，后续修改独立保存。</p>`:''}
        ${id===factory?`<h4>厂房尺寸</h4>${pair(size(scope))}${button('hall','调整厂房尺寸')}`:`${button('parent','在上级调整本层图框')}<p>自动取景按现有占地显示。新增设备空间不足时，先扩大本层图框。</p>`}
        ${devices}<h4>本层编辑</h4><p>${spatial?'点选设备调整中心、朝向、包络和装配模型。可从图层切换车间或产线。':'选取虚线图框可进入下一级，拖动图框整体移动。浅灰为其他区域及库位，占地冲突按全厂检查。拖动吸附 100 mm，可输入精确毫米数。'}</p>`
    }
    panel.oninput=e=>{
      if(!e.target.matches('input,select:not([name=equipment])'))return
      if(!pending)panel.insertAdjacentHTML('beforeend',button('reset','放弃本次输入'))
      pending=true;verified=null;if(spatial&&el('.su-sample select'))paint();controls();notify('数值尚未应用。请使用右侧调整按钮，或切换选择放弃输入。')
    }
    const pickDevice=el('[name=equipment]')
    if(pickDevice)pickDevice.onchange=e=>pick(e.target.value?{device:e.target.value}:null)
  }
  function pick(key){if(action)return;selected=key;draw()}
  function enter(next,key=null){if(action||!areas.has(next))return;id=next;pick(key)}
  function begin(mode){
    if(spatial){spatial=false;draw()}
    pending=false;action=mode;stage.inert=true;panel.oninput=null;library();controls();panel.scrollTop=0
    for(const n of host.querySelectorAll('nav button,[name=scope],[data-child]'))n.disabled=true
  }
  function start(index,point={x:0,z:0}){
    if(action||busy)return
    const t=available()[+index]
    if(!t||!compatible(t,scope))return notify('请先进入对应的上级空间。',true)
    const box=templateBox(t);chosen=t;begin('add')
    panel.innerHTML=`<h3>${title(t)}</h3><p>放入 ${esc(id===factory?'工厂':id)}，${meta(t)}。${box.width} × ${box.depth} mm。</p>
      ${input('prefix',t.kind==='device'?'设备编号':kinds[t.kind]+'名称 / 编号前缀')}
      ${t.equipment.length?select('shift','目标班次',model.shifts.map(s=>[s.id,s.id]))+(model.operations.length?input('serial',t.equipment.length>1?'新实物序列号前缀':'新实物序列号'):''):''}
      ${pair(coord(point.x,point.z)+(t.kind!=='device'?size(box):''))}
      ${t.behavior?bindingFields(model,t.behavior):''}<p>新建独立能力组。${t.people} 个人员、${t.external} 条跨界通道不复制，内部通道默认关闭。</p>
      <div class="su-diff"></div><div class="cm-row">${button('cancel','取消')}${button('add','放入图中')}</div>`
    const diff=()=>{
      const fields=data(),{prefix,serial}=fields
      let error=''
      if(prefix?.trim()&&(!Object.hasOwn(fields,'serial')||serial.trim())){
        try{proposeSpace(model,id,{...fields,type:'add',template:t})}catch(e){error=e.message}
      }
      showPlacement(el('.su-board'),t,box,fields,!!error)
      const port=t.behavior
      const binding=fields.binding!=='apply'?'':port.ports?`将一起变更 ${port.ports.length} 道加工与空间。${fields.logistics==='enable'?'已选择启用内部通道。':''}`:`目标设备组：${prefix}-${port.machine}。${port.kit&&fields.handover==='instance'?'新交接点：'+(t.root===port.kit.point?prefix:prefix+'-'+port.kit.point)+'。':''}空间和工序将一起变更。`
      notify(error||binding||'图中高亮为拟放位置。以图框左上角定位，点击「放入图中」应用。',!!error)
      el('.su-diff').textContent=t.equipment.map((a,i)=>(prefix||'…')+(t.kind==='device'?'':'-'+a.id)+(serial?' / '+serial+(t.equipment.length>1?'-'+(i+1):''):'')).join('、')
    }
    if(t.behavior)wireBinding(panel,model,t.behavior,diff,internalLinks(t))
    panel.oninput=diff;diff();el('[name=prefix]').focus()
    if(matchMedia('(max-width:840px)').matches)panel.scrollIntoView({block:'start'})
  }
  function update(op,label,key){
    const next=proposeSpace(model,id,op)
    if(JSON.stringify(next)===JSON.stringify(model)){draw();return notify('位置与尺寸未变化。')}
    undo.push({model,id,selected,label});redo.length=0;verified=null;model=next;action='';panel.oninput=null;selected=key
    draw();notify(label+'。在本地编辑，尚未写入草稿。')
  }
  function move(key,point){
    if(action)return
    try{update({...point,type:key.region?'move':'device',id:key.region||key.device},`移动 ${key.region||key.device}`,key)}catch(e){fail(e)}
  }
  function restore(from,to){
    const prior=from.pop();to.push({model,id,selected,label:prior.label})
    ;({model,id,selected}=prior);verified=null;draw();notify('已更新本地组合，请重新预演。')
  }
  function browse(){
    begin('browse')
    panel.innerHTML=`<h3>全部模板版本</h3>${button('cancel','返回图纸')}${catalog.map((t,i)=>`<h4>${title(t)}</h4><p>${esc(t.owner)} / 草稿 ${t.generation} / ${esc(t.root)}<br>${meta(t)}。${t.behavior?'附带加工：'+esc(portTitle(t.behavior))+'。':''}${t.recipient?'共享给 '+esc(t.recipient):'项目私有'}。</p>${compatible(t,scope)?button('use-'+(blocks.length+i),'放入当前层'):`<p>请进入${({line:'车间',station:'产线',shop:'工厂'})[t.kind]}放置。</p>`}`).join('')||'<p>还没有模板。进入已保存的车间、产线或工位，选择「当前层存为模板」。</p>'}`
  }
  function capture(){
    if(undo.length||id===factory||action)return
    try{validateSpace(model)}catch(e){return fail(e)}
    begin('capture')
    const latest=new Map()
    for(const t of catalog)if(t.owner===project.id&&t.kind===scope.kind&&(!latest.has(t.name)||latest.get(t.name).revision<t.revision))latest.set(t.name,t)
    panel.innerHTML=`<h3>从草稿 ${generation} 提取</h3><p>${esc(id)}，含 ${scope.members.length} 个位置和 ${scope.machines.length} 台设备。排除人员、序列号、完整工艺路线、跨界通道及生产记录。</p>
      ${contractSelector(model,scope)}${select('existing','保存方式',[['','新建模板'],...[...latest.values()].map(t=>[t.name,`追加 ${t.name} v${t.revision+1}`])])}
      ${input('name','模板名称',id)}${select('recipient','本版本可见范围',[['','仅本项目'],...projects.map(p=>[p.id,'共享给 '+p.name])])}
      <p>仅保存到本 Studio。旧版本和已有实例不变，保存后不能覆盖。</p><div class="cm-row">${button('cancel','取消')}${button('store','保存模板版本')}</div>`
    wireContract(panel,model)
    el('[name=existing]').onchange=e=>{const n=el('[name=name]');n.value=e.target.value||id;n.readOnly=!!e.target.value}
    btn('store').onclick=async()=>{
      if(busy)return
      const f=data(),t=latest.get(f.existing),name=t?.name||f.name.trim()
      if(!name)return notify('请填写模板名称。',true)
      if(f.recipient&&!confirm(`将此版本共享给 ${projects.find(p=>p.id===f.recipient).name}，允许在该项目复用。继续？`))return
      saving=true;lock(true);notify('正在从已保存的工程定义提取…')
      const r=await api('/api/space-templates',{root:id,expected:generation,name,previous:t?.revision||0,recipient:f.recipient,behavior:f.behavior?JSON.parse(f.behavior):false})
      saving=false;lock(false)
      if(!r.ok)return notify(r.error,true)
      catalog.unshift(r.template);action='';draw();notify(`已保存 ${name} v${r.template.revision}，${meta(r.template)}。项目草稿未改变。`)
    }
  }
  async function preview(){
    lock(true);verified=null;if(spatial)paint();notify('正在编译并预演当前项目场景…')
    try{
      validateSpace(model)
      const c=await api('/api/compile',{model})
      if(!c.ok)throw Error(c.error)
      if(closed)return
      const r=await api('/api/preview',{source:c.source,scenario:run.scenario})
      if(!r.ok)throw Error(r.error)
      if(r.source!==c.source)throw Error('预演版本不一致。')
      verified=r;if(spatial)paint();notify(`预演${r.status.fulfilled?'完成':'未全部履约'}：${r.status.seq} 条事件，${r.status.time_ms} ms。尚未保存或发布。`,!r.status.fulfilled)
    }catch(e){fail(e)}finally{if(!closed)lock(false)}
  }
  function commit(){
    if(!verified||action||busy||pending||!undo.length)return
    if(!verified.status.fulfilled&&!confirm('本次预演未全部履约，仍保存草稿？'))return
    if(plan.provisional&&!confirm('将同时保存全厂自动排布的设备和库位，继续？'))return
    if(generation!==project.generation)return notify('草稿已变化，请重新打开。',true)
    saving=true;lock(true);el('#problem').textContent='';save(verified.source,run.scenario)
  }
  host.ondragstart=e=>{
    const item=e.target.closest('[data-unit]')
    if(!item||item.disabled)return e.preventDefault()
    e.dataTransfer.setData('application/o2mes-space',item.dataset.unit)
  }
  host.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||busy||b.disabled)return
    const {su,child,enter:target,unit}=b.dataset,f=data()
    try{
      if(unit!==undefined)return start(unit)
      if(child)return pick({region:child})
      if(target)return enter(target)
      if(su?.startsWith('use-')){action='';return start(su.slice(4))}
      switch(su){
        case 'view':spatial=!spatial;draw();return notify(spatial?'仅操作设计模型。选中设备可调整位置与装配。':'已返回平面。')
        case 'assembly':return update({...f,type:'device',id:selected.device,assembly:assemblyValue(f)},`装配 ${selected.device}`,selected)
        case 'undo':return restore(undo,redo)
        case 'redo':return restore(redo,undo)
        case 'enter':return enter(selected.region)
        case 'parent':return enter(scope.parent,{region:id})
        case 'capture':return capture()
        case 'browse':return browse()
        case 'preview':return preview()
        case 'reset':case 'cancel':action='';panel.oninput=null;draw();return notify('已返回图纸。')
        case 'add':return update({...f,type:'add',template:chosen},`放置 ${f.prefix}${f.binding==='apply'&&f.target?'，绑定 '+JSON.parse(f.target).join(' / '):''}${chosen.revision?' / '+chosen.name+' v'+chosen.revision:''}`,chosen.kind==='device'?{device:f.prefix.trim()}:{region:f.prefix.trim()})
        case 'position':case 'rotate':return update({...f,type:'device',id:selected.device,rotate:su==='rotate'},`调整 ${selected.device}`,selected)
        case 'frame':case 'move':return update({...f,type:su,id:selected.region},`调整 ${selected.region}`,selected)
        case 'hall':return update({...f,type:su},'调整厂房尺寸',null)
      }
    }catch(e){fail(e)}
  }
  draw();lock(true);notify('正在读取工程资产库…')
  Promise.all([api('/api/space-templates'),api('/api/projects')]).then(([r,p])=>{
    if(closed)return
    if(!r.ok||!p.ok)loadError=r.error||p.error
    catalog=r.templates||[];projects=(p.projects||[]).filter(x=>x.id!==project.id&&x.family==='factory')
    library();lock(false);notify(loadError||'选取图框进入下一层，或从左侧拖入积木。新设备须另行绑定工艺。',!!loadError)
  })
}
