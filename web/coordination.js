import {esc} from './ui.js'
import {allocations,canDose,timing,trialEntries,sourcePorts,targetPorts,acceptsInput,portKey} from './coordination-model.js'
import './coordination.css'

const text=(v)=>esc(v||'—')
const select=(key,label,options,value)=>`<label>${esc(label)}<select name="${key}">${options.map(([id,label])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`).join('')}</select></label>`
const numeric=(key,label,value,min=1)=>`<label>${esc(label)}<input type="number" name="${key}" min="${min}" step="1" value="${value}"></label>`
const pick=[['','请选择']]
const path=(model,id)=>{
  const names=[]
  for(let p=model.places.find(x=>x.id===id);p;p=model.places.find(x=>x.id===p.parent))names.unshift(p.id)
  return names.join(' / ')
}
export function kitFields(model,op){
  const kit=op.kitStandards[0]
  if(!kit)return ''
  return select('point','配送交接点',model.places.filter(p=>['line','station'].includes(p.kind)).map(p=>[p.id,path(model,p.id)]),kit.point)+
    select('exchange','换批规则',[['same-sku','同物料换批'],['forbidden','禁止换批']],kit.exchange)+
    '<p>交接点须覆盖全部候选设备。试制场景的送达指令不会随设计自动改写。</p>'
}
export function materialForm(model,recipe,part){
  const a=allocations(model,recipe).find(x=>x.part.id===part)
  const shared=model.recipes.filter(r=>r.part===recipe.part).length>1
  const label=`每件定额 (${a.part.unit})`
  return `<h3>${esc(a.part.label)} / ${esc(part)}</h3><p>从 ${esc(path(model,a.part.bin))} 领料，按单件分配。输入 0 移除此工序的用量。</p>
    <input type="hidden" name="material" value="${esc(part)}">${shared?`<input type="hidden" name="quota" value="${a.qty}"><p>多版本共用定额 ${a.qty} ${esc(a.part.unit)}，此处不改总量。</p>`:numeric('quota',label,a.qty)}
    ${recipe.steps.map((s,i)=>{
      if(!canDose(model,s))return ''
      const l=a.lines.find(x=>x.op===s.id)
      return `<h4>${esc(s.id)}</h4><div class="cm-fields">${numeric('amount'+i,'每件用量',l?.qty||0,0)}${select('timing'+i,'实耗时点',pick.concat(Object.entries(timing).filter(([k])=>k!=='dispatch')),l?.timing)}</div>`
    }).join('')}<p>仅列有人、确认开工的加工工序。内核继续校验工艺、配送和执行约束。</p>`
}
const movement={prepared:'备料',delivered:'送达',returned:'退回','exchanged-in':'换入','exchanged-out':'换出'}
function ledger(trial,recipe,op){
  if(!trial)return '<p>编译并预演后，按工单查看物流和实耗记录。</p>'
  const lines=trialEntries(trial,recipe.id,op.id)
  if(!lines.length)return '<p>本次预演没有该工序的配送或实耗凭据。</p>'
  const head=['工单 / 生产批','时间','物料 / 来源批','物流动作','登记实耗','凭据']
  return `<div class="co-scroll"><table class="co-log"><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${lines.map(({job,category,row:r})=>{
    const logistics=category==='logistics',qty=r.qty+' '+r.unit
    return `<tr><td>${esc(job)}<small>${text(r.wip)}</small></td><td>${r.time_ms} ms</td><td>${esc(r.part)}<small>${text(logistics?r.source:r.lot)}</small></td>
      <td>${logistics?esc((movement[r.action]||r.action)+' '+qty):'—'}</td><td>${logistics?'—':esc(qty)}</td><td>${text(r.reference)}${r.delivery?`<small>送达 ${text(r.delivery.reference)}</small>`:''}</td></tr>`
  }).join('')}</tbody></table></div><p>每行是一笔记录，送达不等于实耗。返工追加和冲销另查工单履历，不在此计算净耗。</p>`
}
function constraintText(c){
  return c?`${c.type} / ${c.material}${c.diameter!=null?` / 直径 ${c.diameter} ${c.unit}，公差 ${c.tolerance} ${c.unit}`:''}`:''
}
export function coordination(model,recipe,op,trial){
  const product=model.parts.find(p=>p.id===recipe.part),rows=allocations(model,recipe)
  const products=model.parts.filter(p=>model.recipes.some(r=>r.part===p.id))
  const left=`<h3>产品与物料</h3>${select('coProduct','产品',products.map(p=>[p.id,p.id+' / '+p.label]),product.id)}<p>每 ${esc(product.unit)} 用量，成品库位 ${esc(product.bin)}</p>
    <h4>制造清单 MBOM</h4>${rows.map(({part:p,qty},i)=>`<div class="co-material"><button type="button" data-material="${i}">${esc(p.label)}<small>${esc(p.id)}　${qty} ${esc(p.unit)} / ${esc(p.bin)}</small></button>${products.some(x=>x.id===p.id)?`<button type="button" data-subpart="${esc(p.id)}">查看子件工艺</button>`:''}</div>`).join('')||'<p>该产品没有子件。</p>'}`
  const table=`<div class="co-title"><h3>${esc(product.label)}</h3><p>${esc(recipe.id)}　每 ${esc(product.unit)} 的工序定额</p></div>
    <div class="co-scroll"><table class="co-table"><thead><tr><th>工序 / 设备组</th>${rows.map(a=>`<th>${esc(a.part.id)}<small>${a.qty} ${esc(a.part.unit)}</small></th>`).join('')}<th>交接点</th></tr></thead><tbody>
    ${recipe.steps.map((s,n)=>{
      const groups=s.requires.filter(r=>model.pools.some(p=>p.id===r.pool&&p.kind==='machine')).map(r=>r.pool)
      return `<tr ${s===op?'class="co-active"':''}><th><button type="button" data-select-step="${n}" aria-pressed="${s===op}">${esc(s.id)}<small>${text(groups.join(' / '))}</small></button></th>
        ${rows.map((a,i)=>{const l=a.lines.find(l=>l.op===s.id);return `<td>${l?`<button type="button" data-select-step="${n}" data-alloc="${i}" title="${esc(a.part.label)}">${l.qty}<small>${esc(timing[l.timing])}</small></button>`:'—'}</td>`}).join('')}
        <td>${text(s.kitStandards[0]?.point)}</td></tr>`
    }).join('')}</tbody></table></div><p>点击用量调整分配；整行投料、装配位与默认投料保留原定义。</p><h4>${esc(op.id)} / 预演凭据</h4>${ledger(trial,recipe,op)}`
  const machine=op.requires.filter(r=>model.pools.some(p=>p.id===r.pool&&p.kind==='machine'))
  const resources=model.assets.filter(a=>machine.some(p=>p.pool===a.pool))
  const kit=op.kitStandards[0],constraint=op.bindings[0]||op.activities[0]
  const semantic=trial?.status.ir?.find(x=>x.recipe===recipe.id&&x.op===op.id)?.semantic
  const accepted=semantic?.candidates?.filter(c=>c.accepted).map(c=>c.asset)
  const dispatched=trial?.events.filter(({event:e})=>e[0]==='dispatched'&&e[10]===recipe.id&&e[3]===op.id)
  const right=`<h3>${esc(op.id)}</h3><p>准备 ${op.setup} ms，周期 ${op.cycle} ms，容量 ${op.capacity}</p>
    <h4>联合资源要求</h4><p>${esc(op.requires.map(r=>r.pool).join(' / '))}</p>
    ${resources.map(a=>`<div class="co-path"><b>${esc(a.id)}</b><p>${esc(path(model,a.place))}</p></div>`).join('')||'<p>未匹配设备组。</p>'}
    <p>按能力组展示位置，不代表资格或派工。</p>
    ${constraint?`<p>${esc(constraintText(constraint))}</p>`:''}
    ${accepted?`<p>编译匹配：${text(accepted.join('、'))}</p>`:''}
    ${dispatched?`<p class="cm-evidence">预演派工 ${dispatched.length} 次　${esc([...new Set(dispatched.map(x=>x.event[4]).filter(Boolean))].join('、'))}</p>`:''}
    <h4>线边配送</h4><p>${kit?esc(`${kit.point} / ${kit.exchange==='same-sku'?'同物料换批':'禁止换批'}`):'未绑定配送标准'}</p>
    <button type="button" data-cm="params">${kit?'修改资源与交接点':'修改节拍与资源'}</button><h4>本工序用料</h4>${rows.flatMap(a=>a.lines.filter(l=>l.op===op.id).map(l=>`<p>${esc(a.part.label)}　${l.qty} ${esc(a.part.unit)}<br>${esc(path(model,a.part.bin))}${l.feed?.station&&l.feed.station!=='-'?`<br>装配位 ${esc(l.feed.station)} / ${esc(l.feed.sourceRecipe)}`:''}</p>`)).join('')||'<p>没有分配本工序的用料。</p>'}`
  return {left,table,right,rows}
}

export function contractSelector(model,scope){
  return select('behavior','附带加工定义（可选）',[['','仅空间与资源'],...sourcePorts(model,scope).map(p=>[JSON.stringify(p),`${p.recipe} / ${p.step||p.steps.join(' → ')}`])])+
    '<div class="co-summary"></div><p>可选单道加工或连续工艺段。随版本共享节拍、能力、技能、物料定额、交接点、产出单位及所选末检要求。不复制人员、校准和审批记录。</p>'
}
export function wireContract(panel,model){
  const input=panel.querySelector('[name=behavior]')
  input.onchange=()=>{
    const req=input.value&&JSON.parse(input.value),box=panel.querySelector('.co-summary')
    if(!req)return box.replaceChildren()
    const recipe=model.recipes.find(r=>r.id===req.recipe)
    box.innerHTML=(req.steps||[req.step]).map((id,i)=>{
      const op=recipe.steps.find(s=>s.id===id),spec=model.executions[0]?.standards.find(x=>x.id===op.controls[0]?.standard)
      return `<div class="co-stop"><b>${i+1}　${esc(id)}</b><p>${spec?gateText(spec,op.rework,op.limit):`${esc(op.requires.map(r=>r.pool).join(' / '))}，${op.cycle} ms，${op.doses.length} 个输入`}</p></div>`
    }).join('')
  }
}
const gateText=(g,back,limit)=>`${esc(g.id)} v${g.revision}，${g.lower}–${g.upper} ${esc(g.unit)}。${limit?`返工至 ${esc(back)}，限 ${limit} 次。`:'不返工。'}`
export const portTitle=p=>p.ports?[...p.ports.map(x=>x.step),...(p.gate?[p.gate.step]:[])].join(' → '):p.step
export function bindingFields(model,port){
  if(port.ports){
    const any=targetPorts(model,port).length
    return `<h4>复合单元 / ${esc(portTitle(port))}</h4><p>按顺序替换 ${port.ports.length} 道加工的设备组与参数。${port.gate?'末检沿用目标规范、量具、人员及审批。复制的检测设备不参与末检。':''}</p>`+
      select('binding','复用方式',[['','只放置空间'],...(any?[['apply','绑定连续工艺段']]:[])])+
      (any?'<div class="co-ports"></div>':'<p>没有兼容的连续工序。请核对用料、开工方式、检验规范和返工位置。</p>')
  }
  const targets=targetPorts(model,port)
  return `<h4>加工定义 / ${esc(port.step)}</h4><p>${esc(port.machine)}，${esc(port.skill||'无人员槽')}，${port.inputs.length} 个用料端口。产出按 ${esc(port.output.unit)} 计。${esc(constraintText(port.constraint))}</p>`+
    select('binding','复用方式',[['','只放置空间'],...(targets.length?[['apply','绑定现有工序']]:[])])+
    (targets.length?'<div class="co-ports"></div>':'<p>没有同产出类型、单位、开工模式及端口数的可绑定工序。</p>')
}
export function wireBinding(panel,model,port,diff,links=[]){
  const mode=panel.querySelector('[name=binding]'),box=panel.querySelector('.co-ports')
  if(!box)return
  const targets=targetPorts(model,port),key=portKey
  mode.onchange=()=>{
    box.replaceChildren()
    if(mode.value!=='apply')return diff()
    box.innerHTML=select('target','产品 / 工艺 / 目标工序',pick.concat(targets.map(t=>[key(t),`${t.product.id} / ${t.recipe.id} / ${t.ops?t.ops.map(s=>s.id).join(' → '):t.op.id}`])))+'<div class="co-bind"></div>'
    const target=box.querySelector('[name=target]')
    target.onchange=()=>{
      const t=targets.find(t=>key(t)===target.value),form=box.querySelector('.co-bind')
      if(!t){form.replaceChildren();return diff()}
      const fields=(p,op,k)=>`<p>原资源：${esc(op.requires.map(r=>r.pool).join(' / '))}。新设备组：实例前缀-${esc(p.machine)}。</p>`+
        (p.skill?select(k+'skill','目标技能（来源 '+p.skill+'）',pick.concat(model.pools.filter(q=>q.kind==='skill').map(q=>[q.id,q.id]))):'')+
        p.inputs.map((d,i)=>select(k+'port'+i,`${d.part} / ${d.qty} ${d.unit} / ${timing[d.timing]}`,pick.concat(op.doses.filter(v=>acceptsInput(model,v,d)).map(v=>[v.part,v.part+' / '+itemLabel(v.part)])))).join('')+
        `<div class="cm-fields">${numeric(k+'setup','准备 ms',p.setup,0)+numeric(k+'cycle','周期 ms',p.cycle)+numeric(k+'capacity','单次容量',p.capacity)}</div>`+
        (p.kit?select(k+'handover','配送交接点',pick.concat([['instance','使用新实例内的交接点'],['target','沿用目标：'+op.kitStandards[0].point]]))+'<p>交接点须覆盖新设备。送达指令不会自动修改。</p>':'')
      const itemLabel=id=>model.parts.find(x=>x.id===id).label
      form.innerHTML='<p>保留目标工艺版本、开工及异常策略。</p>'+(!t.ops?fields(port,t.op,''):
        port.ports.map((p,i)=>`<div class="co-stop"><b>${i+1}　${esc(p.step)} → ${esc(t.ops[i].id)}</b>${fields(p,t.ops[i],`s${i}_`)}</div>`).join('')+
        (t.check?`<div class="co-stop"><b>${t.ops.length}　${esc(t.check.step)}</b><p>${gateText(t.check,t.ops.at(-1).rework,t.check.limit)}</p>${select('gauge','核对目标检验与返工',pick.concat([[t.check.gauge,'确认沿用量具 '+t.check.gauge]]))}</div>`:'')+
        (links.length?select('logistics','内部通道：'+links.map(l=>l.id).join('、'),[['','保持关闭'],['enable','按来源参数启用以上通道']]):''))
      diff()
    }
    diff()
  }
}
