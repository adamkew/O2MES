import {esc,table} from './ui.js'
import {evidence} from './workbench-model.js'

const areas={production:'生产派工',quality:'质量与返工',stock:'库存与实耗',equipment:'设备履历',receipts:'入库对账',trace:'追溯调查'}
const actions={accept:'接收',rework:'返工',scrap:'报废',reject:'拒收'}
const milestones={'job-scheduled':'接单','job-authorized':'批准准入','job-released':'投放','job-reconciled':'对账关闭'}
const text=x=>x===false||x==null||x===''?'未提供':x
const seq=n=>Number.isInteger(n)?'#'+n:'未提供'
const block=(name,head,rows)=>`<h3>${name}</h3>${table(head,rows)}`
const link=(id,title,active)=>`<button type="button" data-evidence="${id}" aria-pressed="${id===active}">${title}</button>`
const list=(key,label,values,selected,empty)=>`<label>${label}<select data-evidence-pick="${key}"><option value="">${empty}</option>${values.map(id=>`<option value="${esc(id)}" ${id===selected?'selected':''}>${esc(id)}</option>`).join('')}</select></label>`
export const newSelection=(job='')=>({job,lot:'',area:'production',machine:'',token:'',query:''})
export function evidenceNavigation(s){
  return `<div class="wb-actions" role="group" aria-label="工单凭据">${Object.entries(areas).map(([id,title])=>link(id,title,s.area)).join('')}</div>`
}
export function changeEvidence(s,k,v){
  if(k==='job')Object.assign(s,newSelection(v),{area:s.area})
  if(k==='lot')Object.assign(s,{lot:v,machine:'',token:''})
  if(k==='machine')s.machine=v
  if(k==='token')s.token=v
  if(k==='area'&&Object.hasOwn(areas,v))s.area=v
  if(k==='query')s.query=v
}
// The backend has already scoped the facts to the job. A shared dispatch
// still needs member-level selection before it can describe a lot.
export function jobEvidence(status,s,flow=null){
  const jobs=status.operations?.jobs||[]
  const pick=list('job','工单',jobs.map(j=>j.id),s.job,'请选择工单')
  const j=jobs.find(x=>x.id===s.job)
  const nav=evidenceNavigation(s)
  if(!j)return nav+pick+`<p role="status">${s.job?'原工单不在本次记录中。':jobs.length?'选择工单后核对实际凭据。':'当前来源未提供工单记录。'}</p>`
  const e=evidence(status,s.job,s.lot),f=j.fulfillment
  const controls=`<div class="wb-actions">${pick}${list('lot','生产批次',e.lots,s.lot,'全部批次')}<strong>${esc(j.part)} / ${esc(j.recipe)}　${j.qty} ${esc(j.unit)}</strong></div>`
  if(!e.visits)return nav+controls+'<p role="status">原批次已不可见，请重新选择。</p>'
  const head=nav+controls+(flow?`<p>整单仓管实收 ${flow.received} / ${j.qty} ${esc(j.unit)}　${flow.closed?'已对账关闭':'未证实对账关闭'}　外部系统确认：未提供</p>`:'')
  const rows=e.visits
  switch(s.area){
    case 'production':return head+
      (flow?block('工单记录',['序号','时点 ms','事项','原请求','原始参数'],flow.milestones.map(x=>[seq(x.seq),x.time_ms,milestones[x.event[0]],x.request_id,x.event.slice(1).join(' / ')])):'')+
      block('实际派工与作业',['派工','批次','工艺 / 工序','设备','执行人','开工 ms','报工 ms'],rows.map(x=>[seq(x.token),x.lots.join('、'),x.recipe+' / '+x.step,text(x.machine),text(x.employee),text(x.start_ms),text(x.end_ms)]))+
      block('在制交接',['派工','生产批','状态','凭据'],rows.flatMap(x=>(x.wip_checks||[]).filter(c=>x.lots.includes(c.lot)).map(c=>[seq(x.token),c.lot,c.phase,text(c.reference)])))
    case 'quality':return head+
      block('检验与更正',['记录','派工','生产批','特性','实测','当时限值','判定','凭据','更正来源'],e.readings.map(x=>[seq(x.seq),seq(x.token),x.lot,x.characteristic,x.value+' '+x.unit,x.lower+'–'+x.upper,x.pass?'合格':'超差',text(x.reference),text(x.supersedes)]))+
      block('质量处置',['记录','派工','生产批','决定','原因','引用'],e.decisions.map(x=>[seq(x.seq),seq(x.token),x.lot,actions[x.action]||x.action,x.reason,text(x.reference)]))+
      block('返工追加',['生产批','工序','物料','批准 / 实耗 / 退回','原因','凭据'],e.rework.map(x=>[x.wip,x.step,x.part,[x.qty,x.consumed,x.returned].join(' / '),x.reason,x.reference]))
    case 'stock':return head+
      block('生产实耗',['记录','派工','工序','生产批','来源批','物料','实耗','配送凭据'],e.materials.map(x=>[seq(x.seq),seq(x.token),x.step,x.wip,x.lot,x.part,x.qty+' '+x.unit,text(x.delivery?.reference)]))+
      (f?block('整单相关来料（原批总量）',['来源批','物料','供应方','到货','检验放行依据'],f.incoming.map(x=>[x.id,x.part,text(x.supplier),x.qty,text(x.approval)])):'')+
      '<p>实耗不含尚未消耗的配送；来源批总量不是本单可分配库存。</p>'
    case 'equipment':{
      const machines=[...new Set(rows.map(x=>x.machine).filter(Boolean))]
      const visible=rows.filter(x=>!s.machine||x.machine===s.machine)
      return head+list('machine','设备',machines,s.machine,'全部设备')+
        block('设备使用记录',['设备','位置','派工','成员批','工序','人员','派工时点 ms'],visible.map(x=>[text(x.machine),x.path?.join(' / '),seq(x.token),x.lots.join('、'),x.step,text(x.employee),x.dispatch_ms]))+
        '<p>按派工成员列示。没有记录不能认定设备空闲。</p>'
    }
    case 'receipts':return head+(!f?'<p>未提供独立实收与关闭协议记录。</p>':
      block('仓管实收',['生产批','库存批','数量','库位','条码','质量依据','实收凭据'],e.receipts.map(x=>[x.source,x.lot,x.qty+' '+j.unit,x.bin,x.codes.join('、'),x.quality_references?.join('、'),x.reference]))+
      block('整单对账',['时点 ms','复核人','实收量','原因','关闭凭据'],e.closures.map(x=>[x.time_ms,x.employee,x.received,x.reason,x.reference]))+
      block('对账当时的来源批余额',['关闭凭据','来源批','到货','调整','在库','已备','实耗','退回','差额'],e.closures.flatMap(c=>c.balances.map(x=>[c.reference,x.lot,x.received,x.adjusted,x.onhand,x.staged,x.consumed,x.returned,x.difference])))+
      '<p>对账为整单事实，未按当前批次拆分。来源余额包含该来源批的全部用途。</p>')
    case 'trace':{
      const records=[...e.proofs.map(x=>[seq(x.seq),x.kind,x.lot,x.step,text(x.uid),x.reference]),
        ...e.materials.map(x=>[seq(x.seq),'实耗',x.wip,x.part,x.lot,x.reference]),
        ...e.readings.map(x=>[seq(x.seq),'实测',x.lot,x.characteristic,seq(x.token),x.reference]),
        ...e.decisions.map(x=>[seq(x.seq),'处置',x.lot,x.reason,seq(x.token),x.reference]),
        ...e.receipts.map(x=>['—','实收',x.source,x.lot,x.codes.join('、'),x.reference])]
      const hits=records.filter(row=>!s.query||row.some(v=>v===s.query))
      return head+`<form data-evidence-search class="wb-actions"><label>精确查证<input name="key" placeholder="批号、凭据或 #序号" value="${esc(s.query)}"></label><button type="submit">查找</button></form>`+
        block('本单凭据',['记录','类型','生产批','对象','来源 / 关联','凭据'],hits)
    }
  }
}
export function flowReport(result,s){
  const {input,run,scene_title,manifest,results}=result,a=input.aps
  const status={operations:{jobs:results.map(r=>r.job)}}
  const current=results.find(r=>r.job.id===s.job)
  return `<section class="wb-report"><div class="wb-actions"><button type="button" data-tab-name="plan-return">返回原方案</button><strong>${esc(input.title)}</strong>隔离运行 · 非现场</div>
    <p>${esc(a.origin)} / ${esc(a.plan)} / ${esc(a.revision)}　工程代次 ${input.generation} · v${manifest.model}　场景：${esc(scene_title)}</p>
    <p>运行 ${esc(run)}　截至 ${result.time_ms} ms / #${result.seq}</p>
    ${jobEvidence(status,s,current)}</section>`
}
