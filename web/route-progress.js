import { $, esc, seconds } from './ui.js'
import './route-progress.css'

const count = (jobs,phase) => jobs.filter(o=>o.phase===phase).length

// Keep the run outcome separate from the moving cursor. An unfinished order
// or a rejected order must never contribute to the completion percentage.
export function routeProgress(run,r) {
  const {orders,time_ms}=run.status
  const done=count(orders,'done'), scrap=count(orders,'scrapped'), open=orders.length-done-scrap
  return `<section id="route-progress" aria-label="工单进度">
    <div class="route-outcome">
      <b>全厂最终结果</b><span>${seconds(time_ms)} s</span>
      <div>完工 <strong>${done} / ${orders.length}</strong> · 报废 ${scrap} · 未结 ${open}</div>
    </div>
    <div class="route-counts">
      <div class="route-labels"><span>当前工单</span><span>加工</span><span>排队</span><span>完工</span></div>
      <div data-scope="route" title="${esc(run.model.routes[r].id)}"></div>
      <div data-scope="all"></div>
    </div>
    <div class="route-extra"></div>
    <button type="button" data-act="seek" hidden>
      <b></b><span></span>
    </button>
  </section>`
}

function progressRow(label,jobs) {
  const done=count(jobs,'done'), total=jobs.length
  return `<div><b>${label}</b><span>${count(jobs,'running')}</span><span>${count(jobs,'waiting')}</span>
    <strong>${done} / ${total}</strong></div>
    <progress aria-label="${label}完工进度" value="${done}" max="${total||1}"></progress>`
}

function describe([kind,id,,detail,resource]) {
  switch(kind) {
    case 'released': return `${id} 投放`
    case 'dispatched': return `${id} 在 ${resource} 开始${detail}`
    case 'completed': return `${id} 完成${detail}`
    case 'failed': return `${id} 加工失败 · ${detail}`
    case 'signaled': return `${id} 在${resource}选择${detail}`
    case 'blocked': return `${id} 暂停派工`
    case 'unblocked': return `${id} 恢复派工`
    case 'retried': return `${id} 重新排队`
    case 'scrapped': return `${id} 报废`
    default: return `${id} · ${kind}`
  }
}

export function updateRouteProgress(view,batch) {
  const panel=$('route-progress')
  if(!panel) return
  const {jobs,run,r}=view, route=run.model.routes[r].id
  panel.querySelector('[data-scope=route]').innerHTML=progressRow('本路线',jobs.filter(o=>o.route===route))
  panel.querySelector('[data-scope=all]').innerHTML=progressRow('全厂',jobs)
  const other=[['future','未投放'],['pending','待决策'],['held','挂起'],['scrapped','报废']]
    .flatMap(([phase,label])=>{const n=count(jobs,phase); return n?[`${label} ${n}`]:[]})
  panel.querySelector('.route-extra').textContent=other.length?'全厂 · '+other.join(' · '):''

  // The controller consumes every frame at the same timestamp together.
  // seq points to the last consumed event (one-based), so the next index
  // always jumps to the next distinct instant, even on a backward seek.
  const next=run.events[batch?.seq??0]
  const first=run.events[0]
  const singleInstant=first && first.time_ms===run.events.at(-1).time_ms
  const target=next??(singleInstant?run.events.at(-1):first)
  const button=panel.querySelector('[data-act=seek]')
  button.hidden=!target
  if(button.hidden) return
  const [kind,id]=target.event
  const order=kind==='blocked'||kind==='unblocked'?null:jobs.find(o=>o.id===id)
  const detail=describe(target.event)
  button.dataset.arg=String(target.time_ms)
  button.disabled=!next&&singleInstant
  const action=next?'下一事件':singleInstant?'最后事件':'回看首个事件'
  button.querySelector('b').textContent=`${action} · ${seconds(target.time_ms)} s${button.disabled?'':' →'}`
  button.querySelector('span').textContent=order&&order.route!==route?`${order.route} · ${detail}`:detail
}
