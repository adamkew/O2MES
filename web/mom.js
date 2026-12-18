// The interpreter records rejected positions only for an exhaustive inspection.
// With a partial sample, disposition covers the batch, including unseen pieces.
const decisions={accept:'放行',reject:'拒收',rework:'返工',scrap:'报废'}
export function dispositionOf(x){
  const byToken=new Map(x.decisions.map(d=>[d.token,d]))
  const superseded=new Set(x.measurements.map(m=>m.supersedes).filter(v=>v&&v!=='-'))
  const retired=new Set((x.incidents||[]).filter(c=>c.chosen==='reinspect').map(c=>c.token))
  return m=>{
    if(superseded.has(m.reference))return '已更正'
    if(retired.has(m.token))return '已交接，读数失效'
    const d=byToken.get(m.token)
    if(!d)return '未处置'
    if(d.rejected?.length&&m.piece&&!d.rejected.includes(m.piece))return '放行'
    if(m.piece&&!d.rejected?.length&&d.action!=='accept')return '整批'+decisions[d.action]
    return decisions[d.action]||'未处置'
  }
}

export const machineLabel=state=>({Idle:'空闲',Starting:'准备启动',Execute:'执行中',
  Held:'内部暂停',Suspended:'外部等待',Stopped:'已停止',Complete:'加工完成',Unknown:'待核实'})[state]||'—'

export function orderLabel(o,j){
  if(o.short||j?.phase==='short_closed')return '已短结'
  if(j?.phase==='held')return '已挂起'
  if(o.closed===false)return o.good?'部分入库':'在制'
  if(j?.uncovered_qty)return j.held_qty?'成品冻结':'交付有缺口'
  return '已结清'
}

export function allocation(b){
  const free=b.qty-b.owners.reduce((sum,x)=>sum+x.qty,0)
  return ['未占用 '+free,...b.owners.map(x=>x.job+' 占用 '+x.qty)].join(' · ')
}

const fields={priority:'优先级',qty:'批量',orderQty:'订单量',retry:'返工次数'}
const cmp={ge:'≥',lt:'<',eq:'='}
// Route targets are step IDs, including the two non-contiguous lane ends.
export function routeText(path,i){
  const ops=path.steps,op=ops[i],next=ops[i+1],link=op.parallels?.[0]
  if(link)return `并行 → ${next.id} / ${link.second}，汇合 → ${link.join}（单件仅走第一路）`
  for(const step of ops.slice(0,i)){
    const p=step.parallels?.[0]
    if(p&&[p.second,p.join].includes(next?.id))return '汇合 → '+p.join
  }
  const edges=(op.branches||[]).map(b=>`${fields[b.field]} ${cmp[b.operator]} ${b.value} → ${b.to}`)
  const label=edges.length?'否则':['first','inspect','test'].includes(op.kind)?'合格':'完成'
  const fallback=next?.kind==='first'?`首件 → ${next.id}，其余 → ${ops[i+2]?.id||'入库'}`:
    `${label} → ${next?.id||'入库'}`
  const batch=op.batches?.[0],choice=op.choices?.[0],entry=op.entries?.[0]
  const release=op.occupancies?.[0]?.release,visit=op.visits?.[0]?.granularity
  const proof=[op.identities?.[0]?.label,...(op.feeds||[]).map(x=>x.part+(x.station==='-'?'':' @'+x.station)),
    ...(op.programs||[]).map(x=>x.code+' v'+x.revision),...(op.hooks||[]).map(x=>x.workflow)].filter(Boolean)
  return [...proof,...(op.waitLimits||[]).map(w=>w.target+' 须在 '+w.maxMs/1000+' 秒内开工，超时'+(w.policy==='hold'?'暂停':'提醒')),
    ...(op.dedications||[]).map(d=>d.target+' 沿用本机'),
    release&&({signal:'释放后报工',independent:'独立释放'}[release]||'报工释放'),visit&&(visit==='unit'?'逐件确认':'按批访问'),
    batch&&`组批 ${batch.key}（${batch.minimum}–${op.capacity}）`,
    choice&&`选做 ${choice.policy}`,entry&&`接管 ${entry.source}`,...edges,fallback].filter(Boolean).join(' · ')
}
