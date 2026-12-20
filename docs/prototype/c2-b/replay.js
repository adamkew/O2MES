import {btn,ib,icon,tab,pick,search,props,section,empty,badge,panel,num,ms,val,by,table,tr,findGeo,mapTools} from './ui.js'
import {figures,drawing,portrait} from './drawing.js'

const titles={ordered:'工单下达',demand:'需求核算',supplied:'物料补给',lot:'建批',job:'创建工单',dispatched:'派工',accepted:'接单',started:'开工',reported:'报工',waiting:'等待',reading:'实测',inspected:'检验',consumed:'耗用',issued:'发料',received:'入库',fulfilled:'履约',reworked:'返工',serialized:'单件编号',loaded:'组批装载','inspection-required':'待检验','quality-decision':'质量判定','unit-entered':'单元准入','unit-assigned':'单元派工关联','unit-exited':'单元出站','work-completed':'加工完成','job-reconciled':'对账关单','warehouse-received':'仓库实收','output-awaiting-receipt':'等待实收','rework-authorized':'返工批准','kit-movement':'线边配送','input-confirmed':'用料确认','inputs-consumed':'投料','bind-unit':'绑定单件','job-scheduled':'计划排入','job-released':'释放工单','job-authorized':'准入授权','material-received':'来料登记','material-inspected':'来料检验','material-disposition':'来料处置'}
const title=e=>titles[e.event[0]]||e.event[0]
const raw=e=>e.event.slice(1).flat(Infinity).join('　')
const cat={all:'全部记录',quality:'质量检验',material:'物料收发',dispatch:'派工与报工',unit:'制造单元'}
const groups={quality:['reading','inspection-required','quality-decision','inspected','reworked','rework-authorized'],material:['received','consumed','issued','supplied','input-confirmed','kit-movement','warehouse-received','material-received','output-awaiting-receipt'],dispatch:['dispatched','reported','started','work-completed','accepted'],unit:['unit-entered','unit-assigned','unit-exited']}
const has=(e,type)=>e.event[0]===type
const at=(e,t)=>e.time_ms<=t
// Each fixture has exactly one job. Future outcome, phase, crew changes and closing
// totals must not be read from the final job when projecting earlier events.
export function prefix(s){
  const {data,through}=s,{job}=data
  const events=data.events.filter(e=>at(e,through)),last=events.at(-1)
  const reports=new Map(events.filter(e=>has(e,'reported')).map(e=>[e.event[1],e]))
  const dispatches=job.resource_actuals.filter(a=>a.dispatch_ms<=through).map(({dispatch_ms,recipe,step,machine,path,lots,token,qty})=>({dispatch_ms,recipe,step,machine,path,lots,token,qty,report:reports.get(token)}))
  const measurements=job.measurements.filter(m=>at(m,through)),decisions=job.decisions.filter(a=>at(a,through))
  const materials=job.material_actuals.filter(m=>at(m,through))
  const order=events.find(e=>has(e,'ordered')),done=events.find(e=>has(e,'fulfilled'))
  const enter=events.find(e=>has(e,'unit-entered')),exit=events.find(e=>has(e,'unit-exited'))
  const assignments=events.filter(e=>has(e,'unit-assigned'))
  const lotIds=[...new Set(dispatches.flatMap(a=>a.lots))]
  return {s,data,job,events,last,order,done,dispatches,measurements,decisions,materials,enter,exit,assignments,lotIds}
}
const filtered=c=>c.dispatches.filter(a=>(!c.s.lot||a.lots.includes(c.s.lot))&&(!c.s.scope||a.recipe===c.s.scope[0]&&a.step===c.s.scope[1])&&(c.s.filter==='all'||(c.s.filter==='pending'?!a.report:c.measurements.some(m=>m.token===a.token))))
export function align(s,latest=false){
  const c=prefix(s)
  if(!c.lotIds.includes(s.lot))s.lot=''
  const rows=filtered(c)
  if(latest||!rows.some(a=>a.token===s.token))s.token=rows.at(-1)?.token||0
  if(latest||s.seq>c.events.length)s.seq=0
}
function receipt(c){
  if(!c.order)return ''
  const part=by(c.data.model.parts,c.order.event[2])
  const qty=c.materials.filter(x=>x.action==='received'&&x.part===part.id).reduce((n,x)=>n+x.qty,0)
  return `<p>${part.id}　${val(c.order.event[3],part.unit)}</p><p>已入库 ${val(qty,part.unit)}</p>`
}
const counts=c=>`<div class="stats">${[['事件',c.events.length],['派工',c.dispatches.length],['实测',c.measurements.length],['返工',c.events.filter(e=>has(e,'reworked')).length]].map(([k,v])=>`<div>${k}<strong>${v}</strong></div>`).join('')}</div>`
function clock(c){
  const {s,data}=c
  return `<div class="timebar"><div class="heading"><h2>${icon('Clock')}试制时点</h2>${badge(s.through===data.end?'期末':'回放中')}</div>
    <form id="time"><label><input name="ms" aria-label="试制毫秒" inputmode="numeric" required pattern="[0-9]+" value="${s.through}"> ms</label><button class="secondary">定位</button></form><div role="alert" class="error">${s.timeError}</div>
    <input type="range" data-field="time" aria-label="回放时点" min="0" max="${data.end}" value="${s.through}">
    <div class="times">${ib('prev','上一事件时点','ChevronLeft',!data.events.some(x=>x.time_ms<s.through))}${btn('end','','返回期末','link',s.through===data.end?'disabled':'')}${ib('next','下一事件时点','ChevronRight',s.through===data.end)}</div></div>`
}
function rail(c,extra){
  const {s,order,done,data,events,enter,exit,assignments}=c
  return `<aside class="explorer run"><div class="tree" data-scroll="runrail"><h2>${icon('BookOpen')}试制记录</h2><p>${data.title}</p>${clock(c)}${extra}
    ${section('工单',order?`<h2>${order.event[1]}</h2>${receipt(c)}${done?badge('已履约','ok'):'尚未履约'}`:'尚未下单')}
    ${data.model.unitCalls.length?section('单元执行',enter?`<b>${enter.event[6]}　#${enter.event[2]}</b><p>${assignments.length} 次关联派工</p>${exit?'已出站':'占用 1 批位'}`:'尚未准入'):''}
    ${section('数据来源',`<small>离线仿真，非生产现场<br>截至 ${s.through} ms，${events.length} 条事件</small>`)}</div></aside>`
}
function quality(c,list){
  return list.map(m=>{
    const d=c.decisions.find(x=>x.token===m.token&&x.reference===m.reference)
    return `<div class="reading"><div class="heading"><b>${m.spec}</b>${badge(m.pass?'范围内':'超差',m.pass?'ok':'fail')}</div><strong>${val(m.value,m.unit)}</strong><p>规范 ${val(`${m.lower}–${m.upper}`,m.unit)}</p>
      <div class="gauge"><i style="left:${Math.max(0,Math.min(98,25+50*(m.value-m.lower)/(m.upper-m.lower)))}%"></i></div>
      <small>${m.gauge} / ${m.reference}</small>${m.supersedes!=='-'?`<small>更正 ${m.supersedes}</small>`:''}
      ${d?btn('trace',d.seq,`${d.actor} 判定${d.action==='accept'?'合格':'返工'}　#${d.seq}`,'more'):c.measurements.some(a=>a.supersedes===m.reference)?'<p>已被更正</p>':'<p>未见对应质量判定</p>'}</div>`
  }).join('')
}
function context(c,a){
  if(!a)return panel('制造上下文',empty('当前范围内尚无派工。'))
  const readings=c.measurements.filter(m=>m.token===a.token),inputs=c.materials.filter(m=>m.token===a.token&&m.action==='consumed')
  const linked=c.assignments.find(e=>e.event[3]===a.token)
  const review=c.last&&has(c.last,'waiting')&&c.last.event[2]==='rework-review'&&a.lots.includes(c.last.event[1])&&c.decisions.at(-1)?.token===a.token
  return panel('制造上下文',`<div class="intro"><small>${a.recipe} / ${a.lots.join('、')}</small><h1>${a.step}</h1>${review?btn('trace',c.last.seq,badge(`待返工复核　#${c.last.seq}`,'wait'),'link'):''}</div>`+section(`派工 #${a.token}`,props([['派工时间',`${a.dispatch_ms} ms`],['设备',a.machine],['位置',a.path.join(' / ')],['资源',c.data.events[a.token-1].event.slice(7,10).filter(Boolean).join('、')],['报工',a.report?`#${a.report.seq}`:'未记录'],linked&&['单元执行','#'+linked.event[2]]]))+
    (readings.length?section('实测记录',quality(c,[...readings].reverse())):'')+
    (inputs.length?section('实耗凭据',inputs.map(m=>btn('trace',m.seq,`${m.part}　${val(m.qty,m.unit)}　${m.reference||m.lot}`,'more')).join('')):'')+
    (a.report||readings.length?'':empty('本次派工尚无报工记录。')),btn('trace',a.token,icon('History')+'查看派工原文','primary')+btn('design',a.token,'定位工程工序','secondary'))
}
const status=(c,a)=>{
  const d=c.decisions.find(x=>x.token===a.token)
  if(d)return d.action==='accept'?badge('判定合格','ok'):badge('判返工','fail')
  return a.report?badge('已报工','ok'):badge('未报工','wait')
}
function operations(c){
  const {s,data,lotIds}=c,rows=filtered(c),a=rows.find(x=>x.token===s.token)
  const batch=s.lot||a?.lots[0],line=c.dispatches.filter(d=>d.lots.includes(batch))
  const visible=rows,actual=a
  const sel=pick('lot','按派工批次筛选',[['','全部批次'],...lotIds.map(id=>[id,id])],s.lot)
  const flow=actual?`<div class="flow"><div class="heading"><h2>实际派工 <small>${batch} / ${actual.recipe}</small></h2><div>${ib('flowBack','向前查看派工','ChevronLeft')}${ib('flowNext','向后查看派工','ChevronRight')}</div></div><div class="strip" data-scroll="flow">${line.map(d=>btn('flow',d.token,portrait(findGeo(data.model.layouts[0],d.machine))+`<b>${d.step}</b><small>${d.machine} / #${d.token}</small>`,'slot',`aria-pressed="${d===actual}"`)).join(icon('ArrowRight'))}</div></div>`:''
  return figures(data.model.layouts[0])+rail(c,section('批次范围',sel+(s.scope?btn('clear','',s.scope.join(' / ')+icon('X'),'more'):'')))+`<main class="operations"><div class="heading"><h1>制造运营</h1>${badge('试制只读')}</div><div class="bar">${[['all','全部派工'],['pending','未报工'],['quality','已有实测']].map(([key,name])=>tab('filter',key,name,s.filter)).join('')}<small>${visible.length} 次</small></div>
    ${visible.length?table(['工序 / 路线','在制批次','设备','派工时间','记录'],[...visible].reverse().map(d=>tr([btn('dispatch',d.token,`#${d.token}　${d.step}`,'link')+`<small>${d.recipe}</small>`,d.lots.join('、'),d.machine,ms(d.dispatch_ms),status(c,d)],d===actual))):empty('当前时点与筛选范围内暂无派工。')}${flow}
    ${actual?`<div class="evidence">${icon('ClipboardList')}本次凭据 ${[...c.measurements,...c.materials,...c.decisions].filter(x=>x.token===actual.token).sort((a,b)=>a.seq-b.seq).map(x=>btn('trace',x.seq,`#${x.seq} ${title(data.events[x.seq-1])}`,'link')).join('')||'暂无物料或质量记录'}</div>`:''}</main>`+context(c,actual)
}
function monitor(c){
  const {s,data}=c,l=data.model.layouts[0],unreported=c.dispatches.filter(a=>!a.report),active=unreported.map(a=>a.machine)
  const id=s.device,records=c.dispatches.filter(a=>a.machine===id)
  return rail(c,section('派工进度',`${unreported.length} 次派工未报工`))+figures(l)+`<main class="monitor"><div class="board"><div class="map-head"><h2>派工分布</h2>${mapTools(s)}</div>${drawing(l,{flat:s.plane==='flat',labels:s.labels,zoom:s.zoom,selected:[id],active,busy:true})}<div class="legend"><span>${icon('Activity')}绿点：有未报工派工</span>无标记不代表设备可用</div></div>${counts(c)}</main>`+panel('设备记录',id?`<div class="intro"><small>${by(data.model.assets,id)?.pool||'库位'}</small><h1>${id}</h1></div>`+section('截至当前时点',records.length?[...records].reverse().map(x=>btn('openDispatch',x.token,`#${x.token} ${x.step}${status(c,x)}`,'more')).join(''):empty('该对象暂无设备派工。')):empty('在图上选择设备查看派工。'))
}
function log(c,trial){
  const {s,data,events}=c
  const items=events.filter(e=>(s.category==='all'||groups[s.category].includes(e.event[0]))&&`${e.seq} ${title(e)} ${e.event.join(' ')}`.toLowerCase().includes(s.term.trim().toLowerCase())).reverse()
  const limit=60,start=Math.min(s.page,Math.max(0,Math.ceil(items.length/limit)-1))*limit
  const selected=items.slice(start,start+limit).find(e=>e.seq===s.seq)||items[start]
  const links=Object.entries(cat).filter(([k])=>k!=='unit'||data.model.unitCalls.length).map(([k,name])=>tab('category',k,name,s.category)).join('')
  const reading=selected&&c.measurements.find(m=>m.seq===selected.seq)
  const related=selected&&(has(selected,'dispatched')?selected.seq:reading?.token||c.decisions.find(d=>d.seq===selected.seq)?.token)
  const detail=selected?`<div class="intro"><small>事件 #${selected.seq} / ${selected.time_ms} ms</small><h1>${title(selected)}</h1></div>`+(reading?quality(c,[reading]):'')+section('事件原文',`<pre>${JSON.stringify(selected.event,null,2)}</pre>`)+section('执行来源',props([['请求',selected.request_id],['工厂模型','v'+data.model.version],['执行内核',data.manifest.runtime],['场景',data.test]])):empty('当前范围无匹配记录。')
  const milestones=s.plant==='lydia'?[641,642,944,950,1050,1060,1070]:s.run==='p20'?[193000,194000,348000,349000,350000]:[0,1020000,18240000,22065000,data.end]
  return rail(c,trial?section('检查时点 / ms',`<div class="marks">${milestones.map(x=>tab('jump',x,x,s.through)).join('')}</div>`):'')+`<main class="log"><div class="heading"><h1>${trial?'仿真验证':'分析追溯'}</h1>${search('term','搜索事件、批次或凭据',s.term)}</div>${trial?counts(c):''}<div class="bar">${links}</div>
    ${items.length?table(['序号','时点 / ms','事件','记录内容'],items.slice(start,start+limit).map(e=>tr([btn('event',e.seq,'#'+e.seq,'link'),e.time_ms,btn('event',e.seq,title(e),'link'),`<span class="raw">${raw(e)}</span>`],selected===e))):empty('当前时点无匹配事件。')}
    <div class="pager">${ib('older','上一页','ChevronLeft',!start)}${items.length?start+1:0}–${Math.min(start+limit,items.length)} / ${items.length}${ib('newer','下一页','ChevronRight',start+limit>=items.length)}</div></main>`+panel('执行凭据',detail,related?btn('openDispatch',related,`查看派工 #${related}`,'primary'):'','ClipboardList')
}
export function replay(s){
  const c=prefix(s)
  return s.space==='roles'?operations(c):s.space==='monitor'?monitor(c):log(c,s.space==='trial')
}
