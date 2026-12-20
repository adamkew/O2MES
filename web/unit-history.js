import {esc,svg} from './ui.js'
import {stageNumber} from './unit-model.js'

export const unitOutcome={passed:'已通过',active:'单元内在制',scrapped:'已报废',settled:'已核销'}
export function unitSource(run,mode){
  if(mode==='live')return `现场快照 R${run.revision}，截至事件 #${run.status.seq}`
  if(mode==='history'&&run.revision)return `生产回放 R${run.revision}，整次汇总，时间相对首条事件`
  if(mode==='candidate')return '本次编译预演，未保存'
  if(run.id)return `仿真存档 ${run.id}，整次汇总`
  return '项目草稿预演，非现场'
}
const detail=(term,value)=>`<dt>${term}</dt><dd>${esc(value)}</dd>`
const empty=text=>`<div class="nu-empty"><h3>暂无单元执行记录</h3><p>${text}</p></div>`
// Use only this snapshot's native visit and its actual tokens. Archived
// production events already use the player's relative time base.
export function unitHistory(run,mode,filter,at=''){
  if(!run)return empty('本地设计已变化，请应用并重新编译预演。不会显示旧结果。')
  const s=run.status,all=s.unit_executions||[],source=unitSource(run,mode)
  const queued=(s.wip||[]).filter(w=>w.reason==='unit-capacity')
  const options=key=>[...new Set([...all.map(u=>u[key]),...queued.map(w=>key==='job'?w.order:w.detail)])].map(id=>`<option value="${esc(id)}" ${filter[key]===id?'selected':''}>${esc(id)}</option>`).join('')
  const visible=all.filter(u=>(!filter.job||u.job===filter.job)&&(!filter.instance||u.instance===filter.instance))
  const u=visible.find(x=>x.id===filter.visit)||visible[0]
  const sidebar=`<aside class="nu-left"><h3>执行筛选</h3><label>工单<select data-filter="job"><option value="">全部工单</option>${options('job')}</select></label>
    <label>实例<select data-filter="instance"><option value="">全部实例</option>${options('instance')}</select></label><p>${visible.length} 次执行</p>
    ${visible.map(x=>`<button type="button" data-visit="${x.id}" aria-pressed="${x===u}"><span>#${x.id}　${esc(x.instance)}</span><small>${esc(x.job)} / ${esc(x.lot)}　${unitOutcome[x.outcome]}</small></button>`).join('')}</aside>`
  const waiting=queued.filter(w=>(!filter.job||w.order===filter.job)&&(!filter.instance||w.detail===filter.instance))
  const head=`<div class="nu-source">${svg('History')}<strong>${esc(source)}</strong>　${esc(run.model.name)}　<span>${at!==''?'截至 '+at+' ms / ':''}#${s.seq}</span></div>`
  const queue=waiting.length?`<p class="nu-warn">等待批位：${waiting.map(x=>esc(`${x.detail} / ${x.order} / ${x.id}`)).join('，')}</p>`:''
  if(!u)return `${head}<div class="nu-body">${sidebar}<section>${queue}${empty(waiting.length?'当前仍在等待准入，未分配执行号。':all.length?'没有同时符合条件的执行，请调整筛选。':'本次记录没有单元准入事件。已配置的实例不等于已执行。')}</section></div>`
  const events=new Map(run.events.map(r=>[r.seq,r]))
  const when=seq=>{
    const ms=events.get(seq)?.time_ms
    return ms==null?'时间未记录':mode==='live'?new Date(ms).toLocaleString():ms+' ms'
  }
  const tokens=new Map(u.assignments.map(a=>[a.token,[]]))
  const job=s.operations?.jobs?.find(j=>j.id===u.job&&j.recipe===u.recipe&&Number(j.release||0)===u.release)
  const materials=new Map((job?.material_actuals||[]).filter(x=>x.wip===u.lot&&x.recipe===u.recipe&&x.action==='consumed').map(x=>[x.seq,x]))
  const receipts=(job?.fulfillment?.receipts||[]).filter(x=>x.job===u.job&&x.source===u.lot)
  const approvals=[]
  for(const {seq,event:e} of run.events){
    if(seq<u.id||seq>(u.exit_seq??s.seq))continue
    if((e[0]==='interrupted'||e[0]==='suspended')&&tokens.has(e[1])){
      tokens.get(e[1]).push(`#${seq} ${e[0]==='interrupted'?'中断：'+e[2]:'暂停：'+e[3]}`)
    }
    if(e[1]!==u.lot)continue
    if(e[0]==='rework-authorized')approvals.push(`#${seq} ${when(seq)}　${e[4]} / ${e[5]}　${e[6]}`)
    const row=tokens.get(e[0]==='consumed'?e[8]:e[2])
    if(!row)continue
    if(e[0]==='reading')row.push(`#${seq} ${e[3]} ${e[5]} ${e[6]}，${e[9]?'超限':'合格'} / ${e[10]}`)
    if(e[0]==='quality-decision')row.push(`#${seq} 处置：${({rework:'返工',accept:'接收',scrap:'报废'})[e[4]]||e[4]} / ${e[3]}`)
    if(e[0]==='consumed'&&e[6]===u.recipe){
      const record=materials.get(seq)
      const refs=record?.token===e[8]?[record.delivery?.reference,record.reference].filter(Boolean):[]
      row.push(`#${seq} 实耗 ${e[3]} × ${e[4]}，来源批 ${e[2]}${refs.length?' / '+refs.join(' → '):''}`)
    }
  }
  const visit=s.wip?.find(x=>x.unit_visit?.id===u.id&&x.id===u.lot&&x.order===u.job)
  const rail=u.assignments.map((a,i)=>`<div class="nu-stage" data-proof="${a.token}"><span class="nu-num">${stageNumber(i)}</span>
    <div><h4>${esc(a.step)} <small>槽位 ${esc(a.stage)}</small></h4><p>${esc(a.asset)}　派工 #${a.token}　关联 #${a.seq}</p>
      ${tokens.get(a.token).map(x=>`<p class="nu-proof">${esc(x)}</p>`).join('')}</div><b>${esc(when(a.seq))}</b></div>`).join('')
  return `${head}<div class="nu-body">${sidebar}<section class="nu-map">${queue}
    <div class="nu-row"><h3>${esc(u.instance)} / 执行 #${u.id}</h3><b class="${u.outcome==='passed'?'nu-ok':'nu-warn'}">${unitOutcome[u.outcome]}</b></div>
    <p>${esc(u.job)} / ${esc(u.lot)}　${u.assignments.length} 次关联派工</p><div class="nu-terminal">准入 #${u.id}　${esc(when(u.id))}</div>${rail}
    <div class="nu-terminal">${u.exit_seq?`出站 #${u.exit_seq}　${esc(when(u.exit_seq))}`:`未出站　${esc(visit?.step)} ${visit?.reason==='rework-review'?'待返工用料复核':''}`}</div></section>
    <aside class="nu-right"><h3>准入依据</h3><dl>${detail('定义',`${u.definition} v${u.revision}`)}${detail('工厂模型','v'+u.model_version)}${detail('生产发布',u.release?'R'+u.release:'未绑定发布窗口')}${detail('工艺版本',u.recipe)}${detail('调用',u.call)}${detail('工单',u.job)}${detail('批次',u.lot)}${detail('在制输出',u.output?`${u.output} × ${u.qty}`:'未记录')}</dl>
    ${approvals.length?`<h4>段内返工复核</h4>${approvals.map(x=>`<p>${esc(x)}</p>`).join('')}`:''}
    ${visit?`<p class="nu-warn">本批仍占用批位。该实例在制 ${all.filter(x=>x.outcome==='active'&&x.instance===u.instance).length} 批。</p>`:''}
    <h4>批次实收</h4>${receipts.map(x=>`<p>${esc(x.reference)}　${esc(x.bin)} × ${x.qty}</p>`).join('')||'<p>暂无关联实收凭据。</p>'}
    ${(job?.fulfillment?.reconciliations||[]).map(x=>`<p>整单关闭：${esc(x.reference)}</p>`).join('')}
    <p>同一次执行可包含返工和重派。出站是工序交接，不等于仓库实收或工单关闭。</p></aside></div>`
}
