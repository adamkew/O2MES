import {esc} from './ui.js'

// Derive every group from the release and the latest receipt per device.
// Historical "complete" receipts are not evidence of current occupancy.
export function deviceBoard({status:s,model}){
  if(!s.device_bindings?.length||!s.ir?.some(o=>o.device))return ''
  const latest=new Map(s.device_cycles.map(c=>[c.machine,c]))
  const finished=s.device_cycles.filter(c=>c.phase==='complete')
  const jobs=s.operations.jobs
  const groups=new Map()
  for(const {machine} of s.device_bindings){
    const name=model.assets.find(x=>x.id===machine)?.pool||'设备'
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(machine)
  }
  const state={claim:'待确认',queued:'已排队',permitted:'已许可，待设备开工',paused:'已暂停',start:'执行中',sample:'执行中',fault:'故障保留',ready:'待复核',complete:'已释放',cancelled:'已撤销'}
  const panel=machine=>{
    const c=latest.get(machine)
    const current=s.runs.find(r=>r.token===c?.token)
    const held=current?.state==='unknown'
    const resumed=c?.phase==='ready'&&current?.state==='running'
    const phase=['paused','permitted'].includes(current?.phase)?current.phase:
      resumed?'sample':held&&c?.phase!=='ready'?'fault':c?.phase||'none'
    const label=held&&c.phase!=='fault'?(phase==='ready'?'待确认续作':'失联待复核'):state[phase]
    const active=current?.equipment_state==='Execute'&&(phase==='start'||phase==='sample')
    return `<div class="asset-state" data-phase="${phase}" data-busy="${active}">
      <div><b>${esc(machine)}</b><span>${label||'待派工'}</span></div>
      <small>${c?esc(c.job)+' · '+esc(c.piece==='-'?c.lot:c.piece)+' · #'+c.token:'暂无回执'}</small>
      <p>${esc(resumed?'已核实，原位续作':c?.detail||'—')}</p></div>`
  }
  return `<section class="device-board">
    <header><b>执行资源 · ${s.device_bindings.length} 台</b>
    <span>完成工单 ${jobs.filter(j=>j.phase==='completed').length} / ${jobs.length}</span>
    <span>完工 ${jobs.reduce((n,j)=>n+j.good,0)} / ${jobs.reduce((n,j)=>n+j.qty,0)} 件</span>
    <span>在途 ${s.activity.in_transit} 件</span><span>送达 ${s.activity.deliveries||0} 次</span>
    <span>已上架 ${finished.filter(c=>c.action==='putaway').length} 件</span></header>
    ${Array.from(groups,([pool,ids])=>`<div class="pool"><strong>${esc(pool)}</strong>
      <div>${ids.map(panel).join('')}</div></div>`).join('')}
    <small>按资源池显示最近回执。设备释放后，工单仍须完成现场报工。</small>
    </section>`
}
