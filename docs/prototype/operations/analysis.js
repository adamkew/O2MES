import {action,btn,choice,head,block,table,row,split,note,strip,props,rawEvent,stamp,products,pick,unique,switches} from './shared.js'
import {comparable,decisionFor,original,successor,terms} from './quality.js'
import {lineage} from './lineage.js'

const value=m=>`${m.value} ${m.unit==='um'?'μm':m.unit}`
const evidence=(n,title)=>btn('evidence',n,`${title} #${n}`,'link')
const visitName=v=>`#${v.token}　${v.step}`
const duration=v=>v.end_ms-v.start_ms
const title=(a,name)=>head(name,`<small>${a.test}　/　${a.job.id}　${products[a.job.recipe]}　/　档案期末 ${stamp(a.end)}</small>`)
const retained=text=>`<p class="kept">筛选外保留${text}，未自动换选。</p>`
const mark=(label,n,max,description)=>`<span>${label}</span><span class="meter"><i style="width:${n/(max||1)*100}%"></i></span><b>${description}</b>`

function delivery(j){
  const qty=n=>`${n} ${j.unit}`
  return block('这张工单满足交付目标了吗？',table(['口径','目标','期末事实','差异或缺项'],[
    row(['净可交',`需求 ${qty(j.qty)}`,qty(j.deliverable_qty),`缺口 ${qty(j.uncovered_qty)}`]),
    row(['工单结束',`交期 ${stamp(j.due)}`,stamp(j.end_ms),`逾期 ${stamp(j.late_ms)}`]),
    row(['仓管实收','按期实收','未提供','无法判断'])
  ],'difference')+`<small>本单合格 ${qty(j.good)}，冻结 ${qty(j.held_qty)}，报废 ${qty(j.scrapped_qty)}。工单结束不等于发运或实收。</small>`)
}
function jobInfo(a){
  const j=a.job
  return head('工单依据',action('version','模型版本','Layers','link'),2)+strip(j.id,j.part+'　/　'+j.recipe)+props([['需求',`${j.qty} ${j.unit}`],['开工',stamp(j.start_ms)],['工单结束',stamp(j.end_ms)],['工序访问',j.resource_actuals.length+' 次']])+block('已确认',`<p>缺口和逾期取自本单期末报告，不合并其他产品或工单。</p>`+j.corrections.map(x=>evidence(x.seq,'履约凭据')).join(''))+block('尚待核实','<p>核对仓管实收和发运凭据后，才能判断实际交付。</p>')
}
function performance(s,a,v,detail){
  const j=a.job,all=j.resource_actuals,mode=s.perfMode,device=mode===2
  const subset=mode===1?all.filter(x=>!s.perfStep||x.step===s.perfStep):device?all.filter(x=>!s.perfAsset||x.machine===s.perfAsset):all
  const work=[...subset].sort((x,y)=>duration(y)-duration(x)||x.token-y.token)
  const selected=s.perfSelected&&s.perfSelected===v.token?v.token:null
  const toolbar=switches('perfMode',['工单交付','工序耗时','设备使用'],mode)
  const filter=mode===1?pick('perfStep','按工序筛选',[['','全部工序'],...unique(all.map(x=>x.step)).map(x=>[x,x])],s.perfStep):''
  const rank=work.slice(0,mode===0?4:10).map(x=>choice('visit',x.token,mark(visitName(x),duration(x),duration(work[0]),stamp(duration(x))),selected,'point')).join('')
  let chart=block('哪些访问耗时最长？',`<small>按开工至结束排序，含等待。列出 ${Math.min(mode===0?4:10,work.length)} / ${work.length} 次，条长相对本组最长区间。</small><div class="ranking" data-scroll="rank">${rank}</div>`,filter)
  if(device){
    const groups=unique(all.map(x=>x.machine)).map(id=>[id,all.filter(v=>v.machine===id).length]).sort((a,b)=>b[1]-a[1])
    chart=block('哪些设备参与派工最多？',`<small>本单 ${all.length} 次派工，每次只计一次。点击设备筛选明细。未提供实际占用、计划工时和 OEE。</small><div class="ranking" data-scroll="rank">`+groups.map(([id,n])=>choice('perfAsset',id,mark(id,n,groups[0][1],n+' 次'),s.perfAsset,'point')).join('')+'</div>',btn('perfAsset','','全部设备','link'))
  }
  const list=table(['派工 / 工序','设备','成员','开始 — 结束','区间'],work.map(x=>row([choice('perfVisit',x.token,`${visitName(x)}<small>${x.recipe}</small>`,selected,'name'),x.machine,x.lots.join('、'),`${stamp(x.start_ms)} — ${stamp(x.end_ms)}`,stamp(duration(x))],x.token===selected)),'perf-list')
  const out=selected&&!subset.includes(v)?retained('派工 #'+selected):''
  const side=selected?out+detail(v,true)+action('trace','追溯此次访问','Route','sub',selected):jobInfo(a)
  return split(title(a,'绩效分析')+toolbar+(!mode?delivery(j):'')+chart+block((device&&s.perfAsset?s.perfAsset+'　':'')+'访问明细',list,`<small>${work.length} 次</small>`),side,'study performance')
}
function qualityInfo(a,m){
  const j=a.job,prev=original(j,m),next=successor(j,m),d=decisionFor(j,m)
  const link=(x,text)=>btn('reading',x.seq,`${text} #${x.seq}　${value(x)}`,'link')
  const relation=next?link(next,'已更正，查看'):prev?note(`更正 #${prev.seq}，原值 ${value(prev)}。`)+link(prev,'查看原值'):''
  return head('所选测量 #'+m.seq,action('readingSheet','检验单','ClipboardList','link',m.seq),2)+strip(value(m),m.reference)+props([['批次 / 派工',`${m.lot} / #${m.token}`],['工序',m.step],['时间',stamp(m.time_ms)],['量具',m.gauge],['测量结果',m.pass?'通过':'未通过']])+relation+
    block('直接处置依据',d?evidence(d.seq,'处置')+`<p>${d.reason}</p>`:note('没有直接引用这条读数的处置。'))+action('trace','追溯本次访问','Route','sub',m.token)+block('原始事件',rawEvent(a.events[m.seq-1]))
}
function comparison(s,m,items){
  const rel=items.filter(x=>comparable(x,m))
  const low=Math.min(m.lower,...rel.map(x=>x.value)),high=Math.max(m.upper,...rel.map(x=>x.value))
  const pos=x=>6+88*(x-low)/(high-low||1)
  const chart=rel.map(x=>choice('plotReading',x.seq,`<span>#${x.seq}　${x.supersedes==='-'?'原测':'更正'}</span><span class="range" style="--lo:${pos(m.lower)}%;--hi:${pos(m.upper)}%;--value:${pos(x.value)}%"><i></i></span><b>${value(x)}</b>`,s.read,'point')).join('')
  return block(`${terms[m.characteristic]||m.characteristic}　${m.spec}　版次 ${m.revision}`,`<small>阴影为产品规格 ${m.lower} – ${m.upper} ${m.unit==='um'?'μm':m.unit}，点为原始记录。仅对照相同特性、规格和单位，不作控制图。</small><div class="plot" data-scroll="comparison">${chart}</div>`,`<small>${rel.length} 条可比读数</small>`)
}
function quality(s,a,v,detail){
  const j=a.job,all=j.measurements,m=all.find(x=>x.seq===s.read)
  const specs=unique(all.map(x=>x.spec))
  const spec=pick('analysisSpec','检验规范',[['','全部规范'],...specs.map(k=>[k,terms[all.find(m=>m.spec===k).characteristic]||k])],s.analysisSpec)
  const filters={over:x=>x.pass===false,correct:x=>successor(j,x)||original(j,x),rework:x=>decisionFor(j,x)?.action==='rework'}
  const items=all.filter(x=>(!s.analysisSpec||s.analysisSpec===x.spec)&&(!s.analysisKind||filters[s.analysisKind](x)))
  const kind=pick('analysisKind','读数类型',[['','全部记录'],['over','超差读数'],['correct','原值与更正'],['rework','返工依据']],s.analysisKind)
  const scope=`<div class="line study-tools"><div class="actions">${spec}${kind}${btn('qualityReset','','重置','link')}</div><small>筛选内 ${unique(items.map(x=>x.token)).length} 次检验　${items.length} 条读数</small></div>`
  const overview=`<div class="study-sum"><b>全单 ${unique(all.map(x=>x.token)).length} 次检验</b><span>${all.length} 条读数</span><span>${all.filter(x=>x.pass===false).length} 条超差</span><span>${j.decisions.filter(x=>x.action==='rework').length} 次返工处置</span><span>工单报废 ${j.scrapped_qty} ${j.unit}</span></div>`
  const lines=items.map(x=>{
    const prev=original(j,x),next=successor(j,x),d=decisionFor(j,x)
    const relation=next?`已由 #${next.seq} 更正`:prev?`更正 #${prev.seq}`:'原测量'
    return row([`#${x.token}　${x.step}<small>${x.lot}</small>`,choice('reading',x.seq,`#${x.seq}　${value(x)}<small>${x.pass?'通过':'超差'}</small>`,s.read,'name'),relation,d?`${({accept:'接收',rework:'返工',scrap:'报废'})[d.action]||d.action} #${d.seq}`:'未直接引用'],x===m)
  })
  const list=block('处置依据是哪条读数？',items.length?table(['检验访问','实测记录','更正关系','直接处置'],lines,'reading-list'):note('没有匹配的测量。请调整筛选。'))
  const chart=!m?note('所选访问未提供测量。选择一条记录再比较规格。'):!items.includes(m)?retained('测量 #'+m.seq):comparison(s,m,items)
  return split(title(a,'质量与异常')+overview+scope+list+chart,m?qualityInfo(a,m):detail(v,true),'study study-quality')
}
export function analysis(s,a,v,lot,tab,detail){
  if(tab===1)return quality(s,a,v,detail)
  if(tab===2)return lineage(s,a,v,lot,title(a,'追溯调查'),detail)
  return performance(s,a,v,detail)
}
