import {esc} from './ui.js'

export const decisions={release:'放行',rework:'返工',concede:'让步接收',scrap:'报废',approve:'批准',reject:'驳回',pass:'合格',fail:'超差',repair:'返工完成',record:'调查',close:'结案'}
export const blocks={impact:'隔离范围',measurements:'实测与处置',history:'办理记录'}
export const casePage=(p,k)=>({lead:'impact',layout:'stack',...p.graph.find(n=>n.stage===k),...p.panels.find(n=>n.stage===k)})
export const repairCase=(x,u)=>x.cases.find(c=>c.tasks?.some(t=>t.stage==='rework'&&t.serial===u.id))
export const canRepair=(x,u)=>!x.case_standard||!!repairCase(x,u)
const reading=v=>`${v.id} v${v.revision} · ${v.value} ${v.unit} / ${v.gauge} · ${v.lower}–${v.upper} · ${v.pass?'合格':'超差'}`
const entry=e=>[e.serial==='-'?'整案':`${e.serial} v${e.revision}`,e.actor,`${e.stage==='propose'?'提议':''}${decisions[e.decision]}`,e.reference,
  e.reason==='-'?'':e.reason,e.permit==='-'?'':'授权 '+e.permit,...(e.readings||[]).map(reading)].filter(Boolean).join(' · ')
export const caseHistory=c=>[`${c.id} / ${c.standard} · ${c.source} · ${c.reason} · ${c.closed===false?'隔离中':'已结案 '+c.release}`,
  ...c.case_log.map(e=>`${c.id} #${e.seq} · ${e.time_ms} ms · ${e.employee} / ${e.certificate} · ${entry(e)}`)]

// Display blocks are reorderable. Mandatory decision facts and input types
// come from the engine and are never replaced by a site's page definition.
export function caseContext(policy,page,c,t){
  const i=c?.items.find(i=>i.id===t.serial)
  const data={impact:c?[c.id+' / '+c.source+' · '+c.reason,c.cause||'待调查',
    `在制或批次：${c.affected.join('、')||'—'}`,`涉及 ${c.serials.length} 件：${c.serials.join('、')||'—'}`]:['编号、来源、原因及涉及单件'],
    measurements:i?.readings?i.readings.map(reading):c&&t.serial==='-'?c.items.map(i=>`${i.id} · ${decisions[i.result]||'待处置'} · ${i.scrap_case?i.scrap_case+' / '+i.scrap_reference:i.measurement||'—'}`):[],
    history:c?c.case_log.filter(e=>t.serial==='-'||[t.serial,'-'].includes(e.serial)).map(entry):['办理人、版本、结果和凭据']}
  const order=[page.lead,...Object.keys(blocks).filter(k=>k!==page.lead)]
  return `<section class="case-context ${page.layout==='columns'?'case-columns':''}"><p>${esc(page.instruction)}</p>
    <strong>${esc(`${t.actor} · ${t.serial}${t.revision?' v'+t.revision:''}${t.proposal?(t.stage==='rework'?' · 已批准：':' · 待审：')+decisions[t.proposal]:''}`)}</strong>
    <small>${esc(`主特性 ${policy.readings[0].id} 不得让步 · 次要特性 ${policy.readings[1].id} ${policy.allowance?'最大偏差 '+policy.allowance+' '+policy.readings[1].unit:'禁止让步'}`)}</small>
    ${order.map(k=>`<div data-case-block="${k}"><b>${blocks[k]}</b>${data[k].length?data[k].map(v=>`<small>${esc(v)}</small>`).join(''):'<small>暂无记录</small>'}</div>`).join('')}
    ${c?`<small>最新凭据：${esc(c.prior)}</small>`:''}</section>`
}
export function caseAction(x,id,{modal,command,number,input,options,proof,missing}){
  const [i,j]=id.split('/').map(Number),c=x.cases[i],t=c?.tasks?.[j],p=x.case_standard
  if(!t||!p)return missing()
  const panel=casePage(p,t.stage),measure=t.stage==='measure',waiver=t.stage==='review'&&t.proposal==='concede'
  const fields=measure?p.readings.map((s,k)=>number('value'+k,`${s.id} v${s.revision} / ${s.gauge} · ${s.unit} · ${s.lower}–${s.upper}`,'',-2147483648,2147483647)).join(''):
    (t.choices.length?options('decision','本次决定',[['','请选择'],...t.choices.map(v=>[v,decisions[v]])]):'')+
    input('reason',({investigate:'原因分析和纠正措施',rework:'实际返工记录',close:'结案及剩余影响处理依据'})[t.stage]||'处置依据')+
    (waiver?'<div id="case-permit"></div>':'')
  const form=modal(panel.title,caseContext(p,panel,c,t)+(t.proposal==='scrap'?'<p class="ex-note">批准报废将立即扣减实物库存，不能撤回。</p>':'')+fields+proof,'确认提交',d=>{
    const args=measure?p.readings.flatMap((s,k)=>[s.id,s.revision,+d['value'+k],s.unit,s.gauge]):
      [...(d.decision?[d.decision]:[]),d.reason,...(waiver&&d.decision==='approve'?[d.permit]:[])]
    command(['case-step',c.id,t.serial,c.prior,t.stage,t.actor,d.ref,t.revision,t.repair,...args])
  },panel.layout==='columns')
  if(waiver)form.elements.decision.onchange=()=>{form.querySelector('#case-permit').innerHTML=form.elements.decision.value==='approve'?input('permit','独立让步授权号'):''}
  return form
}
