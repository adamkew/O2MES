import {esc,seconds,table} from './ui.js'
import {jobPhase} from './operations.js'
import {runLabel} from './execution.js'
import {caseHistory} from './case-board.js'

// Read only the job-scoped actuals produced by operations-result. In particular,
// two jobs in one batch may share a token, but never a measurement or serial.
const outcomes={permitted:'已许可，待设备开工',active:'加工中',reported:'已报工',uncertain:'待核实',suspended:'已暂停',interrupted:'已中断',rejected:'已拒绝'}
const unit=x=>x==='um'?'μm':x
const at=(ms,live)=>!Number.isFinite(ms)?'—':live&&ms>1e11?
  new Date(ms).toLocaleTimeString('zh-CN',{hour12:false}):seconds(ms)+' 秒'

export function jobHistory(run,live){
  const {status:s,events}=run
  const jobs=s.operations?.jobs
  if(!jobs?.length)return ''
  const selected=new URLSearchParams(location.search).get('job')
  const recent=jobs.reduce((a,b)=>(b.end_ms||0)>(a.end_ms||0)?b:a)
  const job=jobs.find(j=>j.id===selected)||jobs.find(j=>j.phase==='running')||recent
  const work=job.resource_actuals||[]
  const active=new Map(s.runs.map(r=>[r.token,r.state]))
  const tokens=new Set(work.map(a=>a.token))
  const trace=s.trace.filter(t=>t.order===job.id)
  const serials=trace.flatMap(t=>t.serials)
  const result=work.map(a=>{
    const state=a.outcome==='permitted'?a.outcome:active.get(a.token)||a.outcome
    const direct=!a.inspection_only&&s.ir?.find(o=>o.recipe===a.recipe&&o.op===a.step)?.control?.strategy.mode==='direct'
    const worker=a.crew?.find(c=>c.kind==='skill')?.resource
    return ['#'+a.token,a.step,a.machine||'—',worker||a.employee||'—',at(a.dispatch_ms,live),
      direct&&!Number.isFinite(a.accepted_ms)?'自动开工':at(a.accepted_ms,live),at(a.start_ms,live),at(a.end_ms,live),runLabel[state]||outcomes[state]||state]
  })
  const cycles=(s.device_cycles||[]).filter(c=>c.job===job.id&&tokens.has(c.token))
  const inProcess=s.device_bindings?.length?s.wip.filter(w=>w.order===job.id&&w.device_tokens)
    .map(w=>({...w,lot:w.id,serials:[],stage:w.step})):[]
  const items=[...inProcess,...trace.filter(t=>t.device_piece)].map(t=>{
    const checks=job.measurements.filter(m=>m.lot===t.lot)
    const path=cycles.filter(c=>t.device_tokens.includes(c.token))
    return [(t.parent_lots||[]).join(' → ')||'—',t.lot,t.device_piece||'待取件',t.stage||'已入库',t.serials.join('、')||'—',
      path.map(x=>x.machine+(active.get(x.token)==='unknown'?'（待核实）':'')).join(' → ')||'待派工',
      checks.map(m=>(m.unit==='nm'?(m.value/1e6).toFixed(4)+' mm':m.value+' '+m.unit)+(m.pass?' 合格':' 超差')).join(' → ')]
  })
  const states={Waiting:'等待开工',Executing:'加工中',Idle:'空闲',Stopped:'停机',Setup:'准备',Moving:'行驶',Loading:'装载',Unloading:'卸载'}
  const samples=events.filter(({event:e})=>['device-frame-v1','device-frame-v2'].includes(e[0])&&e[3]===job.id&&tokens.has(e[1])&&['start','sample','fault','ready'].includes(e[5]))
  const deviceTable=cycles.length?`<div class="device-history">
    <b>设备回执</b><small>同一工件按派工号流转　·　设备用时来自仿真时钟</small>
    ${table(['派工号','设备','工件号','设备状态','设备用时','加工与检测数据'],cycles.map(c=>
      ['#'+c.token,c.machine,c.piece,c.phase==='fault'?'异常':(states[c.state]||c.state)+(c.phase==='complete'?' · 已释放':''),
       seconds(c.elapsed_ms)+' s',c.detail]))}
    ${samples.length?`<details><summary>查看 ${samples.length} 条加工采样</summary>
    ${table(['事件','设备','设备用时','状态','采样'],samples.map(({seq,event:e})=>['#'+seq,e[2],seconds(e[7])+' s',e[8],e[9]]))}</details>`:''}</div>`:''
  const notes=[]
  for(const {event:e} of events){
    if(!tokens.has(e[5]))continue
    const [kind,,from,to,,,,ms]=e
    if(kind==='machine-match')notes.push(from+' → '+to+' 同机确认 '+e[6])
    if(kind==='wait-met'||kind==='wait-exceeded')notes.push(from+' → '+to+' 实际等待 '+seconds(ms)+' 秒，'+(kind==='wait-met'?'按期开工':'超过期限'))
  }
  const kinds={prepared:'备料',delivered:'送达','exchanged-in':'换入','exchanged-out':'换出',returned:'退料'}
  const logistics=(job.kit_movements||[]).map(x=>`${at(x.time_ms,live)} · ${x.wip} / ${x.step} / ${x.point} · ${kinds[x.action]} ${x.source} × ${x.qty} ${x.unit} · ${x.employee} / ${x.reference}${x.previous==='-'?'':' ← '+x.previous}${x.reason==='-'?'':' · '+x.reason}`)
  const first=work.filter(a=>a.first_standard).map(a=>`#${a.token} · ${a.step} · ${a.outcome==='rejected'?'拒收':a.outcome==='reported'?'已放行':'未放行'}`+
    (a.correction?` · ${at(a.correction.time_ms,live)} ${a.correction.actor} 整改：${a.correction.reason} / ${a.correction.reference}`:''))
  const materials=(job.material_actuals||[]).map(x=>({consumed:'消耗',received:'入库','unit-scrapped':'成品报废'}[x.action]||x.action)+' '+x.part+' × '+x.qty+' '+x.unit+' · '+x.lot+(x.bin?' / '+x.bin:'')+
    (x.step?' · '+(x.uid||x.wip)+' · '+x.step+' #'+x.token+' · '+({begin:'开工',manual:'手工',scan:'扫码',finish:'完工',dispatch:'派工'}[x.timing]||'')+' · '+at(x.time_ms,live):'')+
    (x.case_id?' · '+x.case_id+' / '+x.serial+' · '+x.actor+' / '+x.reference:'')+
    (x.delivery?' · 送达 '+x.delivery.point+' / '+x.delivery.reference:'')+
    (x.confirmation?' · 核对 '+x.confirmation.actor+' / '+x.reference+' · '+at(x.confirmation.time_ms,live):''))
  const proofs=(job.proofs||[]).map(p=>p.uid+' · '+p.step+' #'+p.token+' · '+(p.component?p.station+' / '+p.component:
    p.settings?(p.source==='device'?'设备回读 ':'人工核验 ')+p.machine+' '+p.code+' v'+p.revision+' · '+p.settings.map(s=>s.id+' '+s.value+' '+s.unit).join('，'):'登记身份')+' · '+p.reference)
  const units=(s.execution?.units||[]).filter(u=>u.order===job.id)
  const components=units.flatMap(u=>u.parts.map(p=>u.id+' · '+(p.station||p.slot)+' · '+p.sku+' / '+p.lot+
    (p.uid?' / '+p.uid:'')+' · '+(p.vacant?'已拆除':p.reference||'批次分配')))
  const replaced=units.flatMap(u=>u.history.map(h=>u.id+' v'+h.revision+' · '+(h.old_uid||h.old_lot)+' → '+(h.new_uid||h.new_lot)+
    ' · '+h.actor+' · '+h.reference))
  const reviews=units.flatMap(u=>u.rechecks.map(x=>u.id+' v'+x.revision+' · '+x.characteristic+' '+x.value+' '+x.unit+
    ' · '+(x.pass?'合格':'超差')+' · '+x.actor+' · '+x.reference))
  const standards=work.filter(w=>w.station_standard).map(w=>'#'+w.token+' · '+w.step+' · '+w.station_standard.id+' · '+w.station_standard.digest)
  const counts=work.flatMap(w=>(w.wip_checks||[]).map(c=>`#${w.token} · ${w.step} · `+
    ({input:'进站核对',output:'交出',pending:'完工待转序',received:'已接收'})[c.phase]+` · ${c.code||c.lot}`+
    (c.qty?' × '+c.qty:'')+(c.actor?' · '+c.actor+' / '+c.reference:'')+' · '+at(c.time_ms,live)))
  const actions=work.flatMap(w=>(w.actions||[]).map(a=>'#'+w.token+' · '+a.application+' / '+a.operation+' v'+a.revision+
    ' · '+a.actor+' · '+a.from+' → '+a.to+' · '+a.event+
    [...a.requirements,...a.guards].map(rule=>' · '+rule+' ✓').join('')))
  const quality=(job.decisions||[]).filter(d=>d.rule).map(d=>'#'+d.token+' · '+d.rule+' v'+d.rule_revision+
    (d.expanded_by?' · 升级全检，触发凭据 '+d.expanded_by:' · 保持抽检')+' · '+d.reference)
  const documents=(job.documents||[]).flatMap(d=>d.history.map(h=>`${d.title} v${d.revision} / ${d.id} · #${h.seq} ${h.from} → ${h.to} · ${h.actor} / ${h.certificate} · ${h.label} · ${h.note} / ${h.reference}`+
    (h.previous==='-'?(d.related||[]).map(r=>` · ${r.source} v${r.revision} / ${r.document} ${r.origin} → ${r.terminal} #${r.seq} ${r.reference}`).join(''):'')+
    [...(h.entries||[]),...(h.results||[])].map(c=>` · ${c.label}：${c.value}`).join('')+
    h.proofs.map(p=>p.receipts?p.receipts.map(r=>` · ${p.kind==='receipt'?'成品入库':p.step} / ${p.source} / ${r.lot} × ${r.qty} ${r.unit} #${r.seq} ${r.reference||r.bin}`).join(''):` · ${p.source} / ${p.action} #${p.seq}`).join('')))
  const workflows=(job.workflows||[]).map(w=>w.workflow+' · '+w.reason+' → '+w.history.map(h=>h.id+' '+h.actor+' '+
    (h.action==='authorize'?(h.result==='hold'?'暂缓':'放行'):h.result)+' / '+h.reference).join(' → ')+
    (w.verification?' · 复检 '+w.verification:''))
  const measurements=(job.measurements||[]).map(x=>(x.characteristic||x.spec||'未标明特性')+' '+
    (x.unit==='nm'?(x.value/1e6).toFixed(4)+' mm（'+x.lower/1e6+' – '+x.upper/1e6+'）':x.value+' '+unit(x.unit)+'（'+x.lower+' – '+x.upper+'）')+' · '+(x.pass?'合格':'超差')+ ((x.employee||x.inspector)?' · '+(x.employee||x.inspector):'')+(x.reference?' · 凭据 '+x.reference:x.characteristic?' · 缺少凭据':' · 整批检验'))
  const show=(label,items)=>items.length?`<p><b>${label}</b>${items.map(esc).join('　/　')}</p>`:''
  const binding=job.version?[(job.release?'R'+job.release:''),'v'+job.version].filter(Boolean).join(' · '):'待投放绑定'
  const options=jobs.map(j=>`<option value="${esc(j.id)}" ${j.id===job.id?'selected':''}>${esc(j.id+' · '+j.recipe)}</option>`)
  const url=new URL(location.href)
  url.searchParams.delete('product')
  url.searchParams.set('view','trace')
  url.searchParams.set('job',job.id)
  if(live)url.searchParams.set('source','live')
  const source=live||['history','sim'].includes(s.mode)||url.searchParams.has('record')||url.searchParams.has('generation')
  return `<section class="job-history" data-job="${esc(job.id)}">
    <div class="eng-heading"><label><span>工单履历　${esc(job.id)}</span>
      ${jobs.length>1?`<select aria-label="切换工单" id="runtime-job">${options.join('')}</select>`:''}</label>
      <strong>${esc(jobPhase(job))}　${job.good} / ${job.qty} ${esc(job.unit)}</strong></div>
    <small>工单绑定 ${esc(binding)}　·　${esc(job.recipe)}　·　${esc(job.part)}　·　投放 ${at(job.release_ms,live)}　·　完成 ${at(job.end_ms,live)}</small>
    ${source&&trace.length?'<a id="trace-job" href="'+esc(url.href)+'">查看该工单的批次与检验追溯 →</a>':''}
    ${items.length?'<h3>逐件追溯</h3>'+table(['来源批','子批','设备工件号','当前环节','成品序列号','实际设备路径','实测与复检'],items):''}
    ${result.length?table(['派工号','工序','设备','岗位资源','派工','接单','开工','结束','状态'],result):'<p>尚无派工记录</p>'}
    ${deviceTable}
    ${show('工序标准',standards)}${show('在制核对与点交',counts)}${show('业务动作',actions)}${show('质量规则',quality)}${show('工序核对',notes)}${show('备料、配送与退换批',logistics)}${show('首件与整改',first)}${show('制造业务单据',documents)}${show('质量审理与独立复核',(job.quality_cases||[]).flatMap(c=>caseHistory(c)))}${show('物料流转',materials)}${show('实物与程序核验',proofs)}${show('当前装配',components)}${show('换件履历',replaced)}${show('单件复检',reviews)}${show('流程记录',workflows)}${show('检验读数',measurements)}${job.measurements?.some(x=>x.characteristic&&!x.reference)?'<strong class="missing-proof" role="alert">检验凭据缺失，需核实原始记录</strong>':''}${show('成品序列号',serials)}
    </section>`
}
