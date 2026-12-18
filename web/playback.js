// Read only the captured run. The timeline describes equipment occupancy,
// not physical percent-complete, and never advances an execution token.
import {$, esc, clock, svg} from './ui.js'
import {timeline} from './charts.js'
import './playback.css'

const landmarks=[
  ['departed','首次搬运'],['arrived','首次到站'],
  ['job-short-closed','已短结'],['shortage','出现缺料'],['fault','发生故障'],['uncertain','待核实'],['rejected','首件拒收'],
  ['reworked','发生返工'],['scrapped','发生报废'],['quarantined','隔离'],
  ['approved','首件放行'],['loaded','合炉'],['resumed','恢复作业'],['reading','首次实测'],
  ['quality-decision','首次处置'],['dispatched','首次派工']
]

function markers(r) {
  if(!r.time_ms)return '<div id="sim-marks" class="instant">事件都发生在起点 · 无时间跨度，请查看整次结果和事件日志</div>'
  const points=new Map([[0,'起点'],[r.time_ms,'结束']])
  const first=r.events.find(x=>x.event[0]==='serialized')
  if(first&&first.time_ms>0&&first.time_ms<r.time_ms)points.set(first.time_ms,'首件入库')
  for(const [key,title] of landmarks){
    const item=r.events.find(e=>e.event[0]===key)
    if(item&&!points.has(item.time_ms))points.set(item.time_ms,title)
    if(points.size>=5)break
  }
  const marks=[...points].sort(([a],[b])=>a-b)
  return '<div id="sim-marks" aria-label="跳至关键时刻">'+marks.map(([ms,title])=>
    `<button type="button" data-act="seek" data-arg="${ms}" title="跳至 ${title} ${clock(ms)}">
      <i></i><span>${title}<small>${clock(ms)}</small></span></button>`).join('')+'</div>'
}

export function playbackBoard(r){
  return `<div id="sim-track">${markers(r)}<div class="sim-position"></div></div>`
}

export function conclusion(r,mode,lotStatus) {
  const part=sku=>r.model.parts.find(p=>p.id===sku)
  const held=r.execution?.units.filter(u=>u.held).length??r.trace.filter(t=>t.held).length
  const title=!r.orders.length?'暂无订单':held?'存在隔离':r.fulfilled?'已履约':'未履约'
  const warning=!r.fulfilled||held
  const details=r.orders.filter(o=>o.short).map(o=>o.id+' 已短结 · 缺 '+(o.qty-o.good))
  for(const lot of r.wip){
    const shortage=lot.missing.map(m=>`${part(m.sku)?.label||m.sku} 缺 ${m.qty} ${part(m.sku)?.unit||''}`).join('、')
    const why=shortage||lotStatus(r,lot)
    if(why)details.push(lot.step+' · '+why)
  }
  if(held)details.unshift('隔离 '+held+(r.execution?' 个单件':' 个批次'))
  for(const o of r.orders)if(o.late_ms)details.unshift(o.id+' 延误 '+clock(o.late_ms))
  const queue=r.performance.queues.find(q=>q.wait_ms>0)
  if(queue)details.push('累计等待最长 · '+queue.pool+' '+clock(queue.wait_ms))
  const label=mode==='history'?'记录终态':'仿真终态'
  const last=r.time_ms?clock(r.time_ms):'起点'
  return `<section id="sim-result" class="${warning?'attention':''}">
    <div><b>${label} · ${title}</b><button data-act="seek" data-arg="${r.time_ms}" title="跳至最后时刻">${last}${svg('ChevronLast')}</button></div>
    ${r.orders.slice(0,3).map(o=>`<p><span>${esc(o.id)}</span><b>${o.good} / ${o.qty} ${esc(part(o.sku)?.unit)}</b></p>`).join('')}
    ${[...new Set(details)].slice(0,2).map(s=>`<small>${esc(s)}</small>`).join('')}
    <div class="sim-tools">${mode==='sim'?'<button data-act="compare-scenes">对比场景</button><button data-act="compare-plans">方案对比</button>':''}
    <button data-act="sim-outcome">整次结果${svg('ChevronRight')}</button></div></section>`
}

export function clockFor(run){
  const bars=new Map(timeline(run).bars.map(b=>[b.token,b]))
  const track=$('sim-track')
  const marks=[...track.querySelectorAll('[data-act=seek]')]
  const duration=run.status.time_ms
  const machines=[...document.querySelectorAll('.unit[data-machine]')]
  return ms=>{
    if(!track.isConnected)return
    const index=marks.findLastIndex(x=>+x.dataset.arg<=ms)
    marks.forEach((el,i)=>{
      el.classList.toggle('passed',i<index)
      el.classList.toggle('here',i===index)
    })
    track.style.setProperty('--cursor',duration?Math.min(100,ms*100/duration)+'%':'0%')
    for(const el of machines){
      const b=bars.get(+el.dataset.token)
      if(!b||b.state==='running'||b.end<=b.start)el.style.removeProperty('--occupied')
      else el.style.setProperty('--occupied',Math.min(100,Math.max(0,(ms-b.start)*100/(b.end-b.start)))+'%')
    }
  }
}
