import {action,choice,btn,head,pick,table,row,stamp,note,unique,props,show,rawEvent} from './shared.js'

const tabs={checks:'检验记录',values:'测量与更正',decisions:'质量处置',again:'返工复检'}
export const terms={HoleDiameter:'孔径',BoreID:'内孔直径',FirstOD:'首件外径',ShaftOD:'轴外径',Torque:'扭矩'}
const name=m=>terms[m.characteristic]||m.characteristic
const unit=m=>m.unit==='um'?'μm':m.unit
const value=m=>`${m.value} ${unit(m)}`
const limits=m=>`${m.lower} – ${m.upper} ${unit(m)}`
const verdict=d=>({accept:'接收',rework:'返工',scrap:'报废'})[d.action]||d.action
const status=d=>`<span class="badge ${d.action==='accept'?'cool':'wait'}">${verdict(d)}　#${d.seq}</span>`
const same=(x,y)=>x.job===y.job&&x.lot===y.lot&&x.token===y.token
export const decisionFor=(j,m)=>j.decisions.find(d=>same(d,m)&&d.reference===m.reference)
const readingFor=(j,d)=>j.measurements.find(m=>same(d,m)&&d.reference===m.reference)
export const comparable=(x,m)=>x.spec===m.spec&&x.revision===m.revision&&x.characteristic===m.characteristic&&x.unit===m.unit&&x.lower===m.lower&&x.upper===m.upper
export const successor=(j,m)=>j.measurements.find(x=>same(x,m)&&comparable(x,m)&&x.supersedes===m.reference)
export const original=(j,m)=>j.measurements.find(x=>same(x,m)&&comparable(x,m)&&x.reference===m.supersedes)
const source=(x,title)=>btn('evidence',x.seq,`${title} #${x.seq}`,'link')
const kind=(j,m)=>original(j,m)?`更正 #${original(j,m).seq}`:successor(j,m)?`已由 #${successor(j,m).seq} 更正`:'原测量'

// A ruler compares measurements, not decisions. Never evaluate pass/fail from pixel positions.
function ruler(s,j,m,series){
  const readings=series.filter(x=>comparable(x,m))
  const lo=Math.min(m.lower,...readings.map(x=>x.value)),hi=Math.max(m.upper,...readings.map(x=>x.value))
  const pos=n=>6+88*(n-lo)/(hi-lo||1)
  const marks=readings.map(x=>choice('measure',x.seq,`<span>#${x.seq}　${x.supersedes==='-'?'原测':'更正'}</span><span class="range" style="--lo:${pos(x.lower)}%;--hi:${pos(x.upper)}%;--value:${pos(x.value)}%"><i></i></span><b>${value(x)}</b><span>${x.pass?'通过':'未通过'}</span>`,s.read,'point')).join('')
  return `<div class="ruler">${head(`${name(m)}　规格 ${limits(m)}`,action('readingSheet','检验单','ClipboardList','link',m.seq),2)}${marks}</div>`
}
function sheet(s,j,m){
  if(!m)return note(`派工 #${s.visit} 没有关联测量。请从列表选择检验记录。`)
  const d=decisionFor(j,m),prev=original(j,m),next=successor(j,m)
  const relation=next?`已由 #${next.seq} 更正`:prev?`更正了 #${prev.seq}`:''
  const ref=d?source(d,verdict(d))+'<span>'+d.reason+'</span>':'没有直接引用这条读数的处置'
  return ruler(s,j,m,j.measurements.filter(x=>same(x,m)))+`<div class="q-links">${source(m,'读数')}<span>${relation}</span>${ref}</div>`
}
export function readingSheet(a,id){
  const j=a.job,m=j.measurements.find(x=>x.seq===+id),d=decisionFor(j,m)
  const req=a.events.find(({event:e})=>e[0]==='inspection-required'&&e[1]===m.token&&e[2]===m.spec)
  const trace=[req,original(j,m),m,successor(j,m),d].filter(Boolean).map(x=>rawEvent(a.events[x.seq-1])).join('')
  show(`检验单 · ${m.step} #${m.token}`,props([['工单 / 批次',`${j.id} / ${m.lot}`],['工艺 / 特性',`${m.recipe} / ${name(m)}`],['规范',`${m.spec}　版次 ${m.revision}`],['规格范围',limits(m)],['实测',`#${m.seq}　${value(m)}　${m.pass?'通过':'未通过'}`],['量具 / 测量人',`${m.gauge} / ${m.employee}`],['时间',stamp(m.time_ms)],['记录依据',`${m.reference}　${kind(j,m)}`],['直接处置',d?`#${d.seq}　${verdict(d)}　${d.reason}`:'未直接引用本条测量'],d&&['处置人 / 时间',`${d.actor} / ${stamp(d.time_ms)}`]])+head('原始凭据','',2)+trace)
  return 'modal'
}

// Same-batch history is evidence of visits, not a computed rework status or a release.
function rechecks(s,a,m,decisions){
  const j=a.job,returns=decisions.filter(d=>d.action==='rework')
  if(!returns.length)return note('当前范围没有返工处置记录。不能把普通检验记作复检。')
  return returns.map(d=>{
    const from=readingFor(j,d)
    const later=j.measurements.filter(x=>x.job===d.job&&x.lot===d.lot&&x.recipe===from.recipe&&x.step===from.step&&x.spec===from.spec&&x.token>d.seq)
    const history=[from,...later]
    const rows=history.map(x=>{
      const dec=decisionFor(j,x)
      return row([choice('qRead',x.seq,`#${x.token}　${x===from?'返工前':'再次检验'}`,s.read,'entry'),`#${x.seq}　${value(x)}`,kind(j,x),dec?status(dec):'未直接引用'],x===m)
    })
    const events=a.events.filter(e=>e.event[0]==='reworked'&&e.event[1]===d.lot&&e.request_id===a.events[d.seq-1].request_id&&e.seq>d.seq)
    const links=events.map(e=>source(e,'返工至'+e.event[3])).join('')
    const compare=m&&history.includes(m)?ruler(s,j,m,history):note('选择一条读数，对照同批同工序、同版次和单位的测量。')
    return `<div class="q-return"><div class="q-links"><b>${d.lot}　${from.step}</b>${source(d,'返工')}<span>${d.reason}</span>${links}</div>${table(['派工 / 阶段','读数','测量关系','处置'],rows,'register')}${later.length?compare:note('没有同批同工序的后续检验记录。')}</div>`
  }).join('')
}
export function qualityDesk(s,a,v){
  const j=a.job,ms=j.measurements,m=ms.find(x=>x.seq===s.read&&x.token===v.token)
  const nav=Object.entries(tabs).map(([key,label])=>choice('qTab',key,label,s.qTab)).join('')
  const options=(key,title,values)=>pick(key,title,[['','全部'+title],...unique(values).map(x=>[x,x])],s[key])
  const filters=options('qStep','检验工序',ms.map(x=>x.step))+options('qLot','批次',ms.map(x=>x.lot).sort((a,b)=>a.localeCompare(b,'zh',{numeric:true})))
  const match=x=>(!s.qStep||x.step===s.qStep)&&(!s.qLot||x.lot===s.qLot)
  const values=ms.filter(match),decisions=j.decisions.filter(d=>match(readingFor(j,d)))
  const tokens=unique(values.map(x=>x.token))
  const summary=`${tokens.length} 次检验　${values.length} 条读数`
  let body
  if(!values.length)body=note('没有匹配记录。原选择保留，请调整工序或批次。')
  else if(s.qTab==='again')body=rechecks(s,a,m,decisions)
  else if(s.qTab==='checks'){
    body=table(['派工 / 检验工序','批次','检验特性','量具','读数','质量处置'],tokens.map(t=>{
      const group=values.filter(x=>x.token===t),first=group[0]
      return row([choice('qVisit',t,`#${t}　${first.step}`,s.visit,'entry'),first.lot,unique(group.map(name)).join('、'),unique(group.map(x=>x.gauge)).join('、'),group.length+' 条',decisions.filter(d=>d.token===t).map(status).join('')||'未提供'],s.visit===t)
    }),'register')
  }else if(s.qTab==='values'){
    body=table(['测量 / 特性','派工','批次','量具','测量值','测量关系'],values.map(x=>row([choice('qRead',x.seq,`#${x.seq}　${name(x)}`,s.read,'entry'),'#'+x.token,x.lot,x.gauge,value(x),kind(j,x)],x===m)),'register')
  }else{
    body=table(['处置 / 决定','批次','直接依据','处置人','原因','时间'],decisions.map(d=>{
      const x=readingFor(j,d)
      return row([choice('qRead',x.seq,status(d),s.read,'entry'),d.lot,'读数 #'+x.seq,d.actor,d.reason,stamp(d.time_ms)],x===m)
    }),'register')
  }
  const detail=m&&!match(m)?note(`读数 #${m.seq}（${m.lot}，${m.step}）不在筛选范围内。仍保留原记录。`):s.qTab==='again'?'':sheet(s,j,m)
  return `<section class="ledger quality" data-quality="${s.qTab}"><div class="ledger-tabs">${nav}<small>${j.id} · 只读</small></div><div class="line q-filter"><b>${summary}</b>${filters}${btn('qReset','','重置','link')}</div>${body}${detail}</section>`
}
