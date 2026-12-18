import registry from '../adapters/operations.json' with {type:'json'}
import {esc} from './ui.js'

export const {actions,startHints}=registry
export const labels=Object.fromEntries(Object.entries(actions).map(([k,v])=>[k,v.label]))
export function actionKey(name,arg){
  if(name==='ops-task')return arg
  if(name==='outage')return String(arg).split('-')[0]
  return ({clock:'tick','report-qa':'reject-first',arrival:'confirm-arrival'})[name]||name
}
export function presentation(name,arg){
  const key=actionKey(name,arg)
  const tone=actions[key]?.tone||'normal'
  return `data-command="${esc(key)}" data-tone="${tone}"`
}
// Keep a single confirmed receipt per project and release in this browser tab.
const storage=(projectId,revision)=>'o2mes:last:'+projectId+':'+revision
export function recordReceipt(projectId,ack,payload){
  const command=payload.command,def=actions[command[0]]
  const target=def?.target?command[def.target]:''
  const message=[def?.receipt||'生产事件已记录',target,ack.dispatches?.length?'新增 '+ack.dispatches.length+' 次派工':'',
    ack.duplicate?'原请求回执':'','#'+ack.first+' 至 #'+ack.last].filter(Boolean).join(' · ')
  sessionStorage.setItem(storage(projectId,payload.revision),message)
  return message
}
export function receiptView(projectId,revision){
  const msg=sessionStorage.getItem(storage(projectId,revision))
  return msg?`<div class="receipt" role="status">本页最近回执　${esc(msg)}</div>`:''
}
