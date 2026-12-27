import {badge,block,esc,flow,head,note,row,show,table,unique} from './shared.js'

const controlName=id=>({plc:'PLC',manual:'手工'}[id]||id||'未列出')
export const types={machine:'设备',skill:'技能',fixture:'工装',tool:'工具'}
const requirements=step=>Object.entries(types).flatMap(([kind,label])=>{
  const names=step.needs.filter(n=>n.kind===kind).map(n=>n.name)
  return names.length?[`${label}：${names.join('、')}`]:[]
})
const feedsOf=(route,id)=>route.steps.flatMap(s=>s.feeds.filter(f=>f.part===id))
const sources=(route,id)=>unique(feedsOf(route,id).map(f=>f.recipe).filter(r=>r!=='-'))
const subpart=(catalog,id)=>catalog.components.find(p=>p.id===id)

// Compare explicit declarations only. A route's position in the catalog is not a preference.
function features(route,product,catalog){
  const values=new Map([['工序顺序',route.steps.map(s=>s.name).join(' → ')]])
  for(const s of route.steps){
    values.set(s.name+' · 控制',controlName(s.control))
    values.set(s.name+' · 能力',requirements(s).join('，'))
    if(s.identify)values.set(s.name+' · 核验',s.identify)
    if(s.checks.length)values.set(s.name+' · 检验',s.checks.join('、'))
  }
  for(const [id,name] of product.bom){
    if(subpart(catalog,id))values.set(name+' · 来源工艺',sources(route,id).join('、')||'未指定，待核对')
    const positions=feedsOf(route,id).map(f=>f.position).filter(x=>x!=='-')
    if(positions.length)values.set(name+' · 装配位',positions.join('、'))
  }
  return values
}
export function differences(product,catalog,chosen){
  if(!product||product.routes.length<2)return ''
  const cols=product.routes.map(r=>features(r,product,catalog))
  const keys=unique(cols.flatMap(col=>[...col.keys()]))
  const rows=keys.flatMap(key=>{
    const cells=cols.map(col=>col.get(key)||'未列出')
    return unique(cells).length>1?[row([key,...cells])]:[]
  })
  const labels=product.routes.map(r=>r.id===chosen?`${r.id}（已选）`:r.id)
  return `<div class="method-diff">${head('制造方法差异','<small>仅列教学模型中的差异项</small>',2)}${rows.length?table(['核对项',...labels],rows):note('当前字段未见差异，不能据此认定工艺等价。')}</div>`
}
export function methodPreview(product,catalog,chosen){
  const route=product?.routes.find(r=>r.id===chosen)
  const prompt=product?'请对照差异，在上方选择主工艺。':'请先选择产品，再确认主工艺。'
  return differences(product,catalog,chosen)+(route?flow(route.steps.map(s=>s.name)):`<small>${prompt}</small>`)
}
function routeTable(route){
  return table(['工序 / 控制','所需能力','工序用料、核验与检验'],route.steps.map(s=>{
    const facts=[...s.feeds.map(f=>`${f.part}${f.position==='-'?'':' @ '+f.position}${f.recipe==='-'?'':' / '+f.recipe}`),s.identify&&'核验：'+s.identify,s.checks.length?'检验：'+s.checks.join('、'):''].filter(Boolean)
    return row([`<b>${s.name}</b><small>${controlName(s.control)}</small>`,requirements(s).join('<br>')||'未列出',facts.join('<br>')||'未列出'])
  }),'method-steps')
}
// Preserve the parent route at every level. An unbound component is for inspection only.
function materials(product,route,catalog){
  return product.bom.map(([id,label,qty,unit])=>{
    const part=subpart(catalog,id),title=`<b>${label}　${id}</b><span>${qty} ${unit}</span>`
    if(!part)return `<div class="part-row">${title}</div>`
    const pinned=sources(route,id)
    const routes=pinned.length?part.routes.filter(r=>pinned.includes(r.id)):part.routes
    const status=pinned.length?'指定 '+pinned.join('、'):'未指定来源，待核对'
    return `<details class="part-branch"><summary>${title}<small>自制件　${status}</small></summary>${routes.map(r=>`<details><summary>${r.id}　${r.steps.length} 道工序${pinned.length?'':'（仅供查看）'}</summary>${routeTable(r)}<h3>每${part.unit}直接用料</h3>${materials(part,r,catalog)}</details>`).join('')}</details>`
  }).join('')
}
export function showMethod(job,product,route,catalog){
  show(`制造方法　${esc(job.id)}`,`<div class="method-body">${head(`${product.label} / ${route.id}`,badge('教学定义 · 只读','cool'),2)}<small>${esc(job.definition)}　非生产发布版</small>${differences(product,catalog,route.id)}${block('工序与资源要求',routeTable(route),`<small>${route.steps.length} 道工序</small>`)}${block(`每${product.unit}直接用料`,materials(product,route,catalog),'<small>展开自制件核对下级工艺</small>')}${note('仅列模型要求，不代表已齐套、已派工或具备可用产能。')}</div>`)
}

// Same local calendar as the supplied APS windows, without timezone conversion or a scheduler.
export function windowIssue(job,w){
  const range=`${w.date}　${w.start} – ${w.end}`
  const issues=[]
  const label=t=>t.startsWith(w.date+'T')?t.slice(11):t.replace('T',' ')
  if(`${w.date}T${w.start}`<job.start)issues.push(`早于最早投放 ${label(job.start)}`)
  if(`${w.date}T${w.end}`>job.end)issues.push(`晚于交期 ${label(job.end)}`)
  return issues.length?`${w.step} / ${w.asset}　${range}　${issues.join('；')}`:''
}
export function windowWarning(job,w){
  const issue=windowIssue(job,w)
  return issue?note(`原排程冲突：${issue}。仅核对计划时间，不是实际延期。`,'warn'):''
}
