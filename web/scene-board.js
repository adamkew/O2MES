import {esc} from './ui.js'
import {viewport} from './viewport.js'
import {floorPlan} from './space.js'
import {factoryGeometry} from './geometry.js'
import {activityWindows,watchAt,liveTime} from './twins.js'
import {runLabel} from './execution.js'

const waits={transit:'在途',buffer:'缓冲已满',carrier:'等待搬运',material:'等料',first:'首件',busy:'资源忙',choice:'待决',calibration:'校准',offline:'离线',
  qualification:'资质',expired:'过期',load:'组批',shift:'班次',quarantine:'隔离',hold:'挂起',joining:'汇合',held:'待处置'}
const labels={running:'加工',queued:'等待',inspect:'待检',down:'停用',held:'隔离'}
const reason=l=>typeof l.move?.paused_ms==='number'?'搬运暂停':l.released?l.released+' 已释放 · 工序未结':runLabel[l.state]||waits[l.reason]||waits[l.state]||l.reason||l.state
export function projectScene(plan,scene){
  // A queue belongs to a capability pool. Its glyph is drawn once at
  // the pool's first marker, and never treated as a machine assignment.
  const marked=new Set()
  const items=plan.items.map(o=>{
    if(o.bin){
      const stock=scene.bins.filter(b=>b.bin===o.bin)
      return {...o,stock:stock.length,contents:stock,state:stock.some(b=>b.held)?'held':'',
        badge:stock.length===1?stock[0].qty:stock.length?stock.length+' 种':'空'}
    }
    const lots=scene.lots.filter(l=>l.machine===o.id||l.state==='transit'&&l.move.vehicle===o.id)
    const waiting=scene.lots.filter(l=>!l.token&&l.state!=='transit'&&
      (l.move?l.move.to===o.id:!marked.has(o.label)&&l.pool===o.label))
    const buffers=(plan.layout.lanes??[]).filter(c=>c.enabled==='on'&&c.destination===o.id).map(c=>{
      const reserved=scene.lots.filter(l=>l.move?.lane===c.id)
      return c.id+' · 缓冲预占 '+reserved.length+' / '+c.slots+' 批位'
    })
    marked.add(o.label)
    const l=lots[0],down=scene.offline.includes(o.id)
    const state=down?'down':['running','transit'].includes(l?.state)?'running':l?.state==='inspecting'?'inspect':
      waiting.some(x=>x.reason==='quarantine')?'held':l||waiting.length?'queued':''
    const badge=[down?'停用':l?reason(l):'',waiting.length?'候 '+waiting.length:''].filter(Boolean).join(' · ')
    const drive=scene.drives?.find(x=>x.machine===o.asset&&x.token===l?.token)
    return {...o,token:l?.token,drive,lots,state,badge,buffers,waiting:waiting.length,queue:waiting,description:l?l.step+' · '+l.id:o.label}
  })
  const moves=scene.lots.filter(l=>l.state==='transit')
  return {...plan,items,moves,seq:scene.seq}
}
export function sceneBoard(el,model,preferences,live,run){
  let plan=floorPlan(model)
  const windows=live?null:activityWindows(run.frames)
  const root=el.querySelector('.floor')
  root.innerHTML=`<div class="space-key">${Object.entries(labels).map(([id,title])=>
    `<span class="${id}"><i></i>${title}</span>`).join('')}<small>${plan.provisional?'示意布局 · ':''}候为能力组等待批数</small>
    <span id="space-traffic"></span><button id="space-lots" class="btn">在制明细</button>
    <button id="space-switch" class="btn"></button></div>
    <div class="space-stage"></div><div class="space-details" hidden></div>`
  const stage=root.querySelector('.space-stage'),list=el.querySelector('.machine-grid')
  const toggle=root.querySelector('#space-switch'),details=root.querySelector('.space-details')
  let frame,gpu,scene,selected=preferences.selected,time=0,timer
  // Live runs have no scrubber. Extrapolate the last observed Execute
  // interval only. Never issue a tick, a receipt or a transport command.
  function paint(){
    clearTimeout(timer)
    if(!gpu||!frame||!stage.isConnected)return
    const ms=live?liveTime(frame.observation,performance.now()):time
    if(ms!==null)frame.ms=ms
    frame.stale=ms===null&&frame.moving
    frame.time=live?null:time
    gpu.update(frame)
    if(live&&frame.moving&&!frame.stale)timer=setTimeout(paint,50)
  }
  function close(){selected=preferences.selected=null;details.hidden=true}
  function row(l){
    return `<div data-lot="${esc(l.id)}"><b>${esc(l.id)}　${esc(l.sku)} × ${l.qty}</b>　${esc(l.step)}
      <small>${esc(l.move?l.move.from+' → '+l.move.to+(l.move.vehicle?' · '+l.move.vehicle:''):l.machine||l.pool||'—')} · ${esc(reason(l))} ${esc(l.detail)} · ${esc(l.order)}</small>${live&&l.state==='transit'&&typeof l.move.paused_ms!=='number'?`<button class="btn" data-act="arrival" data-arg="${l.move.token}">确认到站</button>`:''}</div>`
  }
  function show(){
    const o=frame.items[selected]
    const all=selected==='lots'
    details.hidden=!all&&!o
    if(details.hidden)return
    details.innerHTML=`<b>${all?'在制 · '+scene.lots.length+' 批':esc(o.id)}</b><button id="space-close">关闭 ×</button>`+
      (all?(scene.lots.map(row).join('')||'<p>没有在制批次</p>'):o.bin?o.contents.map(b=>
        `<p>${esc(b.sku)}　${b.qty} ${esc(model.parts.find(p=>p.id===b.sku)?.unit)}${b.held?' · 隔离 '+b.held:''}</p>`).join('')||'<p>库位空闲</p>':
        `<p>${esc(o.label)} · ${esc(o.place)} · ${esc(o.badge||'空闲')}</p>
        ${o.buffers.map(b=>'<p>'+esc(b)+'</p>').join('')}
        ${o.lots.map(row).join('')}${o.queue.length?'<p>等待派工 · 含到站批次</p>'+o.queue.map(row).join(''):''}
        ${o.rig?`<button class="btn primary" id="inspect-tool">机械细节</button>`:''}
        <button class="btn" data-act="scene-asset" data-arg="${esc(o.id)}">资源详情</button>
        ${o.token?`<button class="btn" data-act="dispatch-info" data-arg="${o.token}">派工 #${o.token}</button>`:''}`)
    details.querySelector('#space-close').onclick=close
    const focus=details.querySelector('#inspect-tool')
    if(focus)focus.onclick=()=>gpu.focus(o)
  }
  function view(){
    const cards=preferences.cards
    stage.hidden=cards
    list.hidden=!cards
    toggle.textContent=cards?'三维现场':'设备卡片'
    if(cards){gpu?.dispose();gpu=null}
    else{
      gpu=viewport(stage,plan,factoryGeometry,o=>{selected=preferences.selected=o.index;show()},preferences.pose,close)
      preferences.pose=gpu.pose
      paint()
    }
  }
  root.querySelector('#space-lots').onclick=()=>{selected=preferences.selected='lots';show()}
  toggle.onclick=()=>{close();preferences.cards=!preferences.cards;view()}
  view()
  return {dispose(){clearTimeout(timer);gpu?.dispose()},observe(id){
    const target=plan.items.find(o=>o.rig&&o.asset===id)
    if(!target||!gpu||live)return
    gpu.focus(target,true)
    if(target.clip)return watchAt(windows.get(id),0,run.status.time_ms)
  },cursor(ms){
    time=ms
    if(frame?.moves.length||frame?.moving)paint()
  },update(input,source,at=0,observation){
    if(source!==model){
      gpu?.dispose();gpu=null;model=source;plan=floorPlan(model);selected=preferences.selected=null;frame=null;view()
    }
    scene=input??{lots:[],bins:[],offline:[],seq:0}
    frame=projectScene(plan,scene)
    frame.at=at
    frame.observation=observation
    if(windows)for(const o of frame.items)if(o.rig)o.watch=watchAt(windows.get(o.asset),at,run.status.time_ms)
    frame.moving=frame.items.some(o=>o.drive?.active&&o.clip)
    const l=scene.lots.filter(l=>l.reason==='buffer'||l.reason==='carrier').length
    root.querySelector('#space-traffic').textContent=frame.moves.length||l?'在途 '+frame.moves.length+' · 等车位 '+l:''
    paint()
    show()
  }}
}
