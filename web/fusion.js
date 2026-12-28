import {esc,svg,table} from './ui.js'
import {station} from './stations.js'
import {evidence} from './workbench-model.js'
import registry from '../adapters/operations.json' with {type:'json'}
import './fusion.css'

const {roles}=registry
const illustrations=new Map()
// Orthographic projection of existing engineering envelopes. No inferred
// machine from an equipment name, route label, project or order number.
export function equipmentArt(shape){
  if(!shape)return `<span class="fx-symbol">${svg('Cpu')}</span>`
  if(illustrations.has(shape))return illustrations.get(shape)
  const rig=station(({oven:'furnace',line:'mount'})[shape]||shape)
  const faces=[]
  const project=([x,y,z])=>[82+82*x-42*z,112-82*y+18*x+30*z].map(Math.round).join(',')
  for(const [x,y,z,w,h,d,c] of [...rig.base,...rig.tool]){
    const tint=k=>'rgb('+[16,8,0].map(bits=>Math.round(((c>>bits)&255)*k)).join(',')+')'
    const p=(a,b,c)=>project([x+w*a/2,y+h*b/2,z+d*c/2])
    const square=(points,light)=>`<polygon points="${points.join(' ')}" fill="${tint(light)}"/>`
    const top=square([p(-1,1,-1),p(1,1,-1),p(1,1,1),p(-1,1,1)],1)
    const right=square([p(1,1,-1),p(1,-1,-1),p(1,-1,1),p(1,1,1)],.74)
    const front=square([p(-1,1,1),p(1,1,1),p(1,-1,1),p(-1,-1,1)],.92)
    faces.push([y*.6+z+x*.48,top+right+front])
  }
  const art=`<svg viewBox="0 0 164 144" aria-hidden="true" class="fx-machine">${faces.sort((a,b)=>a[0]-b[0]).map(f=>f[1]).join('')}</svg>`
  illustrations.set(shape,art);return art
}
const pair=(key,value)=>`<dt>${key}</dt><dd>${esc(value||'未记录')}</dd>`
const opt=(k,label,v)=>`<option value="${esc(k)}" ${k===v?'selected':''}>${esc(label)}</option>`
const panels={events:'事件记录',materials:'物料实耗',quality:'检验依据',model:'执行版本'}
const scopeNames={all:'制造工作台',mine:'本岗待办',other:'他岗协作',orders:'工单记录'}
const identifiers=(e,lot)=>[...new Set(e.proofs?.filter(p=>p.kind==='bind-unit'&&p.lot===lot&&p.uid).map(p=>p.uid))].join('、')
export function tolerance(r){
  const delta=r.value<r.lower?r.value-r.lower:r.value>r.upper?r.value-r.upper:0
  const range=Math.max(r.upper-r.lower,Math.abs(delta),1),min=r.lower-range/2,max=r.upper+range/2
  const x=n=>8+Math.max(0,Math.min(1,(n-min)/(max-min)))*240
  return `<svg class="fx-range" viewBox="0 0 256 24" aria-hidden="true"><path d="M8 12H248"/><path d="M${x(r.lower)} 12H${x(r.upper)}"/><path d="M${x(r.value)} 3v18"/></svg>${delta?`<mark>${delta<0?'低于下限':'高于上限'} ${Math.abs(delta)} ${esc(r.unit)}</mark>`:''}`
}
const identity=(job,lot)=>JSON.stringify([job,lot])
export function records(s,jobs,entries){
  const rows=new Map()
  for(const x of entries){
    const key=JSON.stringify([x.title,x.object,x.why,x.job,x.lot,x.token])
    if(!rows.has(key))rows.set(key,{...x,key,roles:[]})
    rows.get(key).roles.push(x.role)
  }
  const orders=[]
  for(const j of jobs){
    const e=evidence(s,j.id)
    for(const lot of e.lots.length?e.lots:['']){
      const w=e.work.find(x=>x.id===lot)
      orders.push({uid:identifiers(e,lot),key:identity(j.id,lot),title:w?.step||'工单履历',job:j.id,lot,object:j.id,roles:[],why:w?'在制工序，按批次核对进度。':'按本次记录核对派工和实收。'})
    }
  }
  return {tasks:[...rows.values()],orders}
}
export function trace(e,selected,tab){
  const j=e.job
  if(!j||!e.visits)return '<p>没有明确的工单与批次关联，不推断实绩。</p>'
  const on=x=>!selected||x.token===selected.token
  if(tab==='materials')return table(['来源批','工序','用量','凭据'],e.materials.filter(on).map(x=>[x.lot,x.step,x.qty+' '+x.unit,x.reference||'—']))
  if(tab==='quality')return table(['特性','实测','标准','依据'],e.readings.filter(on).map(x=>[x.characteristic,x.value+' '+x.unit,x.lower+'–'+x.upper,x.reference]))
  if(tab==='model'){
    const binding=selected||j
    return `<p>${selected?'本次派工':'工单主工艺'} ${esc(binding.recipe)}　模型 v${esc(binding.version)}　${binding.release?'生产 R'+esc(binding.release):'未绑定发布窗口'}</p>`
  }
  const events=[...e.readings.filter(on).map(x=>[x.seq,'量测',x.characteristic+' '+x.value+' '+x.unit,x.reference]),
    ...e.decisions.filter(on).map(x=>[x.seq,'处置',({rework:'退回返工',accept:'接收',scrap:'报废'})[x.action]||x.action,x.reference]),
    ...e.materials.filter(on).map(x=>[x.seq,'实耗',x.lot+' × '+x.qty,x.reference]),
    ...e.visits.filter(on).map(x=>[x.token,'派工',x.step,x.machine])].sort((a,b)=>b[0]-a[0])
  const times=new Map([...e.readings,...e.materials,...e.decisions].map(x=>[x.seq,x.time_ms]))
  for(const x of e.visits)times.set(x.token,x.dispatch_ms)
  const stamp=t=>t==null?'未记录':t>1e12?new Date(t).toLocaleTimeString('zh-CN'):t+' ms'
  return table(['时点 / 事件','记录','内容','对象 / 依据'],events.map(([seq,...row])=>[`${stamp(times.get(seq))} / ${seq==null?'无序号':'#'+seq}`,...row]))
}
export function fusion(s,state,entries,live,other){
  const {role}=state,fx=state.fx,model=s.model
  const {tasks,orders}=records(s,s.operations?.jobs||[],entries)
  const group={all:tasks.length?tasks:orders,mine:tasks.filter(x=>x.roles.includes(role)),other:tasks.filter(x=>!x.roles.includes(role)),orders}
  const rows=group[fx.scope].filter(x=>[x.title,x.job,x.lot,x.object,x.uid].join(' ').toLowerCase().includes(fx.query.trim().toLowerCase()))
  const row=fx.key?rows.find(x=>x.key===fx.key):rows.length===1?rows[0]:null
  if(row&&!fx.key)fx.key=row.key
  const job=row?.job,lot=row?.lot,e=job?evidence(s,job,lot):{},j=e.job
  const token=fx.token??row?.token,visits=e.visits||[]
  const focused=visits.find(v=>v.token===token&&row.key===fx.key)
  const route=focused?.recipe||j?.recipe,part=focused?model.recipes.find(r=>r.id===route)?.part:j?.part
  const uid=identifiers(e,lot),product=model.parts.find(p=>p.id===part)
  const context=[product?.label||part,route].filter(Boolean).join(' / ')
  const trail=[job,lot,uid].filter(Boolean).join(' / ')
  const missing=fx.key&&!row?'原任务已不在当前结果，请重新选择。':'请选择任务或工单记录。'
  const read=e.readings?.filter(r=>!token||r.token===token).at(-1)
  const decision=e.decisions?.find(d=>d.token===read?.token&&d.lot===read?.lot)
  const who=x=>x.roles.map(k=>roles[k].name).join('、')||'—'
  const shape=v=>v.version===model.version&&model.layouts[0]?.machines.find(m=>m.asset===v.machine)?.shape
  const process=visits.map((v,i)=>`<button type="button" data-fx-token="${v.token}" aria-pressed="${focused===v}">${equipmentArt(shape(v))}<b>${esc(v.step)}</b><small>${esc(v.machine||'未记录')} / #${v.token}</small></button>`).join('')
  const reading=read?`<div class="fx-measure"><h3>${esc(read.characteristic)}</h3><strong>${esc(read.value)} <small>${esc(read.unit)}</small></strong>
    <p>标准 ${esc(read.lower)}–${esc(read.upper)} ${esc(read.unit)}　<mark class="${read.pass?'fx-ok':''}">${read.pass?'合格':'不合格'}</mark></p>
    ${tolerance(read)}<p>${esc([read.gauge,read.reference].filter(Boolean).join(' / '))}</p>${decision?.action==='rework'?'<b>质检已判返工</b>':''}</div>`:''
  const select=`<label>岗位视角<select data-pick="role">${Object.entries(roles).map(([k,v])=>opt(k,v.name,role)).join('')}</select></label>`
  const label=fx.scope==='orders'||fx.scope==='all'&&!tasks.length?'工单记录':'工厂任务'
  return `<div class="fx"><aside class="fx-rail">${select}<h3>工作空间</h3>
    ${Object.entries(scopeNames).map(([k,l],i)=>`<button type="button" data-fx-scope="${k}" aria-pressed="${fx.scope===k}">${svg(['LayoutGrid','ClipboardList','GitBranch','Boxes'][i])}${l}<span>${group[k].length}</span></button>`).join('')}
    <p>${live?'以下履历只读，生产办理请登录岗位终端。':'试制快照，非现场待办。'}岗位视角不授予权限。</p></aside>
    <div class="fx-center"><section><div class="fx-row"><h3>${label}</h3><input type="search" data-fx-search placeholder="筛选任务、工单或批次" aria-label="筛选任务、工单或批次" value="${esc(fx.query)}"></div>
      <div class="fx-queue"><div class="fx-head"><span>事项</span><span>工单 / 批次</span><span>绑定单件</span><span>责任岗位</span></div>
      ${rows.map(x=>`<button type="button" data-fx-row="${esc(x.key)}" data-fx-job="${esc(x.job)}" aria-pressed="${x===row}"><b>${esc(x.title)}</b><span>${esc([x.job||x.object,x.lot].filter(Boolean).join(' / '))}</span><span>${esc(x.uid||orders.find(y=>y.job===x.job&&y.lot===x.lot)?.uid||'—')}</span><span>${esc(who(x))}</span></button>`).join('')||'<p>没有符合条件的记录。</p>'}</div></section>
      <section><div class="fx-row"><h3>工单流程</h3><small>${j?esc(trail):'未关联工单'}</small>${focused?'<button type="button" data-fx-token="">全部派工</button>':''}<span data-fx-pages hidden><button type="button" aria-label="前面的工序" data-fx-scroll="-1">${svg('ChevronLeft')}</button><button type="button" aria-label="后面的工序" data-fx-scroll="1">${svg('ChevronRight')}</button></span></div>
      <div class="fx-route">${process||'<p>当前没有关联派工。</p>'}</div><p>${j?esc(context):''}${visits.length?'　按实际派工排列，图为示意。':''}</p></section>
      <section><div class="fx-row">${Object.entries(panels).map(([k,l])=>`<button type="button" data-fx-panel="${k}" aria-pressed="${fx.panel===k}">${l}</button>`).join('')}</div>${token&&!focused?'<p>当前批次没有该派工的实绩。</p>':trace(e,focused,fx.panel)}</section>
      <details><summary>岗位提示、开放流程与等待明细</summary>${other}</details></div>
    <aside class="fx-info"><div class="fx-row"><h3>制造上下文</h3><small>${live?'现场只读':'试制快照'}</small></div>${row?`<h2>${esc(focused?.step||row.title)}</h2><dl>${pair('工单',job)}${j?pair('产品 / 工艺',context):''}${pair('批次',lot||row.object)}${uid?pair('绑定单件',uid):''}${pair('责任岗位',who(row))}${j?pair('整单实收',j.fulfillment?`${j.fulfillment.receipts.reduce((a,x)=>a+x.qty,0)} / ${j.qty} ${j.unit}`:'无实收凭据'):''}${focused?pair('位置 / 设备',[...focused.path,focused.machine].join(' / '))+pair('人员',focused.employee):''}</dl>${reading}
      <p>${esc(row.why)}</p>${j?`<button type="button" data-fx-trace="${esc(identity(job,lot||''))}">查看完整追溯 ${svg('ChevronRight')}</button>`:''}`:`<p role="status">${missing}</p>`}</aside></div>`
}
