import {action,btn,choice,esc,head,block,table,row,split,note,props,stamp,units,materials,eventsFor,unique,switches} from './shared.js'
import {serials} from './stock.js'

const source=(n,label='凭据')=>btn('evidence',n,`${label} #${n}`,'link')
const node=(id,label=id)=>btn('traceNode',id,label,'link')
const quantity=x=>`${x.qty} ${x.unit}`
const name=x=>materials[x.part].label
const inputs=j=>j.material_actuals.filter(x=>x.action==='consumed')
const receipts=j=>j.material_actuals.filter(x=>x.action==='received')
const traceVisit=(x,lot)=>btn('traceVisit',`${x.token}:${lot}`,`#${x.token}<small>${x.step}</small>`,'name')

// Links are direct, inside one job. A serial binds to its recorded lot, never to a particular input unit.
function results(a,q){
  const j=a.job,term=q.toUpperCase(),equal=x=>String(x).toUpperCase()===term
  const lots=unique([...j.resource_actuals.flatMap(x=>x.lots),...j.material_actuals.map(x=>x.lot)])
  const rows=lots.filter(equal).map(l=>row([node(l),'批次','查看来源与去向']))
  for(const x of receipts(j)){
    if(equal('#'+x.seq))rows.push(row([node(x.lot),name(x)+'入库',source(x.seq)]))
    for(const y of serials(a,x))if(equal(y.event[1])||equal('#'+y.seq))rows.push(row([btn('traceSerial',y.seq,x.lot,'link'),y.event[1],source(y.seq,'序列号')]))
  }
  for(const x of inputs(j))if(equal('#'+x.seq))rows.push(row([traceVisit(x,x.wip),`${x.lot} → ${x.wip}`,source(x.seq,'实耗')]))
  for(const x of j.resource_actuals)if([x.machine,x.employee,'#'+x.token].some(equal))rows.push(row([btn('traceHit',x.token,`#${x.token}　${x.step}`,'name'),`${x.machine} / ${x.employee||'未记录'}`,x.lots.join('、')]))
  for(const m of j.measurements)if(equal('#'+m.seq)||equal(m.reference))rows.push(row([btn('reading',m.seq,`测量 #${m.seq}`,'name'),m.reference,`派工 #${m.token}`]))
  for(const d of j.decisions)if(equal('#'+d.seq)){
    const m=j.measurements.find(x=>x.token===d.token&&x.lot===d.lot&&x.reference===d.reference)
    if(m)rows.push(row([btn('reading',m.seq,`测量 #${m.seq}`,'name'),d.reason,source(d.seq,'处置')]))
  }
  return block('查询结果',rows.length?table(['选择对象','关联记录','依据或成员'],rows,'trace-hits'):note('当前工单没有精确匹配。请核对编号或档案，原选择保留。'),`<small>${rows.length} 项</small>`)
}
function relations(j,lot,dir){
  const items=inputs(j).filter(x=>dir===1?x.wip===lot:dir===2?x.lot===lot:x.wip===lot||x.lot===lot)
  const lines=items.map(x=>row([x.lot===lot?`<b>${lot}</b>`:node(x.lot),`${name(x)}<small>${quantity(x)}</small>`,x.wip===lot?`<b>${lot}</b>`:node(x.wip),traceVisit(x,x.wip),source(x.seq,'实耗')]))
  return block('实际用料关系',`<small>来源批 → 用料批。每行对应一笔直接实耗；点击批号逐层查证。</small>`+(items.length?table(['来源批','用料','用料批','派工','依据'],lines,'trace-edges'):note('没有该方向的直接实耗记录，不从定额或领料补全。')),switches('traceDir',['双向','查来源','查去向'],dir))
}
function lotInfo(a,lot,serial){
  const hit=a.events.find(x=>x.seq===serial&&x.event[0]==='serialized'&&x.event[2]===lot&&x.event[3]===a.job.id)
  const origin=hit?`<div class="serial-origin">${source(hit.seq,hit.event[1])}<small>已确认归属 ${lot}。下方用料按批次记录，不能分配到此单件。</small></div>`:''
  const j=a.job,created=a.events.find(({event:e})=>e[0]==='lot'&&e[1]===lot&&e[2]===j.id)
  const moves=inputs(j).filter(x=>x.lot===lot),targets=unique(moves.map(x=>x.wip))
  const received=receipts(j).filter(x=>x.lot===lot)
  const proof=received.map(x=>{
    const ids=serials(a,x)
    return evidenceReceipt(x)+(!ids.length?'':block('同批序列号',`<small>只能证实归属此批，不能推断单件具体用料。</small><div class="serial-proof" data-scroll="serials">${ids.map(y=>source(y.seq,y.event[1])).join('')}</div>`))
  }).join('')
  return head('批次依据',`<b>${lot}</b>`,2)+origin+props([['工单',j.id],created&&['建批数量',`${created.event[4]} ${units[created.event[5]]}`],['作为来源批',`${moves.length} 笔实耗`],['直接用料批',`${targets.length} 批`]])+(created?source(created.seq,'建批'):'')+proof+block('证据边界','<p>只列本单内明确关联的批次。未提供其他工单的去向，入库不代表独立实收。</p>')
}
function evidenceReceipt(x){return block('入库记录',`<p>${name(x)}　${quantity(x)}　${x.bin}</p>`+source(x.seq,'入库'))}
function timeline(a,lot,selected){
  const items=a.job.resource_actuals.filter(x=>x.lots.includes(lot))
  if(!items.length)return note('没有该批的生产派工。可从直接实耗查看使用去向。')
  const lines=items.map(x=>{
    const load=x.lots.length>1?eventsFor(a,x.token).find(y=>y.event[0]==='loaded'&&y.event[2]===lot):null
    const amount=load?`${load.event[3]} / ${x.qty} ${units[x.recipe]}`:`${x.qty} ${units[x.recipe]}`
    return row([choice('traceVisit',`${x.token}:${lot}`,`#${x.token}　${x.step}<small>${x.recipe}</small>`,`${selected}:${lot}`,'name'),x.machine,amount,stamp(x.start_ms),stamp(x.end_ms)],x.token===selected)
  })
  return block('同批次的访问',table(['派工 / 工序','设备','本批 / 总量','开工','结束'],lines,'trace-timeline'),`<small>${lot}　共 ${items.length} 次</small>`)
}
export function lineage(s,a,v,member,title,detail){
  const j=a.job,lot=s.traceLot||member
  const search=`<form id="traceFind" class="actions"><input name="query" aria-label="查询追溯对象" placeholder="批号、序列号、设备、人员或 #凭据号" value="${esc(s.traceQuery)}"><button class="sub">查询</button>${btn('traceClear','','清空','link')}</form>`
  const hits=s.traceQuery?results(a,s.traceQuery):''
  const previous=s.tracePast?action('tracePrevious','返回上一步','ArrowLeft','sub'):''
  const suffix=s.traceSerial?`<small>由 ${a.events[s.traceSerial-1].event[1]} 定位，仅查同批记录</small>`:''
  const crumb=head(lot?`当前批次　${lot}${suffix}`:`共用派工 #${v.token}`,previous,2)
  const members=!s.traceLot&&v.lots.length>1?`<div class="actions">${v.lots.map(id=>choice('member',id,id,member,'sub')).join('')}</div>`:''
  const use=inputs(j).filter(x=>x.token===v.token&&x.wip===lot)
  const direct=!s.traceLot&&lot?block(`派工 #${v.token} 的直接用料`,use.map(x=>`<div class="line"><span>${x.lot}　${name(x)}　${quantity(x)}</span>${source(x.seq,'实耗')}</div>`).join('')||note('本次访问没有该成员的直接实耗记录。')):''
  const body=lot?relations(j,lot,s.traceDir)+timeline(a,lot,s.traceLot?null:v.token)+direct:note('请先选择成员批次，避免混合多批的路径和用料。')
  const side=s.traceLot?lotInfo(a,lot,s.traceSerial):detail(v,true)+(lot?node(lot,`查 ${lot} 批次依据`):'')
  return split(title+search+hits+`<section class="trace-path">${crumb}${members}</section>`+body,side,'study lineage')
}
