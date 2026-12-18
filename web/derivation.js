import {$, esc, svg, seconds} from './ui.js'
import './derivation.css'
import {factoryFields,factoryProject} from './factory-start.js'

const opt=(id,label,selected=false)=>`<option value="${esc(id)}" ${selected?'selected':''}>${esc(label)}</option>`
const choice=(value,icon,title,detail)=>`<label class="start-choice">
  <input type="radio" name="start" value="${value}" ${value==='route'?'checked':''}>
  ${svg(icon)}<b>${title}</b><small>${detail}</small></label>`

function omissions(rows){
  if(!rows?.length)return ''
  return `<b>未转入工厂的节点与分支 · ${rows.length}</b><ul class="derivation-losses">${rows.map(x=>
    x.kind==='manual'?`<li>人工决定 · ${esc(x.from)}</li>`:
    `<li>${x.kind==='decision'?'人工分支':'异常分支'} · ${esc(x.from)} → ${esc(x.to)}　${esc(x.event)}${x.limit?'（限 '+x.limit+' 次）':''}</li>`).join('')}</ul>`
}

export function derivationSummary(t){
  if(!t?.mapping)return ''
  const generated=t.placeholders
  const pairs=rows=>rows.map(([a,b])=>esc(a)+' → '+esc(b)).join('，')
  return `<details class="derivation-record"><summary>来源映射 · ${t.mapping.length} 道工序，${t.losses.length} 项未转入</summary>
    <ul>${t.mapping.map(m=>`<li>${esc(m.source)} / ${esc(m.resource)} → ${esc(m.recipe)} / ${esc(m.operation)}
      · ${m.kind==='test'?'终检':'加工'} · ${m.machines.map(esc).join('、')}</li>`).join('')}</ul>
    <p>工厂补充 · ${t.generated.map(esc).join('、')}</p>${omissions(t.losses)}
    <b>建厂时生成的占位值</b><p>工位 · ${pairs(generated.stations)}</p>
    <p>证书 · ${pairs(generated.certificates)}</p>
    <p>投产前请核对遗漏分支，填写实际企业、工位、设备序列号、工号和有效证书，发布申请须附现场绑定确认单号。</p></details>`
}

// The server owns the conversion and chooses the saved generation. Do not
// transplant a preview or a production release from the active canvas.
export function startProject({modal,nameField,project,projects,templates,api,save,error,basic}) {
  const sources=projects.filter(p=>p.family==='plant')
  const cards=choice('route','Workflow','工艺路线','设计工序、资源与分支')+
    choice('new-factory','Database','自主建厂','填写物料、设备、人员与首件工艺')+
    choice('derive','GitBranch','从路线建厂','复用路线，补齐物料和检验')+
    choice('factory','Boxes','参考工厂','从完整工厂模板起步')
  let source, revision=0
  const body=`${nameField()}<div class="start-choices" role="radiogroup" aria-label="起始模型">${cards}</div>
    <div id="start-options"></div>
    <small>路线用于设计与仿真。生产模式仅发布已验收、复核的工厂模型。</small>`
  const spec=d=>({project:d.parent,expected:source.generation,route:d.route,material:d.material.trim(),
    product:d.product.trim(),quantity:Number(d.quantity),usage:Number(d.usage),inspection:d.inspection,
    rework:d.rework,limit:d.rework?Number(d.limit):0,normalOnly:!!d.normalOnly})
  const submit=async d=>{
    const name=d.projectName.trim()
    if(!name)return error('请输入项目名称')
    if(d.start==='new-factory')return save(factoryProject(name,d))
    if(d.start==='derive') {
      if(!source||source.project!==d.parent)return error('请先载入来源路线')
      return save({name,derive:spec(d)})
    }
    if(d.start==='factory')return save({name,template:d.template})
    if(d.template==='blank')return save({...basic(name),name})
    const data=await api('/api/example/'+d.template)
    if(!data.ok)return error(data.error)
    return save({name,source:data.source,selected:'main',cases:[{id:'main',title:'主场景',scenario:data.scenario}]})
  }
  modal('新建制造项目',body,'创建并打开',submit,true)
  const form=$('modal-form'), options=$('start-options'), confirm=form.querySelector('[type=submit]')
  const get=name=>form.elements.namedItem(name)
  const data=()=>Object.fromEntries(new FormData(form))
  const current=()=>source.routes.find(r=>r.id===get('route').value)
  const clear=()=>{
    revision++
    error('')
    if($('trial-result'))$('trial-result').textContent=''
    $('trial-mapping')?.replaceChildren()
  }
  function rework(){
    const lines=current().steps
    const steps=get('inspection').value==='last'?lines.slice(0,-1):lines
    get('rework').innerHTML=opt('','不设返工')+steps.filter(s=>s.id!=='-').map(s=>opt(s.id,'返回 '+s.id)).join('')
    get('limit').disabled=true
  }
  function route(){
    const r=current()
    confirm.disabled=!r?.steps.length
    const box=$('route-mapping')
    if(confirm.disabled) {
      box.innerHTML='<p>这条路线的正常路径需要人工决定或未覆盖所有设备工序。请先在行为建模中核对完工路径，或选择其他路线。</p>'+omissions(r?.losses)
      return
    }
    const last=r.steps.at(-1)
    box.innerHTML=`<div class="route-map">
      <small>已保存路线 · 模型 v${source.version} · ${source.generation?'草稿第 '+source.generation+' 代':'初始草稿'}</small>
      <div>${r.steps.map(s=>`<span><b>${esc(s.id)}</b><small>${esc(s.resource)} × ${s.capacity} · ${seconds(s.duration)} s</small></span>`).join(svg('ChevronRight'))}</div>
      </div>
      ${r.flows.length?`<div class="branch-note">${omissions(r.losses)}<label><input type="checkbox" required name="normalOnly">
        仅提取正常完工路径。原人工决定与异常分支留在来源项目，工厂按实测处置，可在下方另设返工。</label></div>`:''}
      <div class="derive-row four">
        <label>原料编码<input required maxlength="100" name="material" value="RAW-01"></label>
        <label>成品编码<input required maxlength="100" name="product" value="FG-01"></label>
        <label>单件用料（件）<input required type="number" name="usage" min="1" max="100000" value="1"></label>
        <label>试制数量（件）<input required type="number" name="quantity" min="1" max="10000" value="2"></label>
      </div>
      <div class="derive-row three">
        <label>终检方式<select name="inspection">${opt('append','追加终检 · 1 s')}${last.capacity===1?opt('last','末道作终检 · '+last.id):''}</select></label>
        <label>不合格处置<select name="rework"></select></label>
        <label>返工上限<input type="number" min="1" max="100" name="limit" value="1" required></label>
      </div>
      <small>车间 → 产线 → 每台设备一个工位，原料位 RM、成品位 FG。示例岗位全天班，终检要求不合格数为 0，包装 1 s。来料和读数仅用于仿真。</small>
      <div class="derive-trial"><button type="button" id="try-route" class="btn">${svg('Play')}预演试制</button><output id="trial-result"></output></div>
      <div id="trial-mapping"></div>`
    rework()
    get('inspection').onchange=rework
    get('rework').onchange=()=>{get('limit').disabled=!get('rework').value}
    $('try-route').onclick=async()=>{
      if(!form.reportValidity())return
      clear()
      const stamp=revision,d=data()
      $('trial-result').textContent='正在编译和仿真…'
      const result=await api('/api/derive',{name:d.projectName.trim(),derive:spec(d)},d.parent)
      if(revision!==stamp||!form.isConnected)return
      if(!result.ok){$('trial-result').textContent='';return error(result.error)}
      const s=result.status
      $('trial-mapping').innerHTML=derivationSummary(result.derivation)
      $('trial-result').textContent=`入库 ${s.serial} 件 · ${s.verification.checked} 次派工 · ${seconds(s.time_ms)} s · ${result.cases.length} 个场景`
    }
  }
  async function load(){
    clear()
    source=null
    confirm.disabled=true
    get('route').innerHTML=opt('','读取中…')
    $('route-mapping').replaceChildren()
    const parent=get('parent').value
    const result=await api('/api/routes',null,parent)
    if(!form.isConnected||get('parent')?.value!==parent)return
    if(!result.ok){get('route').innerHTML='';return error(result.error)}
    source=result
    get('route').innerHTML=source.routes.map(r=>opt(r.id,r.id)).join('')
    route()
  }
  function choose(){
    const start=get('start').value
    confirm.disabled=false
    source=null
    if(start==='new-factory'){
      options.innerHTML=factoryFields()
      return
    }
    if(start==='derive'){
      options.innerHTML=`<div class="derive-row"><label>来源项目<select name="parent">
        ${sources.map(p=>opt(p.id,p.name,p.id===project.id)).join('')}</select></label>
        <label>工艺路线<select name="route"></select></label></div><div id="route-mapping"></div>`
      get('parent').onchange=load
      get('route').onchange=route
      return load()
    }
    options.innerHTML=start==='factory'
      ? `<label>工厂模板<select name="template">${templates.map(t=>opt(t.id,t.name+' · '+t.count+' 个场景',t.id===project.template)).join('')}</select></label>
         <p>使用内置的工厂模型、完整验收集和岗位应用。要沿用现有草稿，请选择“复制当前项目”。</p>`
      : `<label>路线模板<select name="template">
          <option value="blank">单设备起步</option>
          <option value="review">轴件复核 · 返修回车削</option>
          <option value="retest">轴件复核 · 直接复检</option></select></label>
         <p>先在画布编排工序并运行仿真。保存后可从项目菜单选择“从路线建厂”，补齐物料、岗位、终检与入库。</p>`
  }
  form.oninput=clear
  for(const input of form.querySelectorAll('[name=start]'))input.onchange=choose
  choose()
}
