// The browser only withdraws offers. Only the MES clock can mark a
// dispatch uncertain, reassign work or emit an event.
export function remaining(run,t){
  if(!t?.deadline)return Infinity
  const o=run?.observation
  return t.deadline-(o?o.server+(performance.now()-o.received):Date.now())
}
export const expired=(run,t)=>remaining(run,t)<=0
export function stale(run,token,state){
  const t=run.status.runs.find(x=>x.token===token)
  if(!t||state&&t.state!==state)return '这条派工已撤回或状态已更新。请关闭并核对最新任务。'
  if(expired(run,t))return '派工已到期，请关闭并核对时限，由计划员核实现场。'
}
