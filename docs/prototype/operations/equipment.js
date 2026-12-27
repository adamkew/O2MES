import {action,btn,choice,esc,head,note,pick,props,row,show,stamp,table,unique,machines,equipment,serviceExamples} from './shared.js'
import {portrait} from '../c2-b/drawing.js'
import {terms,successor} from './quality.js'

const {assetsById,services,standards,preventivePlans,calibrationPlans}=equipment
const assets=Object.values(assetsById)
const tabs={assets:'设备台账',usage:'使用履历',service:'维修保养',gauge:'量具校准'}
const shape=id=>machines.find(m=>m.asset===id)
const west=Math.min(...machines.map(m=>m.x)),east=Math.max(...machines.map(m=>m.x))
const visits=(a,id)=>a.job.resource_actuals.filter(v=>v.machine===id)
const unit=u=>u==='um'?'μm':u
const assetPicker=id=>pick('eqId','选择设备',assets.map(x=>[x.id,`${x.id}　${x.pool}`]),id)
const matches=(s,x)=>(!s.eqPlace||s.eqPlace===x.place)&&[x.id,x.physical,x.serial,x.pool,...x.path].some(t=>t.toLowerCase().includes(s.eqQuery.toLowerCase()))

function registry(s,a){
  const list=assets.filter(x=>matches(s,x))
  const line=pick('eqPlace','按站位筛选',[['','全部站位'],...unique(assets.map(x=>x.place)).map(x=>[x,x])],s.eqPlace)
  const find=`<form id="find" class="actions"><input name="query" value="${esc(s.eqQuery)}" aria-label="查找设备" placeholder="设备、能力组或资产序列号"><button class="sub">查找</button>${btn('eqClear','','清空','link')}</form>`
  // Positions follow the model. Icons and labels are deliberately not to scale.
  const pins=list.map(x=>{
    const m=shape(x.id)
    return btn('eqPin',x.id,portrait(m)+`<span>${x.id}</span>`,'eq-pin',`aria-label="${x.id} ${x.pool} ${x.place}" aria-pressed="${s.eqId===x.id}" style="--x:${(m.x-west)/(east-west||1)};--z:${100*m.z/equipment.depth}%"`)
  }).join('')
  const map=`<div class="eq-map" data-scroll="layout"><div class="eq-floor">${pins}</div></div>`
  const rows=list.map(x=>row([choice('eqAsset',x.id,x.id,s.eqId,'entry'),x.pool,x.place,x.serial,visits(a,x.id).length+' 次'],s.eqId===x.id))
  const retained=!list.some(x=>x.id===s.eqId)?note(`当前设备 ${s.eqId} 不在筛选范围内，保留原选择。`):''
  return `<div class="line eq-filter"><b>模型设备　${list.length} 台</b>${line}${find}</div>`+(list.length?map:note('没有匹配设备，请清空筛选。'))+retained+
    `<div class="line eq-caption"><small>按模型坐标定位，图标不按比例。派工次数仅限本单。</small>${action('eqUsage','查看使用履历','History','sub')}</div>`+
    (list.length?table(['设备','能力组','站位','资产序列号','本单派工'],rows,'register'):'')
}
function usage(s,a){
  const items=visits(a,s.eqId)
  if(!items.length)return note('本单没有这台设备的派工记录。不能据此判断设备空闲或可派工。')
  const marks=items.filter(v=>Number.isFinite(v.start_ms)&&Number.isFinite(v.end_ms)).map(v=>{
    const start=100*v.start_ms/a.end,span=100*(v.end_ms-v.start_ms)/a.end
    return `<i class="${s.eqSource?.visit===v.token?'chosen':''}" style="--from:${start}%;--length:${span}%"></i>`
  }).join('')
  const timeline=`<div class="eq-time"><div class="line"><small>0 s</small><b>本单开工至结束区间</b><small>${stamp(a.end)}</small></div><div class="eq-track" aria-hidden="true">${marks}</div><small>含等待，短区间以刻线标示，精确时间见下表。空白不代表空闲。</small></div>`
  const rows=items.map(v=>row([choice('eqVisit',v.token,`#${v.token}　${v.step}`,s.eqSource?.visit,'entry'),v.lots.length>1?`共用 ${v.lots.length} 批`:v.lots[0],v.employee,stamp(v.start_ms),stamp(v.end_ms)],s.eqSource?.visit===v.token))
  return timeline+table(['派工 / 工序','成员批次','人员','开工','结束'],rows,'register')
}
function maintenance(id){
  const assignments=services.filter(x=>x.machine===id)
  const plans=preventivePlans.filter(x=>assignments.some(y=>y.id===x.service))
  const choices=unique(services.map(x=>x.machine)).filter(x=>x!==id).map(x=>btn('eqAsset',x,`查看 ${x} 的维修定义`,'link')).join('')
  const definitions=assignments.map(x=>props([['维修作业',x.id],['维修资格',x.technician],['验收资格',x.verifier]])).join('')
  return `<section>${head('故障维修',action('eqExample','维修请求示例','BookOpen','link','repair'),2)}${definitions||note('当前设备未配置维修作业。')}${choices}<p>本档案未提供维修工单、完修或验收凭据。维修定义不代表已报修。</p></section>`+
    `<section>${head('预防保养',action('eqExample','保养计划示例','BookOpen','link','preventive'),2)}${plans.map(p=>props([['计划',p.id],['版次',p.revision]])).join('')||note('本制品未提供该设备的保养计划，无法判断是否到期。')}<p>故障维修不能代替周期保养。完修后仍需按要求核对独立验收和复机条件。</p></section>`
}
function gauge(s,a){
  const specs=standards.filter(x=>x.gauge===s.eqId),plans=calibrationPlans.filter(p=>p.gauge===s.eqId)
  const choices=unique(standards.map(x=>x.gauge)).map(id=>choice('eqAsset',id,id,s.eqId,'sub')).join('')
  const ms=a.job.measurements.filter(x=>x.gauge===s.eqId)
  const calibration=plans.map(p=>`校准计划 ${p.id} · 版次 ${p.revision}`).join('、')||'未提供校准计划与批准证书，不能判断校准有效期。'
  const info=`<div class="eq-gauges"><b>规范引用的量具</b>${choices}${action('eqExample','校准请求示例','BookOpen','link','calibration')}</div>`
  if(!specs.length)return info+note('没有测量规范引用当前设备。请从上方选择量具。')
  const rows=ms.map(x=>row([choice('eqRead',x.seq,`#${x.seq}　${terms[x.characteristic]||x.characteristic}`,s.eqSource?.read,'entry'),`#${x.token}`,x.lot,`${x.value} ${unit(x.unit)}`,successor(a.job,x)?'已更正':x.supersedes==='-'?'原测量':'更正值'],s.eqSource?.read===x.seq))
  return info+note(calibration)+head(`产品测量　${ms.length} 条`,action('eqSpecs','查看规范 '+specs.length,'ClipboardList','link',s.eqId),2)+
    (rows.length?table(['读数 / 特性','派工','批次','测量值','记录'],rows,'register'):note('本单未提供使用此量具的产品测量。'))+'<small>产品测量不是校准记录。失准影响范围须从上次可信校准另行核对。</small>'
}
export function equipmentDesk(s,a){
  const nav=Object.entries(tabs).map(([id,title])=>choice('eqTab',id,title,s.eqTab)).join('')
  const bar=s.eqTab==='assets'?'':`<div class="line eq-caption">${assetPicker(s.eqId)}<small>${assetsById[s.eqId].place}　本单 ${visits(a,s.eqId).length} 次派工</small></div>`
  const content={assets:()=>registry(s,a),usage:()=>usage(s,a),service:()=>maintenance(s.eqId),gauge:()=>gauge(s,a)}
  return `<section class="ledger equipment" data-equipment="${s.eqTab}"><div class="ledger-tabs">${nav}<small>${a.job.id} · 只读</small></div>${bar}${content[s.eqTab]()}</section>`
}
export function equipmentInfo(s,a){
  const x=assetsById[s.eqId],m=shape(x.id)
  const badge=`<div class="blueprint">${portrait(m)}<small>${x.id} · 设备示意</small></div>`
  return head('制造上下文','<small>模型设备</small>',2)+badge+head(x.id,`<small>${x.pool}</small>`,2)+props([['实物编号',x.physical],['资产序列号',x.serial],['位置',x.path.join(' / ')],['坐标 X / Z',`${m.x} / ${m.z} mm`],['班次定义',x.shift],['本单派工',visits(a,x.id).length+' 次'],['实时状态','未连接']])+
    `<div class="actions">${['service','gauge'].includes(s.eqTab)?action('eqUsage','使用履历','History','sub'):''}${s.eqTab!=='assets'||!matches(s,x)?action('eqLocate','定位设备','LocateFixed','sub'):''}</div>`
}
export function equipmentDialog(go,id){
  if(go==='eqSpecs'){
    const specs=standards.filter(x=>x.gauge===id)
    show(`${id} · 产品测量规范`,table(['规范','版次','下限','上限','单位'],specs.map(x=>row([x.id,x.revision,x.lower,x.upper,unit(x.unit)])))+note('产品规格限值不是量具校准允差。'))
    return 'modal'
  }
  const {repair,plans,calibration}=serviceExamples
  const [service,pm,plan,point]=plans
  let title,body
  if(id==='repair'){
    const [fault,open,start,finish,verify]=repair
    title='维修请求 · 独立示例 P22'
    body=props([['故障设备',fault[1]],['报修单 / 维修作业',open[1]+' / '+open[2]],['原因',open[4]],['开修人',start[2]],['完修人 / 依据',finish[2]+' / '+finish[3]],['验收人 / 意见',verify[2]+' / '+verify[4]]])+note('来源：examples/factory/P22.scm。验收请求与完修请求独立，不能作为当前设备的复机凭据。')
  }else if(id==='preventive'){
    title='预防保养 · 独立模型示例'
    body=props([['计划 / 版次',pm[1]+' / '+pm[2]],['设备 / 维修作业',service[2]+' / '+pm[3]],['完成次数间隔',pm[7]+' 次'],['维修资格',service[3]],['验收资格',service[4]]])+note('来源：examples/business/assurance.scm。计划间隔不等于已到期，不从其他档案的派工次数推算。')
  }else{
    const [open,measure,review]=calibration
    title='校准请求 · 独立示例'
    body=props([['计划 / 量具',plan[1]+' / '+plan[3]],['校准单',open[1]],['校准点',point[1]],['标称值 / 允差',`${point[3]} ± ${point[4]} ${unit(point[2])}`],['校准前 / 后',`${measure[4]} / ${measure[5]} ${unit(measure[6])}`],['标准证书引用',measure[7]],['记录人 / 引用',measure[9]+' / '+measure[10]],['复核人 / 意见',review[4]+' / '+review[6]]])+note('来源：examples/business/assurance.scm 与 assurance-trial.scm。标准证书引用不能作为本档案量具的批准证书。')
  }
  show(title,note('独立示例，仅展示输入，未运行。不计入当前设备履历。','warn')+body)
  return 'modal'
}
