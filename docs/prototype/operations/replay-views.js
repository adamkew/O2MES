import {machines,units,materials,btn,choice,pick,block,note,table,row,stamp,esc,rawEvent,show} from './shared.js'
import {portrait} from '../c2-b/drawing.js'

// Project only the prefix supplied by the request cursor. No end-of-run reports here.
export function observed({history,dispatches,batch,end}){
  const lots=new Map(),visits=new Map(),movements=[],request=new Set(batch.map(x=>x.seq))
  for(const x of dispatches){
    const [,lot,id,step,machine,,qty,,,,recipe]=x.event
    visits.set(id,{id,step,machine,recipe,qty,unit:units[recipe],lot,members:new Map(),start:x.time_ms,here:request.has(x.seq)})
  }
  for(const x of history){
    const [kind,id]=x.event
    if(kind==='lot'){
      const [,,,part,,recipe]=x.event
      lots.set(id,{part,recipe})
    }
    if(kind==='loaded'){
      const [,,member,quantity]=x.event
      visits.get(id).members.set(member,quantity)
    }
    if(kind==='reported')visits.get(id).report=x.time_ms
    if(['waiting','issued','consumed','received','reworked','reading','quality-decision'].includes(kind))movements.push(x)
  }
  for(const v of visits.values())if(!v.members.size)v.members.set(v.lot,v.qty)
  return {lots,visits,movements,end,history}
}
function select(s,v,lot){
  s.token=v?.id
  s.machine=v?.machine||''
  s.lot=v?(v.members.has(lot)?lot:v.members.size===1?v.lot:''):lot||''
}
export function focusEvent(s,data,seq,member){
  const [kind,id,ref,,,,inspection]=data.history.find(x=>x.seq===seq).event
  const token=['dispatched','reading','quality-decision'].includes(kind)?ref:kind==='inspected'?inspection:
    ['accepted','started','work-completed','reported','loaded','inspection-required'].includes(kind)?id:null
  const lot=kind==='loaded'?ref:kind==='serialized'?ref:['waiting','issued','consumed','received','reworked','lot','approved'].includes(kind)?id:member
  const sameVisit=token!=null&&token===s.token
  const previous=s.lot
  select(s,data.visits.get(token),data.lots.has(lot)?lot:sameVisit?previous:'')
  if(previous!==s.lot)s.previousLot=null
}
export function replayAction(s,data,go,id){
  const {visits,lots,history}=data
  if(go==='replayView'){
    if(+id===0&&visits.has(s.token))s.machine=visits.get(s.token).machine
    s.mode=+id;return
  }
  if(go==='replayRecord'){
    const x=history.find(x=>x.seq===+id)
    if(x)show('原试制凭据 #'+id,rawEvent(x))
    return 'modal'
  }
  if(go==='lotBack'){
    const {lot,token,via,parent,frame,anchor,machine}=s.previousLot
    Object.assign(s,{lot,token,frame,anchor,machine,previousLot:parent})
    return {via}
  }
  if(go==='relatedLot'){
    const x=history.find(x=>x.seq===+id),[kind,to,from]=x.event
    if(kind!=='consumed'||![to,from].includes(s.lot)||!lots.has(from)||!lots.has(to))return
    s.previousLot={lot:s.lot,token:s.token,via:id,parent:s.previousLot,frame:s.frame,anchor:s.anchor,machine:s.machine}
    select(s,null,s.lot===to?from:to);return
  }
  if(go==='replayLot'||go==='replayMember'){
    const v=visits.get(s.token)
    select(s,v?.members.has(id)?v:null,id)
    s.previousLot=null
    return
  }
  if(go==='simPin'||go==='replayMachine'){
    if(s.machine!==id){select(s,null,'');s.previousLot=null}
    s.machine=id;return
  }
  if(['replayPath','replayStep','replayBar'].includes(go)){
    const v=visits.get(+id)
    if(!v)return
    const filter=s.machine
    if(!v.members.has(s.lot))s.previousLot=null
    select(s,v,s.lot)
    if(go==='replayBar')s.machine=filter
    if(go==='replayPath')s.mode=1
  }
}
const label=v=>`#${v.id}　${v.step}　${v.machine}`
const count=v=>v.qty+' '+v.unit
const members=v=>[...v.members].map(([lot,n])=>`${lot} × ${n}`).join('、')
function selection(s,v){
  if(!v)return ''
  const shared=v.members.size>1
  const text=shared?`整次 ${count(v)}　${s.lot?`${s.lot}　${v.members.get(s.lot)} ${v.unit}`:'请选择成员批次'}`:`${s.lot}　${count(v)}`
  const options=shared?`<div class="replay-members">${[...v.members].map(([id,n])=>choice('replayMember',id,id+' × '+n,s.lot,'sub')).join('')}</div>`:''
  return `<div class="replay-focus"><div><b>${label(v)}</b><span>${text}</span>${btn('replayRecord',v.id,'派工原文','link')}</div>${options}</div>`
}
function log(s,items){
  const rows=items.map(v=>row([btn('simProof',v.id,`#${v.id}<span>${v.step}</span><small>${v.recipe}</small>`,'name'),v.machine,choice('replayPath',v.id,members(v)+'<small>查看工艺</small>',s.token,'replay-link'),count(v),stamp(v.start)],s.token===v.id||(!s.token&&v.here)))
  return block('截至本笔的派工　'+(s.machine||'全部设备'),rows.length?table(['派工 / 工序','设备','成员批次','数量','派工时间'],rows,'sim-log'):note('截至本笔，没有匹配派工。不能据此认定设备空闲。'),s.machine?btn('simPin','','全部设备','link'):'')
}
function route(s,data,active,describe,kinds){
  const {lots,visits,movements}=data
  const back=s.previousLot&&+s.previousLot.via<=data.end.seq?btn('lotBack','','返回 '+s.previousLot.lot,'sub'):''
  const filter=pick('replayLot','选择回放批次',[['','选择批次'],...[...lots].map(([id,x])=>[id,`${id}　${materials[x.part].label}　${x.recipe}`])],s.lot||'')
  const tools=`<div class="replay-filter">${filter}${back}</div>`
  if(!lots.size)return note('截至本笔，尚无建批凭据。')
  if(!s.lot)return tools+(active?selection(s,active):note('请选择批次查看工艺。仅列截至本笔有建批记录的批次。'))+log(s,[...visits.values()].reverse().filter(v=>!s.machine||s.machine===v.machine))
  const chain=[...visits.values()].filter(v=>v.members.has(s.lot))
  const steps=chain.map(v=>choice('replayStep',v.id,portrait(machines.find(m=>m.asset===v.machine))+`<b>${v.step}</b><small>${v.machine}　#${v.id}</small><small>${stamp(v.start)}</small>`,s.token,'replay-node')).join('')
  const path=steps?`<div class="replay-chain" data-scroll="chain">${steps}</div>`:note('截至本笔，该批次没有派工记录。')
  const rows=movements.filter(({event:[kind,id,ref]})=>id===s.lot||kind==='consumed'&&ref===s.lot).reverse().map(x=>{
    const [kind,to,from]=x.event,other=s.lot===to?from:to
    const related=kind==='consumed'&&lots.has(other)?btn('relatedLot',x.seq,'查看 '+other,'link'):''
    return row([btn('replayRecord',x.seq,`#${x.seq}<small>${kinds[kind]}</small>`,'name'),esc(describe(x.event))+related,stamp(x.time_ms)],x.seq===s.anchor)
  })
  const detail=active?selection(s,active)+btn('simProof',active.id,'查看截至本笔的派工凭据','link'):''
  return tools+block('批次工艺　'+s.lot,path+detail,`<small>按派工顺序 · ${chain.length} 次</small>`)+block('用料、等待与质量',rows.length?table(['原记录','记录内容','时间'],rows,'replay-facts'):note('截至本笔，没有关联记录。'))+'<small>仅按实耗联查来源与去向。等待记录不表示持续时间或当前在制数量。</small>'
}
function timeline(s,data,items,active){
  const limit=data.end.time_ms,position=t=>limit?100*t/limit:0
  const tool=pick('replayMachine','时间轴设备',[['','全部设备'],...machines.map(x=>[x.asset,x.asset])],s.machine)
  const rows=items.map(v=>{
    const done=v.report!==undefined,finish=done?stamp(v.report):'未见报工'
    const span=done?position(v.report)-position(v.start):0
    return choice('replayBar',v.id,`<span><b>${label(v)}</b><small>${members(v)}</small></span><span class="replay-scale"><i class="${done?'paired':'point-only'}" style="--start:${position(v.start)}%;--span:${span}%"></i></span><span>${stamp(v.start)}<small>${finish}</small></span>`,s.token,'replay-lane')
  }).join('')
  const ticks=limit?[0,.5,1].map(x=>`<span>${stamp(x*limit)}</span>`).join(''):'0 s'
  return `<div class="replay-filter">${tool}<small>派工至报工，不代表设备占用。竖线仅标派工。</small></div>`+selection(s,active)+(rows?`<div class="replay-axis"><b>工序 / 成员</b><div>${ticks}</div><b>派工 / 报工</b></div><div class="replay-lanes" data-scroll="lanes">${rows}</div>`:note('截至本笔，没有匹配派工。不能据此认定设备空闲。'))
}
export function canvas(s,data,map,describe,kinds){
  const {visits,lots}=data,mode=s.mode||0,active=visits.get(s.token)
  const items=[...visits.values()].reverse().filter(v=>!s.machine||v.machine===s.machine)
  const tools=`<div class="ledger-tabs">${['工厂布局','工单工艺','资源时间轴'].map((t,i)=>choice('replayView',i,t,mode)).join('')}</div>`
  const unavailable=s.token&&!active||s.lot&&!lots.has(s.lot)
  const message=unavailable?note('原选对象尚未出现在本笔，未替换选择。','warn'):''
  const safe=unavailable?{...s,token:null,lot:lots.has(s.lot)?s.lot:'',previousLot:null}:s
  const content=mode===1?route(safe,data,active,describe,kinds):mode===2?timeline(safe,data,items,active):map+'<small>◆ 本笔新增派工　橙色为选中设备。模型位置示意，不标注忙闲。</small>'+selection(safe,active)+log(safe,items)
  return tools+message+content
}
