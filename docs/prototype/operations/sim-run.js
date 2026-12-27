import {archives,machines,equipment,materials,units,esc,btn,choice,head,block,table,row,note,props,split,stamp,rawEvent,show,unique,pick,eventsFor} from './shared.js'
import {windowWarning} from './methods.js'
import {alertName} from './workspace.js'
import {figures,portrait} from '../c2-b/drawing.js'
import {canvas,observed,focusEvent,replayAction} from './replay-views.js'

// One slider stop is a complete original request, never an interpolated factory state.
const endings=archives.map(a=>a.events.filter((x,i,all)=>x.request_id!==all[i+1]?.request_id))
const symbols=figures({machines,racks:[]})
const west=Math.min(...machines.map(m=>m.x)),east=Math.max(...machines.map(m=>m.x))
const interval=x=>`${x.start} – ${x.end}`
export const clock=t=>`${String(Math.floor(t/60)).padStart(2,'0')}:${String(t%60).padStart(2,'0')}`
export const minutes=s=>Number(s.slice(0,2))*60+Number(s.slice(3,5))

// Static intersection of two declared same-day inputs. No rescheduling or production forecast.
export function intersections(c){
  const stop=c.stop
  if(!stop)return []
  return c.plan.windows.flatMap((w,index)=>{
    if(w.asset!==stop.asset||w.date!==stop.date)return []
    const start=Math.max(minutes(w.start),minutes(stop.start)),end=Math.min(minutes(w.end),minutes(stop.end))
    return end>start?[{index,w,start:clock(start),end:clock(end),minutes:end-start}]:[]
  })
}
export const stopLabel=c=>c.stop?`${c.stop.asset}　${c.stop.date}　${interval(c.stop)}`:''
export function hitTable(c,go='simWindow'){
  if(!c.stop)return note('没有结构化停机时段，不从文字说明推断冲突。')
  if(!c.plan.windows.some(w=>w.asset===c.stop.asset&&w.date===c.stop.date))return note('未提供该设备当天的排程窗口，无法核对重叠。不能据此判断设备空闲。')
  const hits=intersections(c)
  return hits.length?table(['工单 / 工序','计划窗口','重叠时段','重叠时长'],hits.map(h=>row([
    btn(go,h.index,`${esc(h.w.id)}<small>${h.w.step}${h.w.frozen?' · 冻结':''}</small>`,'name'),interval(h.w),interval(h),`${h.minutes} 分钟`
  ])),'hit-list'):note('已提供的窗口与停机输入没有重叠。未排工序和其他任务仍需核实。')
}
function schedule(c,s,side){
  const all=c.plan.windows,selected=all[s.window],hits=intersections(c)
  const days=unique(all.map(w=>w.date)),day=s.day||days[0]
  const rows=all.filter(w=>w.date===day&&(!s.asset||w.asset===s.asset))
  const resources=unique(all.map(w=>w.asset))
  const filters=`<div class="actions">${days.length>1?pick('simDay','计划日期',days.map(d=>[d,d]),day):`<small>${day||''}</small>`}${pick('simAsset','按指定资源筛选',[['','全部资源'],...resources.map(k=>[k,k])],s.asset)}</div>`
  const lanes=unique(rows.map(w=>w.asset))
  const dayRows=all.filter(w=>w.date===day)
  const start=Math.min(...dayRows.map(w=>minutes(w.start))),end=Math.max(...dayRows.map(w=>minutes(w.end))),span=end-start
  const ids=unique(all.map(w=>w.id)),shortIds=unique(ids.map(id=>id.slice(-3))).length===ids.length
  const position=(x,y)=>`--start:${(minutes(x)-start)*100/span}%;--span:${(minutes(y)-minutes(x))*100/span}%`
  const axis=rows.length?`<div class="axis"><b>计划资源</b>${Array.from({length:8},(_,i)=>`<small>${clock(Math.round(start+span*i/8))}</small>`).join('')}</div>`:''
  const chart=lanes.map(k=>{
    const items=rows.filter(w=>w.asset===k)
    const bars=items.map(w=>{
      const i=all.indexOf(w),label=`${w.id}　${w.step}　${interval(w)}${w.frozen?'　冻结':''}`
      const narrow=(minutes(w.end)-minutes(w.start))/span<.125
      const text=narrow&&shortIds?w.id.slice(-3):w.id
      return btn('windowBar',i,(w.frozen?'◆ ':'')+esc(text),'bar',`style="${position(w.start,w.end)}" aria-pressed="${selected===w}" aria-label="${esc(label)}" title="${esc(label)}"`)
    }).join('')
    const marks=hits.filter(h=>h.w.asset===k&&h.w.date===day).map(h=>`<i class="stop-mark" style="${position(h.start,h.end)}"></i>`).join('')
    return `<div class="track"><b>${k}<small>${items[0].label}</small></b><div class="slots">${bars}${marks}</div></div>`
  }).join('')
  const chartBlock=rows.length?`<div class="chart">${axis}${chart}</div><small>◆ 冻结　橙色选中　短条显示单号末三位${c.stop?'　下方深红线标出与停机输入重叠的区间':''}　/　图止于 ${clock(end)}</small>`:note('此范围没有外部工序窗口。不能根据交期倒推排程。')
  const list=rows.length?table(['工单 / 工序','资源','计划窗口','约束'],rows.map(w=>row([choice('simWindow',all.indexOf(w),`${esc(w.id)}<small>${w.step}</small>`,s.window,'name'),w.asset,interval(w),w.frozen?'冻结':'指定设备'],w===selected))):''
  const title=head('虚拟运行','<span class="badge wait">计划输入 · 未运行</span>')
  const body=title+note('仅核对外部排程输入。未连接现场截面或仿真内核，不换机、不调序。','warn')+block('既定工序窗口',chartBlock,filters)+
    (c.stop?block(`停机核对　${stopLabel(c)}`,hitTable(c,'hitWindow'),'<small>全部输入窗口，非延期预测</small>'):'')+block('窗口明细',list||note('未提供排程，保留原工单需求。'))
  const hit=hits.find(h=>h.w===selected)
  const focus=selected?head('所选计划窗口',`<b>${esc(selected.id)}</b>`,2)+props([['资源',selected.asset+' '+selected.label],['工序',selected.step],['开始 / 结束',interval(selected)],['冻结条件',selected.frozen?'已冻结':'仅指定设备'],c.stop&&['与停机重叠',hit?hit.minutes+' 分钟':'不重叠']])+(!rows.includes(selected)?note('原选窗口不在当前筛选内，仍保留。'):''):''
  const conflict=selected?windowWarning(c.plan.jobs.find(j=>j.id===selected.id),selected):''
  return split(body,focus+conflict+side,'lab schedule-check')
}
const kinds={dispatched:'派工',loaded:'装载',waiting:'等待',accepted:'接单',started:'开工','work-completed':'加工结束',reported:'报工','inspection-required':'要求检验',reading:'测量','quality-decision':'质量处置',inspected:'检验',received:'入库',consumed:'实耗',issued:'领料',lot:'建批',fulfilled:'履约',serialized:'序列号',supplied:'到料',ordered:'订购',demand:'需求',job:'工单',reworked:'返工',approved:'批准'}
function describe(e){
  const [kind,id,ref,object,n]=e
  if(kind==='reading')return `${id}　派工 #${ref}　${e[5]} ${e[6]==='um'?'μm':e[6]}　${e[10]}`
  if(kind==='quality-decision')return `${id}　派工 #${ref}　${e[5]}　依据 ${e[6]}`
  if(kind==='dispatched')return `#${ref}　${object}　${n}　${e[6]} ${units[e[10]]}`
  if(kind==='waiting')return `${id}　${alertName(ref)}　${object}`
  if(kind==='loaded')return `派工 #${id}　${ref}　数量 ${object}`
  if(kind==='received')return `${id}　${materials[ref].label} ${object} ${materials[ref].unit}　${n}`
  if(kind==='issued'||kind==='consumed')return `${ref} → ${id}　${materials[object].label} ${n} ${materials[object].unit}`
  return e.slice(1,5).join('　')
}
function slice(c,s){
  const a=archives[c.archive],list=endings[c.archive],end=list[s.frame],first=s.frame?list[s.frame-1].seq:0
  const history=a.events.slice(0,end.seq),batch=history.slice(first)
  const dispatches=history.filter(x=>x.event[0]==='dispatched')
  return {a,list,end,history,batch,dispatches}
}
function locate(c,s,seq,member){
  s.anchor=seq;s.frame=endings[c.archive].findIndex(x=>x.seq>=seq)
  focusEvent(s,observed(slice(c,s)),seq,member)
}
export function startReplay(c,s,replayAnchor){
  if(c.plan)return
  if(replayAnchor){locate(c,s,replayAnchor);return}
  if(!c.visit)return
  const events=archives[c.archive].events.filter(x=>x.seq<=c.boundary)
  const visit=events.find(x=>x.event[0]==='dispatched'&&x.event[2]===c.visit)
  if(!visit)return
  const reading=events.find(x=>x.seq===c.reading&&x.event[0]==='reading'&&x.event[2]===c.visit&&(!c.member||x.event[1]===c.member))
  const load=events.find(x=>x.event[0]==='loaded'&&x.event[1]===c.visit&&x.event[2]===c.member)
  locate(c,s,(reading||load||visit).seq,c.member)
  s.mode=1
}
function replay(c,s){
  const view=slice(c,s),{a,list,end,batch,dispatches}=view
  const request=new Set(batch.map(x=>x.seq))
  const pins=machines.map(m=>{
    const records=dispatches.filter(x=>x.event[4]===m.asset),here=records.some(x=>request.has(x.seq))
    const label=`${m.asset}　截至本笔 ${records.length} 次派工${here?'，本笔有派工':''}`
    return btn('simPin',m.asset,portrait(m)+`<span>${m.asset}${here?' ◆':''}</span>`,'eq-pin'+(here?' in-request':''),`aria-label="${label}" title="${label}" aria-pressed="${m.asset===s.machine}" style="--x:${(m.x-west)/(east-west||1)};--z:${100*m.z/equipment.depth}%"`)
  }).join('')
  const map=`<div class="eq-map" data-scroll="simFloor"><div class="eq-floor">${pins}</div></div>`
  const heading=head('虚拟运行　'+a.job.id,`<span class="badge wait">${a.test}　原档案回放</span>`)+note('按完整请求浏览原试制记录。未应用假设，不是分支执行或设备实时状态。','warn')
  const controls=`<div class="replay-controls">${btn('prev','','上一笔','sub',s.frame?'':'disabled')}<input aria-label="记录位置" type="range" data-field="frame" min="0" max="${list.length-1}" value="${s.frame}" aria-valuetext="第 ${s.frame+1} 笔，${stamp(end.time_ms)}">${btn('next','','下一笔','sub',s.frame===list.length-1?'disabled':'')}</div>`
  const bar=`<div class="frame-label"><b>${stamp(end.time_ms)}</b><span>第 ${s.frame+1} / ${list.length} 笔</span><span>记录 #${batch[0].seq} – #${end.seq}</span><span>累计派工 ${dispatches.length} 次</span></div>`
  const jump=`<form id="jumpRecord" class="actions"><input aria-label="原始记录序号" name="seq" placeholder="记录号，如 #24" required>${btn('jumpRecord','','定位','sub')}${btn('replayLog','','本笔记录','link')}<small role="alert"></small></form>`
  const data=observed(view)
  const entries=batch.map(x=>{
    const kind=x.event[0],text=`<b>#${x.seq}　${kinds[kind]||kind}</b><small>${esc(describe(x.event))}</small>`
    const link=['ordered','job','demand','fulfilled','supplied'].includes(kind)?'':btn('replayFollow',x.seq,'工艺','link',`aria-label="查看记录 #${x.seq} 关联工艺"`)
    return `<div class="replay-record">${btn('simEvent',x.seq,text,'listbtn',`aria-pressed="${x.seq===s.anchor}"`)}${link}</div>`
  }).join('')
  const right=head('本笔记录',`<small>${batch.length} 条</small>`,2)+props([['原请求',esc(end.request_id)],['本笔结束',stamp(end.time_ms)]])+`<div class="request-log" data-scroll="request">${entries}</div>`+block('回放范围',`<p>${esc(c.name)}　/　${a.job.id}</p><small>本笔内的记录一并显示。点击记录查原文，选工艺查关联批次。</small>`)
  return split(symbols+heading+`<div class="replay-tools">${controls}${jump}</div>`+bar+canvas(s,data,map,describe,kinds),right,'lab replay')
}
export const runPage=(c,s,side)=>c.plan?schedule(c,s,side):replay(c,s)
export function runAction(c,s,go,id){
  if(go==='simAsset'){s.asset=id;return}
  if(go==='simDay'){s.day=id;return}
  if(['simWindow','windowBar','hitWindow'].includes(go)){
    s.window=+id
    if(go==='hitWindow'){s.asset='';s.day=c.plan.windows[s.window].date}
    return
  }
  if(c.plan)return
  if(go==='replayFollow'){
    locate(c,s,+id);s.mode=1;return
  }
  if(['prev','next','frame','jumpRecord'].includes(go)){
    const list=endings[c.archive]
    if(go==='jumpRecord'){
      const form=document.querySelector('#jumpRecord'),value=form.elements.seq.value.trim().replace(/^#/,'')
      if(!/^\d+$/.test(value)||+value<1||+value>list.at(-1).seq){form.querySelector('[role=alert]').textContent='请输入本档案中的记录号。';form.elements.seq.focus();return 'modal'}
      locate(c,s,+value)
    }else{
      s.frame=Math.min(list.length-1,Math.max(0,go==='frame'?+id:s.frame+(go==='next'?1:-1)));s.anchor=null
    }
    return
  }
  if(go==='simProof'||go==='simEvent'){
    const {history,batch}=slice(c,s)
    const rows=go==='simProof'?eventsFor({events:history},+id):batch.filter(x=>x.seq===+id)
    if(rows.length)show((go==='simProof'?'截至本笔 · 派工 #':'本笔记录 #')+id,rows.map(rawEvent).join(''))
    return 'modal'
  }
  return replayAction(s,observed(slice(c,s)),go,id)
}
