import {icon,esc,btn,ib,pick,search,tab,badge,empty,props} from '../c2-b/ui.js'
import {plants,openingPlant} from './fixtures.js'

const app = document.querySelector('#app'), dialog = document.querySelector('dialog')
const small = matchMedia('(max-width: 980px)')
const states = new Map()
let site = plants.find(p=>p.id===openingPlant) || plants[0]
let state, base, order, line
const marked = on => `aria-pressed="${on}"`
const get = (list,id) => list.find(x=>x.id===id)
const scope = rows => rows.map(o=>o.id).join('、')
const names = resources => resources.map(r=>r.label).join('、')
const forOrder = () => base.resources.filter(r=>r.ids.includes(order.id))
const due = o => typeof o.due==='number'?site.axis[o.due-1]:o.due
const candidateBase = c => get(site.snapshots,c.source)
const stale = c => c.source!==base.id
const subset = c => c.ids.length!==candidateBase(c).orders.length
const comparison = c => stale(c)?'基准已变化，保留原条件，不比较交付用时':subset(c)?'需求范围不同，不排名或计算交付用时':'未提供双方完整履约记录，不比较交付用时'
function load(p){
  site=p
  if(!states.has(p))states.set(p,{snapshot:p.snapshots[0].id,selected:p.snapshots[0].orders[0].id,item:0,filter:'all',term:'',page:'demand',detail:false,resource:false,drafts:[],seq:0,chosen:null,scroll:new Map()})
  state=states.get(p)
}
const visible = () => base.orders.filter(o=>(state.filter==='all'||Boolean(o.risk)===(state.filter==='risk'))&&[o.id,o.product,o.topic,o.risk].join(' ').toLowerCase().includes(state.term.trim().toLowerCase()))
const logo='<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 1 34 10 18 19 2 10Z M2 13.5 16.5 22v13L2 26.6Z M19.5 22 34 13.5v13L19.5 35Z"/><path class="cut" d="m11.4 10 6.6-3.7 6.6 3.7-6.6 3.7Z"/></svg>'
function header(){
  return `<header><div class="logo">${logo}O2MES</div><div class="plant">${icon('Factory')}${pick('plant','切换工厂',plants.map(p=>[p.id,p.id+'  '+p.name]),site.id)}</div>
    <nav aria-label="工作区（本轮只开放生产计划）">${[['Boxes','制造工程'],['ChartGantt','生产计划'],['ClipboardList','制造执行'],['Activity','制造分析']].map(([i,t],k)=>`<span ${k===1?'aria-current="page"':'title="本轮仅展示入口"'}>${icon(i)}${t}</span>`).join('')}</nav>
    <div class="help">${icon('Unplug')}离线评审${ib('help','数据与操作说明','CircleHelp')}</div></header>
    <div class="toolbar"><div class="tabs">${tab('page','demand','需求与缺口',state.page,'Table2')}${tab('page','compare','排程与比选',state.page,'GitBranch')}</div>
    <div class="context"><span>基准</span>${site.snapshots.length===1?`<b>${base.id}　${base.name}</b>`:pick('snapshot','选择基准快照',site.snapshots.map(s=>[s.id,s.id+'　'+s.name]),base.id)}</div>
    ${btn('new','',icon('Plus')+'建立候选','primary')}</div>`
}
function demandGrid(){
  const rows=visible()
  return `<div class="summary" aria-live="polite">显示 ${rows.length} / ${base.orders.length} 项需求<span>筛选不改变方案范围</span></div>` + (rows.length?`<table class="orders"><thead><tr><th>需求 / 产品</th><th class="qty">需求量</th><th>优先级</th><th>要求交期</th><th>主要限制</th></tr></thead><tbody>${rows.map(o=>`<tr data-order="${o.id}" class="${o===order?'selected':''}">
    <td>${btn('order',o.id,`<b>${o.id}</b><span>${o.product}</span><small class="mobile">${o.priority}　${due(o)}</small>`,'order',marked(o===order))}</td><td class="qty">${o.demand}</td><td>${o.priority}</td><td>${due(o)}</td><td>${badge(o.risk||'待核实',o.risk?'fail':'wait')}<small>${o.topic}</small></td></tr>`).join('')}</tbody></table>`:empty('没有匹配的需求')+btn('reset','','清除筛选','secondary'))
}
function scale(){
  if(!site.axis.length)return `<p class="tip">${icon('Clock')}未提供班次映射，按需求表中的相对交期核对。</p>`
  return `<div class="scale"><div class="heading"><h2>${icon('Clock')}交期分布</h2><small>每班 8 小时，标记仅指要求交期</small></div><div class="axis">${site.axis.map((label,i)=>`<div><small>${label}</small>${base.orders.filter(o=>o.due===i+1).map(o=>btn('deadline',o.id,icon('Tag')+o.id,'tick',marked(o===order))).join('')}</div>`).join('')}</div></div>`
}
function materials(){
  return `<section class="materials"><div class="heading"><h2>${icon('Package')}用料与齐套 <strong>${order.id}</strong></h2>${btn('route','',icon('Route')+'查看工艺依据','link')}</div>
    <div class="process">${order.path.map(step=>`<span>${step}</span>`).join('')}</div>
    <table class="parts"><thead><tr><th>核对项</th><th class="qty">需求量</th><th>快照依据</th><th>缺口</th></tr></thead><tbody>${order.items.map((a,i)=>`<tr data-part="${i}" class="${a===line?'selected':''}"><td>${btn('part',i,a.name,'order',marked(a===line))}</td><td class="qty">${a.need}</td><td>${a.evidence}</td><td>${a.gap}</td></tr>`).join('')}</tbody></table>
    <small class="hint">仅列关键约束，父件与子件不重复计缺。点击核对项查看依据。</small></section>`
}
function detail(){
  const resource=forOrder()[state.constraint||0]
  return `<aside data-scroll="detail"><div class="heading"><h2>${icon('InspectionPanel')}约束依据</h2>${btn('back-detail','',icon('ArrowLeft')+'返回需求','mobile secondary')}<b class="desktop">${order.id}</b></div>
    <div class="lead"><small>${order.product}　/　${order.demand}</small><h1>${order.conclusion}</h1><div>${order.topic}　${badge(order.risk||'待核实',order.risk?'fail':'wait')}</div></div>
    <section><small>当前核对项</small><h3>${line.name}</h3><p>${line.note}</p>${props([['需求量',line.need],['快照依据',line.evidence],['缺口',line.gap]])}</section>
    <section><h3>资源约束</h3><div class="resources">${forOrder().map((r,i)=>btn('resource',i,r.label,'link',marked(r===resource))).join('')}</div><small>${resource.question}　/　关联需求（含筛选外）</small><div class="related">${resource.ids.map(id=>btn('related',id,id+'　'+get(base.orders,id).demand,'chip',marked(order.id===id))).join('')}</div>
    <p class="tip">${icon('CircleAlert')}共享约束未验证，未提供资源日历和占用。</p></section>
    <section><h3>核对条件</h3><p>${base.scope}</p><small>${site.source}　/　${base.id} ${base.name}</small></section></aside>`
}
function demands(){
  const hidden=!visible().includes(order)
  return `<main class="workspace ${state.detail?'reading':''}"><article data-scroll="orders">
    <section><div class="heading title"><h1>生产需求</h1><div class="filters">${[['all','全部'],['risk','有缺口'],['pending','待核实']].map(([id,t])=>btn('filter',id,t,'chip',marked(state.filter===id))).join('')}</div>${search('term','搜索需求、产品或限制',state.term)}</div>
    <div id="results">${demandGrid()}</div></section>
    <div id="hidden-note" ${hidden?'':'hidden'}>保留原选 ${order.id}，当前筛选未包含它。${btn('reset','','清除筛选','link')}</div>
    ${scale()}${materials()}
    <div class="bottom">${btn('page','compare',icon('ChartGantt')+'排程与比选'+icon('ChevronRight'),'secondary')}<small>基准：${base.policy}　/　候选 ${state.drafts.length} 份</small></div>
    </article>${detail()}</main>`
}
function impact(c){
  const original=candidateBase(c)
  return `<table class="impacts"><thead><tr><th>需求与交期</th><th>基准关注点</th><th>候选关注点</th></tr></thead><tbody>${original.orders.map(o=>`<tr><td>${btn('evidence',o.id,o.id+icon('ChevronRight'),'link')}<small>${o.demand}　${due(o)}</small></td><td>${o.options[0]}</td><td>${c.ids.includes(o.id)?o.options[c.policy]:'不在候选内，仍须核对资源争用'}</td></tr>`).join('')}</tbody></table>`
}
function resourceTable(c){
  return `<table class="resource-table"><thead><tr><th>资源与核对点</th><th>候选范围内</th><th>范围外关联</th></tr></thead><tbody>${base.resources.map(r=>{
    const active=c&&!stale(c)
    const inside=active?r.ids.filter(id=>c.ids.includes(id)):[]
    const outside=active?r.ids.filter(id=>!c.ids.includes(id)):[]
    return `<tr><td><b>${r.label}</b><small>${r.question}</small></td><td>${active?inside.join('、')||'无':c?'原快照已变化':'无候选'}</td><td>${active?outside.join('、')||'无':`基准：${r.ids.join('、')}`}</td></tr>`
  }).join('')}</tbody></table>`
}
function changes(c){
  if(!stale(c))return ''
  const old=candidateBase(c)
  return `<h2>快照条件变化 <small>不是方案收益</small></h2><table><thead><tr><th>需求</th><th>候选依据 · ${old.id}</th><th>当前基准 · ${base.id}</th></tr></thead><tbody>${old.orders.map(o=>`<tr><td>${o.id}</td><td>${o.conclusion}</td><td>${get(base.orders,o.id)?.conclusion??'不在当前范围'}</td></tr>`).join('')}</tbody></table>`
}
function compare(c){
  return `<main class="comparison" data-scroll="compare"><section><div class="heading title"><h1>排程与比选</h1>${btn('return','',icon('ArrowLeft')+(state.detail&&small.matches?'返回依据':'返回需求'),'secondary')}</div>
    <div class="spread"><div><small>当前基准　${base.id}　${base.name}</small><h2>${base.policy}</h2><p>${scope(base.orders)}</p></div><div class="alternate">${c?`<div class="heading"><small>本地候选　${badge(stale(c)?'基准已变化':'未验证','wait')}</small>${pick('candidate','选择候选',state.drafts.map(d=>[String(d.seq),d.name]),String(c.seq))}</div><h2>${c.policy?candidateBase(c).alternate:candidateBase(c).policy}</h2><p>${c.ids.join('、')}　/　基于 ${c.source}</p>`:`<small>尚未建立候选</small><h2>备选：${base.alternate}</h2><p>建立候选以核对调整范围和影响。</p>`}</div></div>
    ${c?`<div class="actions">${btn('review','',icon('InspectionPanel')+'核对候选','secondary')}${btn('edit','','编辑候选','secondary')}${btn('download','',icon('FileCode2')+'导出提案','link')}</div><p class="tip">${icon('CircleAlert')}${comparison(c)}</p>${changes(c)}${c.note?`<p class="note">备注：${esc(c.note)}</p>`:''}
      <h2>逐单影响 <small>${stale(c)?'以下为原快照 '+c.source+' 的核对项，不是与当前基准的差值':'待验证条件，不是预测结果'}</small></h2>${impact(c)}`:`<p>相关资源：${names(base.resources)}。${base.scope}</p>`}</section>
    <section class="schedule"><div class="heading"><h2>${icon('ChartGantt')}排程依据</h2><div class="filters">${btn('group','demand','按需求','chip',marked(!state.resource))}${btn('group','resource','按资源','chip',marked(state.resource))}</div></div>
    ${state.resource?resourceTable(c):scale()}
    <p class="tip">${icon('Info')}未提供工序排程。共享约束未验证，交付时间、换型次数与在制峰值待试算。</p></section></main>`
}
function render(focus){
  base=get(site.snapshots,state.snapshot);order=get(base.orders,state.selected);line=order.items[state.item]
  const c=state.drafts.find(d=>d.seq===state.chosen)
  app.innerHTML=header()+(state.page==='demand'?demands():compare(c))+`<footer>${icon('ShieldCheck')}教学输入 · 未接入排程或生产<span>${site.source}　/　${base.id}</span><span>仅本页　候选 ${state.drafts.length} 份</span></footer>`
  document.querySelectorAll('[data-scroll]').forEach(el=>el.scrollTop=state.scroll.get(el.dataset.scroll)||0)
  if(focus)app.querySelector(focus)?.focus({preventScroll:true})
}
function remember(){app.querySelectorAll('[data-scroll]').forEach(el=>{if(el.clientHeight)state.scroll.set(el.dataset.scroll,el.scrollTop)})}
function show(title,content){
  dialog.innerHTML=`<div class="heading"><h2 id="caption">${title}</h2>${ib('close','关闭','X')}</div>${content}`
  dialog.showModal()
}
function editor(c){
  const source=c?candidateBase(c):base
  const ids=c?.ids||source.orders.map(o=>o.id)
  show(c?'编辑候选':'建立候选',`<form data-edit="${c?.seq||0}"><p>${site.name}　/　基准 ${source.id}　${source.name}</p>
    ${c&&stale(c)?'<p class="tip">编辑保留原快照。要使用当前基准，请另建候选。</p>':''}
    <label>方案名称<input name="name" required maxlength="40" value="${esc(c?.name??`候选 ${state.seq+1}`)}"></label>
    <label>安排方式<select name="policy"><option value="0">${source.policy}（沿用基准）</option><option value="1" ${(c?.policy??1)?'selected':''}>${source.alternate}</option></select></label>
    <fieldset><legend>需求范围（不受列表筛选影响）</legend>${source.orders.map(o=>`<label><input type="checkbox" name="ids" value="${o.id}" ${ids.includes(o.id)?'checked':''}>${o.id}　${o.demand}　${due(o)}</label>`).join('')}</fieldset>
    <label>待验证假设（可选）<textarea name="note" maxlength="240" placeholder="记录需核对的条件，不写入正式日历">${esc(c?.note||'')}</textarea></label>
    <small>本地提案不会启动试算或释放计划。关闭页面后不保留。</small><p role="alert"></p>
    <div class="actions">${btn('close','','取消','secondary')}<button class="primary">保留并对照</button></div></form>`)
  dialog.querySelector('input').select()
}
dialog.addEventListener('submit',e=>{
  e.preventDefault()
  const form=e.target, data=new FormData(form), seq=Number(form.dataset.edit), name=data.get('name').trim(), ids=data.getAll('ids')
  const fail=(text,field)=>{form.querySelector('[role=alert]').textContent=text;form.querySelector(`[name=${field}]`).focus()}
  if(!name||state.drafts.some(d=>d.seq!==seq&&d.name===name))return fail('请填写不重复的方案名称。','name')
  if(!ids.length)return fail('请至少保留一项需求。','ids')
  const draft=state.drafts.find(d=>d.seq===seq)||{seq:++state.seq,source:base.id}
  Object.assign(draft,{name,ids,policy:Number(data.get('policy')),note:data.get('note').trim()})
  if(!seq)state.drafts.push(draft)
  if(state.page==='demand')state.origin='[data-go=new]'
  state.chosen=draft.seq;state.page='compare';state.scroll.delete('compare');dialog.close();render('[data-go=review]')
})
function review(c){
  const ref=candidateBase(c)
  show('核对候选 · '+esc(c.name),`<p>${site.name}　/　原快照 ${c.source}　${ref.name}</p>${props([['范围',c.ids.join('、')],['安排方式',c.policy?ref.alternate:ref.policy],['相关资源',names(ref.resources)],['基准假设',ref.scope]])}<p class="tip">${comparison(c)}</p>
    <h3>验证前还需补充</h3><p>制造定义版本、工序工时、物料分配、资源日历与已有占用。工序排程、预计实收与在制峰值未提供。</p>
    <small>仅核对输入，未执行仿真或生产释放。</small><div class="actions">${btn('close','','返回原方案','primary')}</div>`)
}
function download(c){
  const ref=candidateBase(c)
  const json={status:'local-unverified',plant:site.id,reference:site.source,baseline:ref,candidate:{name:c.name,policy:c.policy?ref.alternate:ref.policy,requests:ref.orders.filter(o=>c.ids.includes(o.id)),note:c.note}}
  const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(json,null,2)],{type:'application/json'}));link.download=`plan-${ref.id}-${c.seq}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
const clear=()=>{state.filter='all';state.term=''}
const key=(go,id='')=>`[data-go="${go}"][data-id="${id}"]`
function openOrder(id,detail,resource){
  state.selected=id;state.item=0;state.constraint=0;state.scroll.delete('detail');state.detail=detail
  if(resource)state.constraint=Math.max(0,base.resources.filter(r=>r.ids.includes(id)).indexOf(resource))
  if(!detail)state.page='demand'
  const target=detail&&small.matches?'[data-go=back-detail]':detail?(resource?key('related',id):key('order',id)):key('deadline',id)
  render(target)
  app.querySelector(target)?.scrollIntoView({block:'nearest'})
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-go]')||e.target.closest('tr')?.querySelector('button')
  if(!el)return
  const {go,id}=el.dataset,c=state.drafts.find(d=>d.seq===state.chosen)
  remember()
  switch(go){
    case 'help':return show('生产计划 · 离线评审',`<p>从需求表选一行，核对关键物料与共同资源。切换基准快照可检查另一组条件；在排程与比选中可保留、编辑、对照和导出本地候选。</p><p>五组教学资料互相隔离，E 厂暂用通用电子案例。工厂切换后可切回原候选。刷新或关闭会丢失未导出的本地内容。</p><p>本轮只开放生产计划，没有接入真实工厂、排程、试制、审批或派工。橙色标识当前选择，不表示生产状态。</p>`)
    case 'close':return dialog.close()
    case 'route':return show('工艺依据 · '+order.id,`<p>${site.source}　/　${base.name}</p><div class="process">${order.path.map(x=>`<span>${x}</span>`).join('')}</div>${props([['产品',order.product],['需求',order.demand],['要求交期',due(order)],['最早投放','未提供'],['工程版本','未提供'],['资源约束',names(forOrder())]])}<small>这是案例中的工艺摘要，不是已编译的路线或资源绑定。${base.scope}</small>`)
    case 'review':return review(c)
    case 'download':return download(c)
    case 'new':return editor()
    case 'edit':return editor(c)
    case 'evidence':{
      const ref=candidateBase(c),o=get(ref.orders,id)
      return show('候选依据 · '+ref.id+' / '+id,`<p>${o.demand}　${due(o)}　${o.conclusion}</p>${o.items.map(a=>`<h3>${a.name}</h3><p>${a.note}</p>`).join('')}<small>${ref.scope}</small><div class="actions">${btn('close','','返回对照','primary')}</div>`)
    }
    case 'resource':state.constraint=Number(id);break
    case 'related':state.anchor=key('deadline',id);return openOrder(id,true,forOrder()[state.constraint||0])
    case 'order':state.anchor=key('order',id);return openOrder(id,true)
    case 'deadline':state.anchor=key('deadline',id);return openOrder(id,false)
    case 'part':state.anchor=key(go,id);state.item=Number(id);state.scroll.delete('detail');state.detail=true;return render(small.matches?'[data-go=back-detail]':key(go,id))
    case 'back-detail':state.detail=false;return render(state.anchor&&app.querySelector(state.anchor)?state.anchor:key('order',order.id))
    case 'reset':clear();return render('[data-field=term]')
    case 'filter':state.filter=id;break
    case 'group':state.resource=id==='resource';break
    case 'return':state.page='demand';return render(state.origin||key('page','demand'))
    case 'page':
      if(state.page===id)return
      if(id==='compare')state.origin=el.closest('.bottom')?'.bottom button':key('page','compare')
      else state.detail=false
      state.page=id;break
  }
  render(key(go,id))
})
app.addEventListener('input',e=>{
  if(e.target.dataset.field!=='term')return
  state.term=e.target.value
  document.querySelector('#results').innerHTML=demandGrid()
  document.querySelector('#hidden-note').hidden=visible().includes(order)
})
app.addEventListener('change',e=>{
  const field=e.target.dataset.field,value=e.target.value
  if(!['plant','snapshot','candidate'].includes(field))return
  remember()
  if(field==='plant')load(get(plants,value))
  if(field==='snapshot'){state.snapshot=value;state.item=0;state.constraint=0;state.anchor=null;state.scroll.clear()}
  if(field==='candidate'){state.chosen=Number(value);state.scroll.delete('compare')}
  render(`[data-field=${field}]`)
})
load(site);render()
