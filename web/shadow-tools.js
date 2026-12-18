// Only project observations and compiled artifacts are compared here.
// Manufacturing decisions and the two simulation branches belong to Scheme.
export const warnings={
  shortage:['物料短缺','核对需求数量、可用结存和收料时点，排除冻结库存。'],
  absent:['人员缺勤','核对班次与资格，再查可替班人员。'],
  'wait-expired':['工序等待超时','核对前序合格报工和下道工序实际开工时间。'],
  rejected:['检验拒绝','复核实测值、规范版本和本次检验证据。'],
  uncertain:['设备状态待核实','核对设备、派工令牌和断线前最后一次回执。'],
  'device-discrepancy':['设备证据不一致','核对令牌、设备实物、在制件和失联前后的凭据，检查是否需要现场复核。'],
  interrupted:['作业中断','查看停机记录、班次与后续恢复凭据。'],
  recalled:['产品召回','沿序列号和物料批次核对影响范围。'],
  isolated:['批次隔离','复核来源批次与质量处置记录。'],
  'case-opened':['异常待处置','查看异常标识和关联任务，按岗位核对处理结果。']
}
export const guidance={
  'wait-exceeded':'从前序完成凭据追到本次开工，按源时间与等待期限对照。',
  'machine-mismatch':'核对上游物理设备号与回到原机的要求，设备族相同不能替代原机。',
  'invalid-skip':'核对选做条件和源系统提供的跳步证据。',
  'tool-or-step':'核对工艺、工序编号与设备族映射。',
  'activity-rejected':'核对开工、设备释放和物料交接的先后顺序。',
  'route-gap':'检查工序顺序、返工路径和有依据的跳步。',
  unmapped:'检查观测映射中的源事件类型。原文保留，未推断工艺结果。'
}
export function projectRecord(x){
  const [type,...fields]=x.event
  return {key:x.request_id,number:x.seq,type,time_us:x.time_ms*1000,events:[x.event],raw:x,
    code:Object.hasOwn(warnings,type)?type:null,detail:fields.join(' · ')}
}
export const scenarioTitle=x=>x.title.startsWith(x.id+' ')?x.title:x.id+' · '+x.title
export function changedOperations(before,after){
  const index=ops=>new Map(ops.map(row=>[JSON.stringify([row.recipe,row.op]),row]))
  const a=index(before),b=index(after)
  return [...new Set([...a.keys(),...b.keys()])].flatMap(key=>{
    const left=a.get(key),right=b.get(key)
    const fields=[...new Set([...Object.keys(left||{}),...Object.keys(right||{})])]
    const delta=fields.filter(k=>JSON.stringify(left?.[k])!==JSON.stringify(right?.[k]))
    return delta.length?[{path:JSON.parse(key),left,right,fields:delta}]:[]
  })
}
export function timeLabel(us){
  if(us>=1e15)return new Date(us/1000).toLocaleString('zh-CN',{hour12:false})
  const second=Math.floor(us/1e6)
  const pad=n=>String(n).padStart(2,'0')
  return [Math.floor(second/3600),Math.floor(second/60)%60,second%60].map(pad).join(':')+'.'+String(us%1e6).padStart(6,'0')
}
export function toCycle(meanUs,op,quantity){
  if(!Number.isSafeInteger(quantity)||quantity<1||!Number.isFinite(meanUs))return null
  const value=Math.round((meanUs/1000-op.setup)/quantity)
  return value>=1&&Number.isSafeInteger(value)?value:null
}
