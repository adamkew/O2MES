import {archives,catalogs,esc,btn,choice,pick,head,block,table,row,note,strip,props,badge,unique,stamp,show,rawEvent} from './shared.js'
import {ledger} from './readiness.js'
import {types,windowIssue} from './methods.js'
import {intersections,minutes,clock} from './sim-run.js'

// Browse the frozen input, never the editable plan. These are not branch results.
const topics=['工单交付','排程偏差','资源负荷','物料与在制']
const missing=[
  '按期交付量、未覆盖量和预计完成时间需要逐单履约记录。未运行，不能判断是否按期。',
  '缺少预计开工和结束记录，不能定位首个执行偏差。停机重叠不是延期时长。',
  '缺少批准日历、实际占用和分支等待记录，不能判断负荷率、人员缺口或瓶颈。',
  '缺少放行、预留和在制截面，不能计算净缺口、缺料等待或在制峰值。'
]
const span=w=>`${w.start}–${w.end}`
const time=t=>esc(t.replace('T',' '))
const quantity=j=>`${j.qty.toLocaleString('zh-CN')} ${j.unit}`
const group=x=>types[x.kind]||(x.kind==='make'?'自制件':'外购料')
const tabs=v=>`<div class="ledger-tabs">${topics.map((t,i)=>choice('reportTopic',i,t,v.topic)).join('')}</div>`
const jobLink=(p,j)=>btn('reportOrder',p.jobs.indexOf(j),esc(j.id),'link')
const pin=(p,w)=>btn('reportWindow',p.windows.indexOf(w),`${w.step}<small>${w.asset}　${span(w)}${w.frozen?'　冻结':''}</small>`,'name')
const sum=xs=>xs.reduce((n,x)=>n+x.qty,0)
const usesOf=(x,j)=>x.uses.filter(u=>u.job===j)
function context(c,s,left){
  const p=c.plan,v=s.report
  const catalog=Object.values(catalogs).find(k=>k.source===p.source&&k.version===p.model&&k.source+'@'+k.version===p.definition)
  const data=catalog&&ledger({...p,catalog})
  const jobs=p.jobs,windows=p.windows
  const selected=jobs[v.job],focus=windows[v.window]
  if(!v.resource&&focus&&data)v.resource=data[1].find(x=>x.windows.includes(focus))?.id
  const pair=[left,c].map(x=>({stop:x.stop,hits:intersections(x)}))
  const overlap=(ws,side)=>{
    if(!ws.length)return '无窗口'
    const {stop,hits}=pair[side]
    if(!stop)return '未设时段'
    const count=hits.filter(h=>ws.includes(windows[h.index])).reduce((n,h)=>n+h.minutes,0)
    return count?`<b class="report-hit">${count} 分钟</b>`:'未重叠'
  }
  return {p,v,selected,focus,jobs,windows,pair,overlap,data}
}
function delivery({p,v,selected:j,jobs,windows,overlap}){
  const list=jobs.map((x,i)=>{
    const ws=windows.filter(w=>w.id===x.id),bad=ws.some(w=>windowIssue(x,w))
    const title=choice('reportJob',i,`${esc(x.id)}<small>${x.sku}　${quantity(x)}</small>`,v.job,'name')
    return row([title,time(x.end),bad?badge('窗口冲突','wait'):ws.length?`${ws.length} 个窗口`:'未排程',overlap(ws,0),overlap(ws,1)],j===x)
  })
  const body=table(['工单 / 需求','要求交期','原安排','参照重叠','当前重叠'],list,'report-jobs')
  if(!j)return {body,detail:note('选择工单，核对交期与原定窗口。')}
  const ws=windows.filter(w=>w.id===j.id),issues=ws.filter(w=>windowIssue(j,w))
  const detail=strip(esc(j.id),j.sku+'　'+j.recipe)+props([['需求',quantity(j)],['最早投放',time(j.start)],['交期',time(j.end)],['制造定义',esc(j.definition)]])+
    issues.map(w=>note('原排程冲突：'+windowIssue(j,w),'warn')).join('')+
    (ws.length?block('本单计划窗口',ws.map(w=>pin(p,w)).join(''),btn('reportOrder',v.job,'对照排程','link')):note('未提供工序窗口，不能用交期倒推完工。'))
  return {body,detail}
}

// Two copies of the same external windows; only declared stop intersections are shaded.
function ruler(ctx,windows){
  const lanes=new Map()
  for(const w of windows){
    const key=JSON.stringify([w.asset,w.date])
    if(!lanes.has(key))lanes.set(key,[])
    lanes.get(key).push(w)
  }
  return [...lanes.values()].map(ws=>assetScale(ctx,ws)).join('')
}
function assetScale({p,pair},ws){
  const day=ws[0].date
  const low=Math.min(...ws.map(w=>minutes(w.start))),high=Math.max(...ws.map(w=>minutes(w.end)))
  if(high<=low)return ''
  const pos=(a,b)=>`--start:${100*(minutes(a)-low)/(high-low)}%;--span:${100*(minutes(b)-minutes(a))/(high-low)}%`
  const marks=[low,Math.round((low+high)/2),high].map(clock)
  const ids=unique(ws.map(w=>w.id)),short=unique(ids.map(id=>id.slice(-3))).length===ids.length
  const lanes=pair.map(({hits},i)=>{
    const bars=ws.map(w=>{
      const title=esc(`${w.id} ${w.asset} ${w.step} ${span(w)}`)
      return btn('rulerWindow',`${i}:${p.windows.indexOf(w)}`,`<span>${esc(w.id)}</span>${short?`<small>${esc(w.id.slice(-3))}</small>`:''}`,'ruler-bar',`style="${pos(w.start,w.end)}" title="${title}" aria-label="${i?'当前':'参照'} ${title}"`)
    }).join('')
    const stops=hits.filter(h=>ws.includes(p.windows[h.index])).map(h=>`<i style="${pos(h.start,h.end)}"></i>`).join('')
    return `<div><b>${i?'当前':'参照'}</b><div class="ruler-scale">${bars}${stops}</div></div>`
  }).join('')
  return `<div class="report-ruler"><div><b>${ws[0].asset}</b><div class="ruler-ticks">${marks.map(t=>`<span>${t}</span>`).join('')}</div></div>${lanes}<small>${day}　蓝条为原计划，红线为停机重叠。短条显示单号末三位，点击在当前场景查窗口。</small></div>`
}
function schedule(ctx){
  const {p,v,selected:j,jobs,windows,overlap,focus}=ctx
  const ws=windows.filter(w=>!j||w.id===j.id)
  const filter=pick('reportScope','排程工单',[['','全部工单'],...jobs.map((x,i)=>[String(i),x.id])],j?String(v.job):'')
  const rows=ws.map(w=>{
    const issue=windowIssue(jobs.find(x=>x.id===w.id),w)
    return row([pin(p,w),`${esc(w.id)}<small>${w.date}</small>${issue?badge('窗口冲突','wait'):''}`,overlap([w],0),overlap([w],1)],focus===w)
  })
  const body=block('既定工序窗口',ws.length?table(['工序 / 窗口','工单 / 原安排','参照重叠','当前重叠'],rows,'report-windows'):note('未提供工序排程。保留需求，不按交期生成预计路径。'),filter)
  const detail=j?strip(esc(j.id),j.recipe+'　交期 '+time(j.end))+props([['已给窗口',ws.length+' 个'],['其中冻结',ws.filter(w=>w.frozen).length+' 个']])+note('未列窗口的工序仍按制造定义核对。')+ws.map(w=>windowIssue(j,w)).filter(Boolean).map(t=>note(t,'warn')).join(''):note('选择工单缩小范围，或点工序查看原排程。')
  return {body,detail}
}
function constraints(ctx,stock){
  const {p,v,data,overlap}=ctx
  if(!data)return {body:note('找不到与计划完全匹配的制造定义，未引用当前目录替代。','warn'),detail:''}
  const all=data[stock?0:1],scope=stock?'material':'resource',key=scope+'Kind'
  const list=all.filter(x=>!v[key]||x.kind===v[key]),x=all.find(t=>t.id===v[scope])
  const filter=pick('reportKind','核对类别',[['','全部类别'],...unique(all.map(t=>t.kind)).map(k=>[k,group({kind:k})])],v[key])
  const units=stock?['物料 / 编码','全计划毛需求','关联工单']:['能力要求','同组登记','指定窗口','参照重叠','当前重叠']
  const count=t=>sum(t.uses).toLocaleString('zh-CN')+' '+t.unit
  const rows=list.map(t=>{
    const name=choice('reportItem',t.id,`${t.label||t.id}<small>${group(t)}${stock?'　'+t.id:''}</small>`,v[scope],'name')
    return row(stock?[name,count(t),t.jobs.length+' 单']:[name,t.assets.length+' 项',t.windows.length?t.windows.length+' 个':'未提供',overlap(t.windows,0),overlap(t.windows,1)],t===x)
  })
  const excluded=!stock&&data[0].some(t=>t.kind==='make'&&t.uses.some(u=>!u.source))
  const legend=stock?'定额按同料号汇总，不扣库存，不计损耗和整批取整。':'只列主工艺和指定来源的资源要求。登记数量不是可用产能。'
  const retained=x&&!list.includes(x)?btn('reportReveal','','原选 '+x.id+' 不在筛选内，定位原项','link'):''
  const scale=!stock&&list.includes(x)?ruler(ctx,x.windows):''
  const assets=stock?[]:unique(ctx.pair.flatMap(({stop})=>stop?[stop.asset]:[]))
  const shortcuts=assets.flatMap(id=>{
    const target=all.find(t=>t.assets.some(a=>a.id===id))
    return target?[btn('reportLocate',target.id,'定位停机设备 '+esc(id),'link')]:[]
  })
  const body=block(stock?'全计划物料需求':'设备、技能与工装',`<div class="line"><small>${legend}</small>${shortcuts.join('')}</div>`+scale+retained+(rows.length?table(units,rows,'report-needs'):note('没有匹配的要求。'))+(excluded?note('部分自制件未指定来源，相关下级工序未纳入。','warn'):''),filter)
  if(!x)return {body,detail:note(stock?'选物料查看哪些工单需要它。未到货或在制数量不可从定额推算。':'选能力组查看同组登记及关联工序。没有指定窗口不等于空闲。')}
  const facts=stock?strip(labelOf(x),`全计划毛需求 ${count(x)}`)+props([['放行与预留','未接入'],['在制及预计到料','未接入']]):
    strip(x.id,group(x)+'　'+x.jobs.length+' 张关联工单')+x.assets.map(a=>`<p>${a.id}　${a.place}　${a.shift.name}</p>`).join('')+
    (x.windows.length?x.windows.map(w=>btn('reportWindow',p.windows.indexOf(w),`${esc(w.id)}　${w.asset}　${span(w)}`,'listbtn')).join(''):note('未给定此组资源的窗口，不代表空闲。'))
  const uses=x.jobs.map(j=>{
    const paths=usesOf(x,j).map(u=>stock?`${u.path.join(' → ')} → ${x.id}　${quantity(u)}${x.kind==='make'?'　'+(u.source||'来源待核对'):''}`:`${u.recipe} / ${u.step}`)
    return `<div class="report-path">${jobLink(p,j)}<small>${unique(paths).join('；')}</small></div>`
  }).join('')
  return {body,detail:facts+block('关联工单与路径',uses)}
}
const labelOf=x=>x.id+'　'+x.label
function archiveEvidence(c,v){
  const a=archives[c.archive],j=a.job,visits=j.resource_actuals
  const proof=(seq,title)=>btn('archiveEvidence',seq,title,'name')
  let body
  if(v.topic===0)body=props([['工单需求',esc(j.id)+'　'+quantity(j)],['要求交期',stamp(j.due)],['原单结束',stamp(j.end_ms)],['期末净可交',j.deliverable_qty+' '+j.unit],['未覆盖',j.uncovered_qty+' '+j.unit]])+note('档案无独立仓库实收依据。期末净可交不代表按期实收。')
  if(v.topic===1)body=note('没有对应的 APS 工序窗口，不能计算原计划偏差。')+table(['原派工','设备','开工','结束'],visits.map(t=>row([proof(t.token,'#'+t.token+'　'+t.step),t.machine,stamp(t.start_ms),stamp(t.end_ms)])))
  if(v.topic===2)body=note('只统计本单的原始派工次数，不能换算设备负荷。')+table(['设备','派工次数','原派工示例'],unique(visits.map(t=>t.machine)).map(id=>{const items=visits.filter(t=>t.machine===id);return row([id,items.length,proof(items[0].token,'#'+items[0].token+'　'+items[0].step)])}))
  if(v.topic===3)body=note('仅列原单实耗，未推算库存余额、物料等待或在制峰值。')+table(['实耗凭据','物料','用料批','数量'],j.material_actuals.filter(t=>t.action==='consumed').map(t=>row([proof(t.seq,'#'+t.seq),t.part,t.lot,quantity(t)])))
  return tabs(v)+block('原试制档案期末　'+a.test,body,btn('openArchive',c.archive,'期末凭据','link'))
}
export function reportAction(c,s,go,id){
  const v=s.report
  if(go==='archiveEvidence'){
    const e=archives[c.archive]?.events.find(x=>x.seq===+id&&x.seq<=c.boundary)
    if(e)show(c.source+'　原试制凭据',rawEvent(e))
    return 'modal'
  }
  if(go==='reportTopic')v.topic=+id
  if(go==='reportJob'||go==='reportOrder'||go==='reportScope'){
    const next=id===''?null:+id
    if(v.job!==next)v.window=null
    v.job=next
    if(go==='reportOrder')v.topic=1
  }
  const type=v.topic===3?'material':'resource'
  if(go==='reportLocate'){v.resourceKind='';v.resource=id}
  if(go==='reportItem')v[type]=id
  if(go==='reportKind'||go==='reportReveal')v[type+'Kind']=id
}
export function comparisonReport(c,s,left){
  if(!s.report){
    const w=c.plan?.windows[s.window],id=w?.id??s.originFocus?.job
    s.report={topic:0,job:c.plan?.jobs.findIndex(j=>j.id===id)??null,window:s.window,materialKind:'',resourceKind:''}
  }
  const v=s.report
  if(!c.plan)return {body:archiveEvidence(c,v),detail:''}
  if(!c.plan.jobs.length)return {body:note('当前计划没有工单，不计算交付、负荷或用料。'),detail:''}
  const ctx=context(c,s,left)
  const view=v.topic===0?delivery(ctx):v.topic===1?schedule(ctx):constraints(ctx,v.topic===3)
  return {body:tabs(v)+view.body+note(missing[v.topic]),detail:view.detail}
}
