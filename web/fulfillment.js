import {esc} from './ui.js'
import {labels} from './actions.js'

export const fulfillmentActions=new Set(['receive-material','inspect-material','release-material','return-material',
  'authorize-job','authorize-rework','deliver-rework','consume-rework','return-rework','receive-output','reconcile-job'])
const phases={pending:'待检',released:'已放行',rejected:'拒收待退',returned:'已退回',reserved:'待配送',delivered:'待实耗',consumed:'已实耗',waived:'无需追加'}
export function fulfillmentView(r,live,ctrl,table,area){
  const p=r.operations?.fulfillment
  if(!p)return ''
  const buttons=keys=>live?`<div class="fac-actions">${keys.map(k=>ctrl('ops-task',labels[k],k)).join('')}</div>`:''
  const section=(name,head,rows)=>`<article><h3>${esc(name)}</h3>${table(head,rows)}</article>`
  const show=id=>!area||area===id
  let html='<p class="write-context">来料放行 → 工单准入 → 备料生产 → 返工用料 → 实点入库 → 对账关闭。</p>'
  if(show('quality')||show('inventory'))html+=buttons(show('inventory')?['receive-material','return-material']:['inspect-material','release-material'])+
    section('来料检验与独立放行',['来料批','物料','供应商 / 原批','到货 / 退供','状态','最新凭据','实测'],p.incoming.map(x=>[
      x.id,x.part,`${x.supplier} / ${x.supplier_lot}`,`${x.qty} / ${x.returned}`,phases[x.state],x.prior,
      x.readings.map(m=>`样本 ${m.sample} ${m.feature} ${m.value} ${m.unit} · ${m.pass?'合格':'超差'} · ${m.reference}`).join('；')||'待采集']))
  if(show('production'))html+=buttons(['authorize-job','release-material','authorize-rework','consume-rework','reconcile-job'])+
    section('工单准入与关闭条件',['工单','当前准入批准','投放条件','关闭前待处理'],p.jobs.map(x=>[
      x.id,x.admitted?'有效':'未批准或配置已变更',x.ready_to_release?'可投放':x.admission_gaps.join('；')||'已投放或待批准',
      x.reconciliation_gaps.join('；')||'数量与未结事项已核清']))
  if(show('production')||show('inventory'))html+=(show('inventory')?buttons(['deliver-rework','return-rework','receive-output']):'')+
    section('返工追加用料',['批准凭据','工单 / 在制','工序','来源','批准 / 已耗 / 已退','状态','最新凭据'],p.rework.map(x=>[
      x.id,`${x.job} / ${x.wip}`,x.step,x.source,`${x.qty} / ${x.consumed} / ${x.returned}`,phases[x.state],x.prior]))
  if(show('inventory'))html+=section('实点入库',['工单','生产批 / 库存批','数量','库位','仓管','扫描条码','检验凭据','入库凭据'],p.receipts.map(x=>[
    x.job,`${x.source} / ${x.lot}`,x.qty,x.bin,x.employee,x.codes.join('、'),x.quality_references.join('、'),x.reference]))+
    section('来源数量对账',['来源批','到货','已批准盘差','在库','备料 / 待耗','实耗','退供','未解释差额'],p.balances.map(x=>[
      x.lot,x.received,x.adjusted,x.onhand,x.staged,x.consumed,x.returned,x.difference]))
  if(show('production'))html+=section('对账关闭记录',['工单','计划 / 实收','复核人','依据','凭据'],p.reconciliations.map(x=>[
    x.job,`${x.qty} / ${x.received}`,x.employee,x.reason,x.reference]))
  return `<section class="fulfillment" data-standard="${esc(p.standard.id)}">${html}</section>`
}

export function fulfillmentAction(key,r,{modal,command,number}){
  const p=r.operations.fulfillment,org=r.model.operations[0]
  if(!p)return modal(labels[key],'当前模型未绑定制造闭环标准。')
  const text=(name,label)=>`<label>${esc(label)}<input name="${name}" required maxlength="100"></label>`
  const pick=(name,label,items)=>`<label>${esc(label)}<select name="${name}" required>${items.map((x,i)=>`<option value="${i}">${esc(x.label??x.id??x)}</option>`).join('')}</select></label>`
  const people=skill=>r.operations.capabilities.filter(x=>x.employee&&(x.qualifications||[]).some(q=>q.skill===skill&&q.active)).map(x=>x.employee)
  const staff=people(['authorize-job','authorize-rework','reconcile-job'].includes(key)?p.standard.planner:org.warehouse)
  const proof=text('proof','本次凭据编号'),reason=text('reason','原因或依据')
  const send=(fields,build)=>modal(labels[key],fields,'确认记录',d=>command([key,...build(d)]))
  const empty=()=>modal(labels[key],'当前没有满足办理条件的记录，请核对待办与缺失条件。')
  if(key==='receive-material'){
    const skus=org.incomingPlans.map(x=>x.part)
    return send(text('lot','内部来料批号')+pick('sku','物料',skus)+number('qty','实收到货数量',1,1)+
      text('supplier','供应商')+text('supplierLot','供应商原批号')+
      '<label>有效截止时间（无期限留空）<input name="expiry" type="datetime-local"></label>'+pick('actor','仓管工号',staff)+proof,
      d=>[d.lot.trim(),skus[+d.sku],+d.qty,d.expiry?new Date(d.expiry).getTime():0,d.supplier.trim(),d.supplierLot.trim(),staff[+d.actor],d.proof.trim()])
  }
  if(key==='inspect-material'){
    const items=p.incoming.filter(x=>x.state==='pending').flatMap(x=>{
      const plan=org.incomingPlans.find(y=>y.part===x.part)
      return Array.from({length:x.samples},(_,i)=>i+1).flatMap(sample=>plan.checks.filter(c=>!x.readings.some(m=>m.sample===sample&&m.feature===c.id))
        .map(c=>({x,c,sample,label:`${x.id} · 样本 ${sample} · ${c.id} (${c.lower}–${c.upper} ${c.unit}) · ${c.gauge}`})))
    })
    const inspectors=[...new Set(org.incomingPlans.flatMap(x=>people(x.inspector)))]
    return items.length?send(pick('item','待检特性',items)+number('value','实测值','',-2147483648)+pick('actor','检验工号',inspectors)+proof,d=>{
      const {x,c,sample}=items[+d.item];return [x.id,sample,c.id,+d.value,c.unit,c.gauge,inspectors[+d.actor],d.proof.trim()]
    }):empty()
  }
  if(key==='release-material'){
    const items=p.incoming.filter(x=>x.state==='pending'),approvers=[...new Set(org.incomingPlans.flatMap(x=>people(x.approver)))]
    return items.length?send(pick('item','来料批',items)+pick('decision','决定',['全部抽样合格后放行','拒收'])+pick('actor','独立复核工号',approvers)+proof+reason,
      d=>[items[+d.item].id,items[+d.item].prior,+d.decision===0?'release':'reject',approvers[+d.actor],d.proof.trim(),d.reason.trim()]):empty()
  }
  if(key==='return-material'){
    const items=p.incoming.filter(x=>x.state==='rejected')
    return items.length?send(pick('item','拒收批',items)+number('qty','本次实退数量',1,1)+pick('actor','仓管工号',staff)+proof+reason,
      d=>[items[+d.item].id,+d.qty,staff[+d.actor],d.proof.trim(),d.reason.trim()]):empty()
  }
  if(key==='authorize-job'||key==='reconcile-job'){
    const items=r.operations.jobs.filter(x=>key==='authorize-job'?x.phase==='scheduled':!['scheduled','completed','cancelled','short_closed'].includes(x.phase))
    return items.length?send(pick('item','工单',items)+pick('actor','复核工号',staff)+proof+(key==='reconcile-job'?reason:''),
      d=>[items[+d.item].id,staff[+d.actor],d.proof.trim(),...(key==='reconcile-job'?[d.reason.trim()]:[])]):empty()
  }
  if(key==='authorize-rework'){
    const items=r.wip.filter(x=>x.reason==='rework-review')
    const sources=['-',...r.stock.filter(x=>x.quality==='released'&&!x.held&&!x.expired&&!x.owner&&x.qty>0).map(x=>x.lot)]
    return items.length?send(pick('item','待复核返工批',items)+pick('source','追加来源批（- 表示无需追加）',sources)+number('qty','追加数量；无需追加填 0',0,0)+pick('actor','复核工号',staff)+proof+reason,
      d=>[items[+d.item].id,sources[+d.source],+d.qty,staff[+d.actor],d.proof.trim(),d.reason.trim()]):empty()
  }
  if(['deliver-rework','return-rework','consume-rework'].includes(key)){
    const items=p.rework.filter(x=>key==='deliver-rework'?x.state==='reserved':key==='return-rework'?['reserved','delivered'].includes(x.state):
      x.state==='delivered'&&r.runs.some(t=>t.members.includes(x.wip)&&t.state==='running'))
    return items.length?send(pick('item','返工追加批准',items)+number('qty','本次实点或实耗数量',1,1)+
      (key==='consume-rework'?'':pick('actor','仓管工号',staff))+proof+(key==='return-rework'?reason:''),d=>{
        const x=items[+d.item]
        if(key==='consume-rework'){const t=r.runs.find(t=>t.members.includes(x.wip));return [x.id,t.token,+d.qty,t.worker,d.proof.trim()]}
        return [x.id,+d.qty,staff[+d.actor],d.proof.trim(),x.prior,...(key==='return-rework'?[d.reason.trim()]:[])]
      }):empty()
  }
  if(key==='receive-output'){
    const items=r.wip.filter(x=>x.phase==='awaiting-stock'),bins=r.model.places.filter(x=>x.kind==='bin').map(x=>x.id)
    return items.length?send(pick('item','待入库生产批',items)+number('qty','本次实收数量',1,1)+pick('bin','实际库位',bins)+
      '<label>实际条码（逐件追踪时每行一个实物号；批次追踪时扫描生产批号）<textarea name="codes" required></textarea></label>'+pick('actor','仓管工号',staff)+proof,
      d=>[items[+d.item].id,+d.qty,bins[+d.bin],staff[+d.actor],d.proof.trim(),...d.codes.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)]):empty()
  }
}
