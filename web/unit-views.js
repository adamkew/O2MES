import {hierarchy} from './hierarchy.js'
import {esc,svg} from './ui.js'
import {timing} from './coordination-model.js'
import {callsFor,candidates,matchesPort,stageNumber,commonPlaces} from './unit-model.js'

const kinds={run:'加工',inspect:'检验',test:'试验',pack:'包装',first:'首件',heat:'热处理'}
const modes={uncontrolled:'派工开工',confirmed:'确认开工',direct:'直接开工'}
const byId=(xs,id)=>xs.find(x=>x.id===id)
export const button=(action,label,icon='',disable=false)=>`<button type="button" data-nu="${action}" ${disable?'disabled':''}>${icon?svg(icon):''}${label}</button>`
const option=(value,text,selected)=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(text)}</option>`
const select=(key,label,value,items,hint='请选择',disabled=false)=>`<label>${esc(label)}<select name="${key}" ${disabled?'disabled':''}>${hint?option('',hint,value):''}${items.map(x=>Array.isArray(x)?option(...x,value):option(x,x,value)).join('')}</select></label>`
const input=(key,label,value,placeholder='',max=0,disabled=false)=>`<label>${esc(label)}<input name="${key}" value="${esc(value)}" ${max?`type="number" min="1" max="${max}" step="1"`:'maxlength="100"'} placeholder="${esc(placeholder)}" ${disabled?'disabled':''}></label>`
const gateText=(check,back,limit,backIndex=-1)=>!check?'':`<div class="nu-gate"><b>${esc(check.standard)} v${check.revision}　${check.lower}–${check.upper} ${esc(check.unit)}</b>
  <p>单特性全检 / ${check.inspector==='fixed'?'指定检验员':'检验员池'}${check.recheck==='yes'?' / 兼作复检':''}</p>
  ${limit?`<strong>${svg('RotateCcw')} 不合格退回 <span data-back="${backIndex}">${esc(back)}</span>，限 ${limit} 次</strong>`:''}</div>`
const unitLabel=d=>`${d.id} v${d.revision}`
const detail=(k,v)=>`<dt>${k}</dt><dd>${esc(v)}</dd>`
const portLine=p=>p.uses.map(u=>`${u.stage} / ${u.qty} ${p.unit} / ${timing[u.timing]}`).join('；')
const empty=(title,hint)=>`<div class="nu-empty">${svg('Workflow')}<h3>${title}</h3><p>${hint}</p></div>`
const headline=(title,caption)=>`<h3>${esc(title)}</h3><p>${esc(caption)}</p>`

function routePicker(m,d,deploy){
  const paths=hierarchy(m),route=byId(m.recipes,d.recipe),locked=deploy||!!d.editing
  return `<aside class="nu-left"><h3>工艺选段</h3>
    ${select('recipe','产品 / 工艺版本',d.recipe,m.recipes.map(r=>[r.id,paths.recipe(r.id)]),'请选择工艺',locked)}
    ${route?`<p>${esc(paths.recipe(route.id))}<br>${route.steps.length} 道工序</p>
    ${locked?'<p>已锁定本次选段</p>':'<p>先点起点，再点终点。只选一道可直接配置。</p>'}
    <div class="nu-route">${route.steps.map((s,i)=>{
      const c=callsFor(m,route.id,s.id),picked=d.start>=0&&i>=d.start&&i<=d.end
      return `<button type="button" data-pick-step="${i}" aria-pressed="${picked}" ${locked||c?'disabled':''}><span>${stageNumber(i)}　${esc(s.id)}</span><small>${c?esc(c.id):picked?(d.start===d.end?'已选':i===d.start?'起点':i===d.end?'终点':'段内'):kinds[s.kind]}</small></button>`
    }).join('')}</div>${!locked&&d.start>=0?button('clear','重新选段','RotateCcw'):''}`:m.recipes.length?'<p>请选择产品下的工艺版本，再选起止工序。</p>':'<p>请先在工艺维护中建立路线。</p>'}</aside>`
}
function routeMap(m,d){
  const route=byId(m.recipes,d.recipe)
  if(!route)return empty('选择目标工艺','工序、用料和检验要求将从工厂模型中读取。')
  return `${headline(route.id+' / 工艺路线','选择连续的加工工序，可包含最后一道全检。不会复制工序。')}
    ${route.steps.map((s,i)=>{
      const owner=callsFor(m,route.id,s.id)
      return `<button type="button" class="nu-stage" data-pick-step="${i}" ${owner?'disabled':''}><span class="nu-num">${stageNumber(i)}</span><span><b>${esc(s.id)}</b><small>${esc(s.requires.map(r=>r.pool).join(' / '))}</small></span><span>${owner?esc(owner.id):`${kinds[s.kind]}　${s.cycle} ms`}</span></button>`
    }).join('')}`
}
function slotMap(m,ir,d,deploy){
  const {span,fields:f}=d
  if(!span)return routeMap(m,d)
  const def=byId(m.unitDefinitions,d.definition)
  const paths=hierarchy(m)
  const rows=span.stages.map((stage,i)=>{
    const {op,mode,skill,gauge,checks,back,pool}=stage
    const assets=candidates(m,ir,span,stage,f.place)
    const list=paths.machines(assets)
    const bind=deploy?`<div class="nu-fields">${select('assets.'+i,gauge?'量具核对':'设备 / '+pool,f.assets[i],list,!f.place?'请先选所属空间':list.length?gauge?'核对 '+gauge:'选择设备':'无匹配设备',!f.place||!!d.reuse)}
      ${skill==='-'?'<p>无技能要求</p>':select('skills.'+i,'技能核对',f.skills[i],[skill],'选择技能',!!d.reuse)}</div>`:''
    const material=op.doses.map(x=>`${x.part} × ${x.qty} ${byId(m.parts,x.part).unit}（${timing[x.timing]}）`).join('，')
    const point=op.kitStandards[0]?.point
    return `<div class="nu-stage nu-edit-stage"><span class="nu-num">${stageNumber(i)}</span><div>
      <div class="nu-row"><h4>${esc(op.id)}</h4><small>${kinds[op.kind]} / ${modes[mode]} / ${op.cycle} ms</small></div>
      ${deploy||def?`<p>槽位：${esc(f.stages[i])}　${esc(pool)}${skill==='-'?'':' / '+esc(skill)}</p>`:input('stages.'+i,'槽位 '+stageNumber(i),f.stages[i])}
      ${material?`<p>${esc(material)}</p>`:''}${point?`<p>配送交接：${esc(paths.place(point))}</p>`:''}
      ${gateText(checks[0],back<0?'':f.stages[back],op.limit,back)}${bind}</div></div>`
  }).join('')
  return `${headline(deploy?'逐槽绑定':'单元工序',`${span.product.label} / ${span.recipe}　${span.stages.length} 道工序`)}
    <div class="nu-terminal">${svg('ArrowDownToLine')} 入口　${span.inputs.length} 个用料端口</div>${rows}
    <div class="nu-terminal">${svg('ArrowRight')} 在制交接　<span data-output>${esc(f.output||'待命名')}</span> / ${esc(span.product.unit)}</div>`
}
function definitionForm(m,d){
  const def=byId(m.unitDefinitions,d.definition),f=d.fields
  const choice=select('definitionChoice','定义来源',d.definition,m.unitDefinitions.map(x=>[x.id,unitLabel(x)]),'从选段新建',!!d.editing)
  if(!d.span)return `<h3>定义与端口</h3>${choice}${def?`<p>${def.stages.length} 道槽位：${esc(def.stages.map(s=>s.id).join(' → '))}</p>`:''}<p>选好工序后，按实际分次用料建立输入端口。单元输出不等于入库。</p>`
  const inputs=def?def.inputs.map(p=>`<div><b>${esc(p.id)}</b><p>${esc(portLine(p))}</p></div>`):d.span.inputs.map(({part,uses},i)=>`<div>${input('ports.'+i,`输入 ${i+1} / ${part.id}`,f.ports[i])}<p>${esc(part.label)}　${esc(uses.map(u=>`槽位 ${stageNumber(u.index)}：${u.qty} ${part.unit} / ${timing[u.timing]}`).join('；'))}</p></div>`)
  return `<h3>定义与端口</h3>${choice}${def?`<p>复用 ${esc(unitLabel(def))}，不改写原定义。</p>`:`<div class="nu-fields nu-id">${input('definition','定义编号',f.definition,'填写可复用的名称')}${input('revision','版次',f.revision,'',2147483647)}</div>`}
    <h4>物料输入</h4>${inputs.join('')||'<p>本段没有分次用料。</p>'}
    ${def?`<p>在制输出：${esc(f.output)} / ${esc(d.span.product.unit)}</p>`:input('output','在制输出 / '+d.span.product.unit,f.output,'填写交接物名称')}
    <p>数量、时点和质量要求随目标工序核对。调整定额请先使用「用料与资源」。</p>
    ${d.problem?`<p class="nu-warn">${esc(d.problem)}</p>`:''}<div class="nu-row nu-next">${!def?button('define','仅加入定义','Plus'):''}${button('deploy','配置实例','ChevronRight',!!d.problem)}</div>`
}
function deploymentForm(m,ir,d){
  const {span,fields:f,contract}=d
  const paths=hierarchy(m)
  const locations=commonPlaces(m,span.stages.map(s=>candidates(m,ir,span,s)))
  const choices=m.unitInstances.filter(x=>x.definition===d.definition&&x.revision===contract.revision)
  const fixed=!!d.reuse
  const materials=contract.inputs.map((port,i)=>{
    const matches=span.inputs.filter((x,j)=>d.definition?matchesPort(port,x,f.stages):i===j)
    return `<div>${select('parts.'+i,'输入 / '+port.id,f.parts[i],matches.map(x=>[x.part.id,x.part.id+' / '+x.part.label]),'核对物料')}<p>${esc(portLine(port))}</p></div>`
  }).join('')
  return `${headline('部署实例',unitLabel(contract))}
    ${choices.length&&!d.editing?select('reuse','实例来源',d.reuse,choices.map(x=>[x.id,paths.place(x.place)+' / '+x.id]),'新建实例'):''}
    ${fixed?'<p class="nu-warn">共用已有实例的设备和在制限额，资源绑定只读。</p>':''}
    <div class="nu-fields">${input('instance','实例编号',f.instance,'现场单元名称',0,fixed||!!d.editing)}${input('limit','在制上限（批）',f.limit,'',10000,fixed)}</div>
    ${select('place','所属空间',f.place,paths.spaces(locations),'选择设备所在的共同范围',fixed)}
    ${!locations.length?'<p class="nu-warn">没有能覆盖全部设备和交接点的空间，请核对位置或缩小选段。</p>':''}
    ${input('call','调用编号',f.call,'此工艺段的唯一名称',0,!!d.editing)}
    ${materials||'<p>无需映射输入物料。</p>'}<p>在制输出：${esc(f.output)} / ${esc(span.product.unit)}。技能不授予人员资格，量具仍需校准。</p>
    <div class="nu-row nu-next">${button('design','上一步')}${button('apply',d.editing?'应用调整':'加入设计','Check')}</div>`
}
export function editor(m,ir,d,deploy){
  return `<div class="nu-body">${routePicker(m,d,deploy)}<section class="nu-map">${slotMap(m,ir,d,deploy)}</section><aside class="nu-right">${deploy?deploymentForm(m,ir,d):definitionForm(m,d)}</aside></div>`
}

export function catalog(m,current,changes){
  const paths=hierarchy(m)
  const defs=m.unitDefinitions,d=byId(defs,current)||defs[0]
  const library=defs.map((x,i)=>`<button type="button" data-definition="${i}" aria-pressed="${x===d}"><span>${esc(unitLabel(x))}</span><small>${x.stages.length} 道工序 / ${m.unitInstances.filter(a=>a.definition===x.id).length} 个实例</small></button>`).join('')
  const map=d?`${headline(unitLabel(d),`${d.inputs.length} 个物料输入 / ${d.stages.length} 个槽位`)}
    ${d.inputs.map(p=>`<p>${esc(p.id)}　${esc(portLine(p))}</p>`).join('')}
    ${d.stages.map((s,i)=>`<div class="nu-stage"><span class="nu-num">${stageNumber(i)}</span><div><h4>${esc(s.id)}</h4><p>${kinds[s.kind]} / ${modes[s.start]}</p>${gateText(s.checks[0],s.rework,s.limit)}</div></div>`).join('')}
    <div class="nu-terminal">在制输出　${esc(d.outputs[0].id)} / ${esc(d.outputs[0].unit)}</div>${button('reuseDef','用此定义配置实例','Component')}`:empty('尚无单元定义','从一段已有工艺开始，也可只创建定义，暂不部署。')
  const instances=d?m.unitInstances.filter(x=>x.definition===d.id).map(x=>{
    const calls=m.unitCalls.filter(c=>c.instance===x.id)
    return `<section>${headline(x.id,`${paths.place(x.place)} / 在制上限 ${x.wipLimit} 批`)}<dl>${x.equipment.map(e=>detail(e.stage,`${paths.asset(e.asset)}${e.skill==='-'?'':' / '+e.skill}`)).join('')}</dl>
      ${calls.map(c=>`<h4>${esc(c.id)}</h4><p>${esc(c.recipe)}：${esc(c.links.map(l=>l.step).join(' → '))}</p>
        ${c.materials.map(p=>`<p>${esc(p.port)} → ${esc(p.part)}</p>`).join('')}<button type="button" data-edit-call="${m.unitCalls.indexOf(c)}">调整部署</button>`).join('')||'<p>尚未绑定工艺调用。</p>'}</section>`
  }).join(''):''
  return `<div class="nu-body"><aside class="nu-left"><h3>单元定义 / ${defs.length}</h3>${button('new','新建单元','Plus')}${library}
    ${changes.length?`<h3>本次变更</h3>${changes.map(x=>`<p>${esc(x.summary)}</p>`).join('')}`:''}</aside><section class="nu-map">${map}</section>
    <aside class="nu-right"><h3>实例与调用</h3>${instances||'<p>仅创建定义不会产生派工。配置实例并加入工艺调用后再预演。</p>'}</aside></div>`
}
