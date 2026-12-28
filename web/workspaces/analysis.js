import {badge,block,choice,esc,head,note,props,row,split,stamp,strip,switches,table} from './shared.js'
import {evidence} from '../workbench-model.js'
export const analysisTabs=['绩效分析','质量与异常','追溯调查']
const span=v=>Number.isFinite(v.start_ms)&&Number.isFinite(v.end_ms)?v.end_ms-v.start_ms:null
export function studyPage(s,state,controls,detail){
  const e=evidence(s,state.job,state.lot),j=e.job,a=state.study
  const title=head(analysisTabs[a.tab],`<small>${esc(s.model.name)}　/　${stamp(s.time_ms)}</small>`)
  const frame=(body,side)=>split(title+controls+body,side,'study wb-report')
  if(!j||!e.visits)return frame('',note('当前范围没有可核对的工单或生产批。'))
  const info=head('工单依据',badge('试制快照'),2)+strip(esc(j.id),esc(j.part)+'　/　'+esc(j.recipe))+props([['整单需求',j.qty+' '+j.unit],['开工',stamp(j.start_ms)],['工单结束',stamp(j.end_ms)],['要求交期',stamp(j.due)],['访问记录',e.visits.length+' 条']])
  if(a.tab===2)return frame(detail,info+block('取证范围',note('按工单、批次查实耗、实测和收货；不能据同一料号推断单件装配关系。')))
  if(a.tab===1){
    const items=e.readings.filter(x=>a.filter===0||(a.filter===1?!x.pass:x.supersedes&&x.supersedes!=='-'))
    const m=items.find(x=>x.seq===a.reading&&x.seq!=null)
    const prior=m&&m.supersedes&&m.supersedes!=='-'&&e.readings.find(x=>x.seq<m.seq&&x.lot===m.lot&&x.token===m.token&&x.reference===m.supersedes&&x.spec===m.spec&&x.revision===m.revision&&x.unit===m.unit)
    const decisions=m?e.decisions.filter(x=>x.token===m.token&&x.lot===m.lot&&x.reference===m.reference):[]
    const list=items.length?table(['派工 / 批次','测量 / 特性','实测','当时规格','判定'],items.map(x=>row([esc('#'+x.token+' / '+x.lot),x.seq!=null?choice('reading',x.seq,esc('#'+x.seq+'　'+x.characteristic),a.reading,'name'):esc(x.characteristic),esc(x.value+' '+x.unit),esc(x.lower+' – '+x.upper),badge(x.pass?'合格':'超差',x.pass?'cool':'wait')],x===m))):note('当前范围没有匹配的实测。')
    return frame(block('哪些测量需要复核？',list,switches('reading-filter',['全部','超差','更正'],a.filter)),m?head('所选测量 #'+m.seq,'',2)+strip(esc(m.characteristic),esc(`${m.value} ${m.unit}　/　${m.reference}`))+props([['生产批',m.lot],['派工','#'+m.token],['规格版次',m.revision],['量具',m.gauge],['检验人',m.inspector],['更正来源',m.supersedes]])+
      (prior?block('更正前原值',choice('reading',prior.seq,esc(`#${prior.seq}　${prior.value} ${prior.unit}　${prior.reference}`),m.seq,'listbtn')):'')+block('引用本次实测的处置',decisions.map(x=>note(esc('#'+x.seq+'　'+x.reason))).join('')||note('未提供直接引用。')):info+note('选择一条测量查看原值与处置。'))
  }
  const delivery=block('这张工单满足交付目标了吗？',table(['口径','目标','截面事实','差异或缺项'],[
    row(['工单产出',esc(j.qty+' '+j.unit),esc(j.good??'未提供'),j.remaining==null?'未提供':'剩余 '+esc(j.remaining)]),
    row(['工单结束',stamp(j.due),stamp(j.end_ms),!Number.isFinite(j.end_ms)?'尚无结束记录':j.end_ms===j.due?'按时':(j.end_ms>j.due?'逾期 ':'提前 ')+stamp(Math.abs(j.end_ms-j.due))]),
    row(['仓管实收','按实收凭据',j.fulfillment?esc(j.fulfillment.receipts.reduce((n,x)=>n+x.qty,0)+' '+j.unit):'未提供','不等于外部确认'])
  ],'difference'))
  const visits=e.visits.map((v,i)=>({v,i,ms:span(v)})),rank=visits.filter(x=>x.ms!=null).sort((a,b)=>b.ms-a.ms).slice(0,6)
  const current=visits.find(x=>JSON.stringify([x.v.token,x.v.lots])===a.visit)?.v
  const key=v=>JSON.stringify([v.token,v.lots])
  const chart=block(a.mode===2?'哪些设备上的访问耗时较长？':'哪些访问耗时最长？',`<small>按开工到结束的单次区间排列。组批成员共享区间，不累加为设备占用。</small><div class="ranking">${rank.map(({v,ms})=>choice('visit',key(v),`<span>#${v.token}　${esc(a.mode===2?v.machine:v.step)}</span><span class="meter"><i style="width:${ms*100/(rank[0].ms||1)}%"></i></span><b>${stamp(ms)}</b>`,a.visit,'point')).join('')||note('未提供完整开工与结束记录。')}</div>`)
  const list=block('访问明细',table(['派工 / 工序','设备','成员','开工 – 结束','区间'],visits.map(({v,ms})=>row([choice('visit',key(v),esc('#'+v.token+'　'+v.step),a.visit,'name'),esc(v.machine),esc(v.lots.join('、')),stamp(v.start_ms)+' – '+stamp(v.end_ms),stamp(ms)],v===current)),'perf-list'))
  return frame(switches('perf',['工单交付','工序耗时','设备使用'],a.mode)+(!a.mode?delivery:'')+chart+list,info+(current?block('派工 #'+current.token,props([['工序',current.step],['设备',current.machine],['人员',current.employee],['成员',current.lots.join('、')],['区间',stamp(span(current))]])):note('选择一次访问核对设备、人员与成员。')))
}
