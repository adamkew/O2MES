import {action,btn,choice,esc,icon,pick,props,head,note,table,row,split,stamp,switches,unique,products,units,equipment,machines,eventsFor} from './shared.js'
import {figures,portrait} from '../c2-b/drawing.js'
import {alertRecords,alertName} from './workspace.js'

const assets=Object.values(equipment.assetsById),symbols=figures({machines,racks:[]})
const picture=id=>portrait(machines.find(m=>m.asset===id))
const options=ids=>ids.map(id=>[id,id])
const matches=(q,values)=>!q||values.some(value=>{
  const text=String(value??'').toUpperCase(),term=q.toUpperCase()
  return /^[@#]/.test(term)?text===term:text.includes(term)
})
// The monitor keeps its own selection. A filter never selects a different dispatch.
export function watched(s,a){
  const v=a.job.resource_actuals.find(x=>x.token===(s.watchVisit??s.visit))
  const selected=s.watchVisit==null?s.member:s.watchLot
  const lot=v.lots.length===1?v.lots[0]:v.lots.includes(selected)?selected:null
  return {v,lot}
}
function summary(a){
  const j=a.job
  return head('运行监控',`<span class="actions"><span class="badge wait">${icon('Unplug')}现场未连接</span><small>档案期末 ${stamp(a.end)}</small></span>`)+
    `<div class="watch-order"><div><small>试制工单</small><b>${j.id}　${products[j.recipe]}</b></div><div><small>合格 / 需求</small><b>${j.good} / ${j.qty} ${j.unit}</b></div><div><small>工单结束</small><b>${stamp(j.end_ms)}</b></div><div><small>交期</small><b>${stamp(j.due)}</b></div></div>`
}
function finder(q,alert=false){
  return `<form id="watchFind" class="actions"><input name="query" aria-label="查本单${alert?'异常':'派工'}" placeholder="${alert?'批次、对象、记录号':'批次、工序、人员、派工号'}" value="${esc(q)}"><button class="sub">查找</button>${btn('watchClear','','重置','link')}</form>`
}
function filters(s){
  const areas=[['','全厂范围']]
  for(const p of equipment.places){
    const depth=assets.find(a=>a.path.includes(p.id)).path.indexOf(p.id)
    areas.push([p.id,'　'.repeat(depth)+p.id])
  }
  const inArea=assets.filter(x=>!s.watchArea||x.path.includes(s.watchArea))
  const controls=pick('watchArea','工厂、车间、产线或工位',areas,s.watchArea)+pick('watchMachine','设备',[['','全部设备'],...options(inArea.map(a=>a.id))],s.watchMachine)
  return `<div class="line watch-filter"><div class="actions">${controls}</div>${finder(s.watchQuery)}</div>`
}
function lane(s,a,items,v,lot){
  const batch=s.scope===2,people=s.scope===1
  const keys=unique(items.flatMap(x=>batch?x.lots:people?[x.employee]:[x.machine])).filter(k=>!batch||!s.watchQuery.startsWith('@')||matches(s.watchQuery,[k]))
  const axis=`<div class="axis"><b>${['设备','岗位人员','成员批次'][s.scope]}</b>${Array.from({length:8},(_,i)=>`<small>${stamp(a.end*i/8)}</small>`).join('')}</div>`
  const rows=keys.map(key=>{
    const visits=items.filter(x=>batch?x.lots.includes(key):people?x.employee===key:x.machine===key)
    const label=batch?`${key}<small>${visits.length} 次访问</small>`:people?`${key||'未记录'}<small>${visits.length} 次派工</small>`:`${picture(key)}<span>${key}<small>${equipment.assetsById[key].place}</small></span>`
    const blocks=visits.map(x=>{
      const span=(x.end_ms-x.start_ms)/a.end,short=span<.08,selected=x===v&&(!batch||key===lot)
      const title=`#${x.token}　${x.step}　${batch?key:x.machine}　${stamp(x.start_ms)} – ${stamp(x.end_ms)}`
      return btn('watchBar',batch?`${x.token}:${key}`:x.token,short?'':'#'+x.token,'bar'+(short?' compact':''),`style="--start:${x.start_ms/a.end*100}%;--span:${span*100}%" title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${selected}"`)
    }).join('')
    return `<div class="track"><b>${label}</b><div class="slots">${blocks}</div></div>`
  }).join('')
  return `<div class="chart" tabindex="0" aria-label="本单派工区间">${axis}${rows}</div>`
}
function visitView(s,a,detail){
  const {v,lot}=watched(s,a),q=s.watchQuery
  const items=a.job.resource_actuals.filter(x=>(!s.watchArea||x.path.includes(s.watchArea))&&(!s.watchMachine||x.machine===s.watchMachine)&&matches(q,['#'+x.token,...x.lots,x.machine,x.step,x.employee,x.recipe]))
  const batch=s.scope===2,batches=unique(items.flatMap(x=>x.lots)).filter(k=>!batch||!q.startsWith('@')||matches(q,[k]))
  const path=s.watchMachine?equipment.assetsById[s.watchMachine].path:s.watchArea?assets.find(x=>x.path.includes(s.watchArea)).path:[]
  const breadcrumb=['全厂',...path.slice(0,s.watchMachine?path.length:path.indexOf(s.watchArea)+1),s.watchMachine].filter(Boolean).join(' / ')
  const counts=`${items.length} 次派工　${batches.length} 个成员批`
  const top=filters(s)+head(breadcrumb,`<small>${counts}</small>`,2)
  const hint=batch?'每行只列该批参与的派工。共用派工在各成员行分别标出，不重复计次。未提供实时在制分布。':'按设备所在位置筛选。区间从开工到结束，含等待；短区间用刻线表示，不是实时负荷或人员工时。'
  const outside=!items.includes(v)||(lot&&q.startsWith('@')&&!matches(q,[lot]))
  const retained=!outside?'':`<div class="line retained"><small>筛选外保留派工 #${v.token}${lot?' / '+lot:''}，未自动换选。</small>${btn('watchClear','locate','显示原派工','link')}</div>`
  const empty=note('此范围没有匹配的本单派工。未记录派工不代表设备空闲。')
  const list=table(['派工 / 工序','设备','成员','开工','结束'],items.map(x=>row([choice('watchRow',x.token,`#${x.token}　${x.step}<small>${x.recipe}</small>`,v.token,'name'),x.machine,x.lots.join('、'),stamp(x.start_ms),stamp(x.end_ms)],v===x)),'visits')
  const locate=outside||batch&&!lot?'':action('watchLocate',`定位派工 #${v.token}`,'LocateFixed','link')
  const body=top+`<small class="watch-hint">${hint}</small>`+retained+(items.length?lane(s,a,items,v,lot)+head('派工明细',locate,2)+list:empty)
  const loads=eventsFor(a,v.token).filter(x=>x.event[0]==='loaded')
  const members=v.lots.length>1?`<small>当前成员：${lot||'未选择'}　/　各批装载量</small><div class="actions watch-members">${loads.map(({event:e})=>choice('watchMember',e[2],`${e[2]}　${e[3]} ${units[v.recipe]}`,lot,'sub')).join('')}</div>`:''
  const side=(outside?note('当前派工或成员在筛选范围外。以下查证仍按原选择。','warn'):'')+`<div class="watch-place">${picture(v.machine)}<div><b>${v.machine}</b><small>${v.path.join(' / ')}</small></div></div>`+detail(v,true)+members+`<div class="actions">${action('watchOpen','设备履历','Wrench','sub','usage')}${action('watchOpen','工序作业','ClipboardList','sub','operation')}${action('investigate','到分析查证','Search','link')}</div>`
  return [body,side]
}
function issueView(s,a,all){
  const filtered=all.filter(r=>matches(s.watchSearch,[r.lot,r.text,'#'+r.x.seq,r.d&&'#'+r.d.seq,r.v&&'#'+r.v.token,alertName(r.kind)]))
  const groups=new Map()
  for(const r of filtered){
    const key=encodeURIComponent(JSON.stringify([r.kind,r.text]))
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(r)
  }
  const rank=[...groups].sort((a,b)=>b[1].length-a[1].length)
  const bars=(s.watchExpanded?rank:rank.slice(0,4)).map(([id,rows])=>choice('watchGroup',id,`<span>${alertName(rows[0].kind)}　${rows[0].text}</span><span class="meter"><i style="width:${100*rows.length/rank[0][1].length}%"></i></span><b>${rows.length} 笔</b>`,s.watchGroup,'point')).join('')
  const items=s.watchGroup?groups.get(s.watchGroup)||[]:filtered
  const r=all.find(r=>r.x.seq===s.watchSeq)
  const selected=s.watchGroup&&items[0]
  const title=selected?`${alertName(selected.kind)}　${selected.text}`:'本单历史记录'
  const list=table(['凭据','批次','对象或测量','记录时间'],items.map(x=>row([choice('watchIssue',x.x.seq,`#${x.x.seq}　${alertName(x.kind)}`,r?.x.seq,'name'),x.lot,x.text,stamp(x.x.time_ms)],x===r)),'watch-events')
  const body=head('全单异常与等待',finder(s.watchSearch,true),2)+`<small class="watch-hint">按原始记录计数，不沿用设备筛选。重复等待不是未结事故，记录频次不能证明瓶颈或等待时长。</small>`+
    (bars?`<div class="watch-rank">${bars}</div>`:'')+
    (rank.length>4?btn('watchExpand','',s.watchExpanded?'收起分组':`查看全部 ${rank.length} 组`,'link',`aria-expanded="${!!s.watchExpanded}"`):'')+head(title,`<small>${items.length} 笔　涉及 ${unique(items.map(r=>r.lot)).length} 批</small>`,2)+
    (r&&!items.includes(r)?`<div class="line retained"><small>筛选外保留 #${r.x.seq}</small>${btn('watchClear','locate','显示原记录','link')}</div>`:'')+(items.length?list:note('没有匹配的历史记录。'))
  const info=r?head(`${alertName(r.kind)} #${r.x.seq}`,'',2)+props([['工单',a.job.id],['批次',r.lot],['记录时间',stamp(r.x.time_ms)],['对象',r.text],r.v&&['派工','#'+r.v.token],r.d&&['处置',r.d.reason]])+note(r.why)+action('watchOpen','到异常中心核对','TriangleAlert','sub','alerts'):head('核对影响范围','',2)+note('选择一笔记录，查看涉及的批次及当时凭据。')
  return [body,info+`<section>${head('现场观测','',2)}<p>未提供当前在制、故障、失联、质量隔离和责任移交状态。不能据此确认风险已解除。</p></section>`]
}
export function monitor(s,a,detail){
  const alerts=alertRecords(a)
  const [body,side]=s.scope===3?issueView(s,a,alerts):visitView(s,a,detail)
  return split(symbols+summary(a)+switches('scope',['设备','人员','批次流转',`异常与等待 ${alerts.length} 笔`],s.scope)+body,side,'watch')
}
