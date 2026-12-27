import {archives,pick,props,show,action,head,block,strip,note,rawEvent,eventsFor,stamp,archiveSelect,units} from './shared.js'

import {analysis} from './analysis.js'
import {monitor,watched} from './monitor.js'
import {productionDialog} from './production.js'
import {readingSheet} from './quality.js'
import {stockRecord,stockDialog} from './stock.js'
import {equipmentDialog} from './equipment.js'
import {selectedEvidence} from './workspace.js'
import {workbench,explain,roleNames,member,canUseVisit} from './workbench.js'
const views=archives.map(({job})=>({perfMode:0,perfStep:'',perfAsset:'',analysisSpec:'',analysisKind:'',traceDir:0,traceLot:null,traceQuery:'',tracePast:null,area:'home',queue:'own',alertsKind:'',handoverKind:'',alertsQuery:'',handoverQuery:'',deskSource:null,production:'job',lotQuery:'',qTab:'checks',qStep:'',qLot:'',filter:0,proof:0,move:null,stockTab:'all',stockBin:'',stockQuery:'',eqTab:'assets',eqId:job.resource_actuals.at(-1).machine,eqPlace:'',eqQuery:'',eqSource:null,visit:job.resource_actuals.at(-1).token,mode:0,scope:0,watchArea:'',watchMachine:'',watchQuery:'',watchGroup:'',watchSearch:'',read:job.measurements.findLast(m=>m.token===job.resource_actuals.at(-1).token)?.seq,role:'质检员',query:''}))
let index=0
const state=()=>views[index],archive=()=>archives[index],job=()=>archive().job
const visits=()=>job().resource_actuals
const current=()=>visits().find(x=>x.token===state().visit)
const unit=m=>m.unit==='um'?'μm':m.unit
export const recordSource=()=>archiveSelect(index)
export function recordContext(){return {archive:index,source:archive().test,job:job().id,visit:current().token,member:member(state(),current()),reading:state().read,boundary:archive().events.at(-1).seq}}
export function recordTools(page,tab){
  if(page==='execute'&&tab&&state().scope===3)return ''
  if(page==='analyze'&&(tab===2&&state().traceLot||tab===0&&state().perfSelected!==state().visit))return ''
  return (page==='execute'&&!tab?pick('role','预览岗位',roleNames.map(x=>[x,x]),state().role):'')+(page==='execute'&&!tab&&!canUseVisit(state(),job())?'':action('validate',page==='execute'?'在线推演':'验证假设','GitBranch'))}
const detail=(v,analysis=false)=>head('访问凭据',action('raw','原始事件','FileCode2','link',v.token),2)+strip(v.step,`${job().id}　/　${v.recipe}　/　派工 #${v.token}`)+
  props([['成员批次',v.lots.join('、')],['本次派工量',`${v.qty} ${units[v.recipe]}`],['设备',v.machine],['岗位人员',v.employee||'未提供'],['开工',stamp(v.start_ms)],['结束',stamp(v.end_ms)]])+block('本次凭据',
  job().measurements.filter(m=>m.token===v.token).map(m=>action('reading',`#${m.seq}　${m.value} ${unit(m)}　${m.supersedes==='-'?'原测量':'更正'}`,'ScanLine','listbtn',m.seq)).join('')+
  job().decisions.filter(x=>x.token===v.token).map(x=>note(`#${x.seq}　${x.reason}`)).join('')+
  (!job().measurements.some(m=>m.token===v.token)?note('本次访问未提供关联测量。'):'')+(analysis?'':action('investigate','到分析查证','Search','sub')))
export const executionPage=tab=>tab?monitor(state(),archive(),detail):workbench(state(),archive(),current())
// Transfer only on explicit drill-in, never while filtering the monitor.
export function openWatch(id){
  const s=state(),{v,lot}=watched(s,archive())
  if(id==='alerts'){
    recordAction('area','alerts');s.alertsKind='';s.alertsQuery='#'+s.watchSeq;s.alertsSeq=s.watchSeq;return
  }
  if(id==='usage'||id==='operation'){
    if(id==='operation')recordAction('work','1')
    else recordAction('area','equipment')
    s.deskSource=null;s.proof=0;s.query='';s.production='operation'
  }
  recordAction('visit',v.token);s.member=lot
  if(id==='usage'){
    s.eqTab='usage';s.eqId=v.machine;s.eqPlace='';s.eqQuery='';recordAction('eqVisit',v.token)
  }
}
export function analysisPage(tab){
  return analysis(state(),archive(),current(),member(state(),current()),tab,detail)
}
// Only an explicit drill-in may select a business record. A queue preview never creates a task.
export function openDesk(id,anchor){
  const s=state(),r=selectedEvidence(s,archive())
  const source={...anchor,view:capture()}
  const dest=['job','operation','wip','dispatch'].includes(id)?'orders':
    ['consumed','issued','received'].includes(id)?'stock':
    ['usage','assets','service','gauge'].includes(id)?'equipment':'quality'
  recordAction('area',dest)
  s.deskSource={...source,destination:dest}
  if(r?.v){
    recordAction('visit',r.v.token)
    if(r.lot)s.member=r.lot
    if(r.m)recordAction('measure',r.m.seq)
  }
  if(dest==='orders'){
    s.mode=1;s.production=id;s.lotQuery='';s.query=''
  }else if(dest==='stock'){
    s.stockTab=id;s.stockBin='';s.stockQuery=''
    if(r?.move)recordAction('movement',r.move.seq)
  }else if(dest==='equipment'){
    s.eqPlace='';s.eqQuery='';s.eqTab=id;s.eqSource=null
    if(r?.v){s.eqId=r.v.machine;recordAction('eqVisit',r.v.token)}
  }else{
    s.qStep='';s.qLot='';s.qTab=id
  }
}
export function recordAction(go,id){
  const s=state()
  switch(go){
    case 'archive':index=+id;break
    case 'work':
      if(+id===1&&!s.mode){s.beforeSearch={area:s.area,member:s.member,visit:s.visit,read:s.read,proof:s.proof,move:s.move};s.area='orders';s.move=null}
      if(+id===0&&s.mode)Object.assign(s,s.beforeSearch)
      s.mode=+id;s.production='job';break
    case 'production':s.production=id;break
    case 'qTab':case 'qStep':case 'qLot':s[go]=id;break
    case 'qReset':s.qStep='';s.qLot='';break
    case 'qVisit':if(s.visit!==+id)recordAction('visit',id);s.proof=2;break
    case 'qRead':recordAction('measure',id);break
    case 'readingSheet':return readingSheet(archive(),id)
    case 'lotSheet':case 'jobSheet':case 'receipts':case 'crew':return productionDialog(go,id,archive(),s.area==='alerts'?{token:null}:current())
    case 'openInbox':return recordAction('area','inbox')
    case 'queue':s.queue=id;break
    case 'deskKind':s[s.area+'Kind']=id;break
    case 'deskPick':s[s.area+'Seq']=+id;break
    case 'deskClear':s[s.area+'Kind']='';s[s.area+'Query']='';break
    case 'area':
      if(s.area===id)break
      s.deskSource=null
      if(id==='equipment'&&s.area!==id){s.eqTab='assets';s.eqSource=null}
      s.mode=0;s.area=id;s.move=null;break
    case 'eqPlace':s.eqPlace=id;break
    case 'eqTab':s.eqTab=id;break
    case 'eqUsage':s.eqTab='usage';break
    case 'eqLocate':s.eqTab='assets';s.eqQuery='';s.eqPlace='';break
    case 'eqClear':s.eqQuery='';s.eqPlace='';break
    case 'eqAsset':case 'eqId':case 'eqPin':
      if(id!==s.eqId){s.eqId=id;s.eqSource=null}
      break
    case 'eqVisit':case 'eqRead':{
      if(go==='eqVisit'){recordAction('visit',id);s.proof=0}
      else recordAction('measure',id)
      s.eqSource={visit:s.visit,member:s.member,read:s.read,proof:s.proof};break
    }
    case 'eqBack':Object.assign(s,s.eqSource);break
    case 'eqExample':case 'eqSpecs':return equipmentDialog(go,id)
    case 'member':
      s.member=id
      if(s.area==='equipment'&&s.eqSource?.visit===s.visit)s.eqSource={...s.eqSource,member:id}
      break
    case 'filter':s.filter=+id;break
    case 'proof':
      s.proof=+id
      if(s.area==='equipment'&&s.eqSource?.visit===s.visit)s.eqSource={...s.eqSource,proof:s.proof}
      break
    case 'stockSheet':case 'kitExample':return stockDialog(archive(),go,id)
    case 'stockTab':case 'stockBin':s[go]=id;break
    case 'stockClear':s.stockQuery='';s.stockBin='';break
    case 'stockLocate':{
      const move=stockRecord(archive(),+id)
      s.stockTab=move.action==='issued'?'issued':'all';s.stockQuery='';s.stockBin='';break
    }
    case 'movement':case 'stockRelated':{
      const move=stockRecord(archive(),+id)
      if(!move)break
      if(move.token){recordAction('visit',move.token);s.member=move.wip}
      s.move=+id;s.proof=1;break
    }
    case 'measure':s.proof=2;recordAction('reading',id);break
    case 'preview':case 'version':case 'duties':case 'evidence':return explain(go,id,s,archive(),current())
    case 'query':case 'reset':{
      const field={equipment:'eqQuery',stock:'stockQuery',alerts:'alertsQuery',handover:'handoverQuery'}[s.area]||(s.production==='wip'?'lotQuery':'query')
      s[field]=go==='reset'?'':id;break
    }
    case 'role':s.role=id;break
    case 'perfMode':s.perfMode=+id;break
    case 'perfStep':case 'perfAsset':case 'analysisSpec':case 'analysisKind':case 'traceQuery':s[go]=id;break
    case 'perfVisit':s.perfSelected=+id;recordAction('visit',id);break
    case 'qualityReset':s.analysisSpec=s.analysisKind='';break
    case 'plotReading':recordAction('reading',id);break
    case 'traceDir':s.traceDir=+id;break
    case 'traceClear':s.traceQuery='';break
    case 'traceStart':s.traceLot=null;s.traceDir=0;s.traceQuery='';s.tracePast=null;s.traceSerial=null;break
    case 'tracePush':s.tracePast=id;break
    case 'traceSerial':{
      const hit=archive().events.find(x=>x.seq===+id&&x.event[0]==='serialized'&&x.event[3]===job().id)
      if(hit){recordAction('traceNode',hit.event[2]);s.traceSerial=hit.seq}
      break
    }
    case 'traceNode':s.traceLot=id;s.traceSerial=null;s.traceDir=0;s.traceQuery='';break
    case 'traceHit':case 'traceVisit':{
      const [token,lot]=id.split(':');s.traceLot=null;s.traceSerial=null;s.traceQuery='';s.traceDir=0
      recordAction('visit',token);if(lot)s.member=lot;break
    }
    case 'scope':s.scope=+id;break
    case 'watchArea':s.watchArea=id;s.watchMachine='';break
    case 'watchMachine':s.watchMachine=id;break
    case 'watchExpand':s.watchExpanded=!s.watchExpanded;break
    case 'watchGroup':s.watchGroup=s.watchGroup===id?'':id;break
    case 'watchFind':
      if(s.scope===3){s.watchSearch=id;s.watchGroup=''}else s.watchQuery=id
      break
    case 'watchClear':
      if(s.scope===3){s.watchSearch='';s.watchGroup='';s.watchExpanded=false}else s.watchArea=s.watchMachine=s.watchQuery=''
      break
    case 'watchIssue':s.watchSeq=+id;break
    case 'watchMember':s.watchVisit=watched(s,archive()).v.token;s.watchLot=id;break
    case 'watchRow':case 'watchBar':{
      const [token,explicit]=id.split(':')
      const v=visits().find(x=>x.token===+token),previous=watched(s,archive()).lot
      const requested=v.lots.find(l=>l.toUpperCase()===s.watchQuery.toUpperCase())
      s.watchLot=explicit||requested||(v.lots.includes(previous)?previous:null);s.watchVisit=v.token;break
    }
    case 'reading':{
      const m=job().measurements.find(m=>m.seq===+id)
      s.read=m.seq;s.visit=m.token;s.member=m.lot;s.move=null;break
    }
    case 'visit':case 'trace':case 'stage':case 'adjacent':{
      const lot=member(s,current())
      const next=visits().find(v=>v.token===+id)
      if(!next)break
      if(s.area==='equipment'&&['stage','adjacent'].includes(go)&&next.token===s.eqSource?.visit){
        Object.assign(s,s.eqSource);break
      }
      if(!['stage','adjacent'].includes(go))s.move=null
      s.member=next.lots.includes(lot)?lot:null
      if(s.visit!==next.token){
        s.visit=next.token
        s.read=job().measurements.findLast(m=>m.token===s.visit)?.seq
      }
      break
    }
    case 'raw':show('派工 #'+id+' · 关联事件',eventsFor(archive(),+id).map(rawEvent).join(''));return 'modal'
  }
}
export function capture(){return {index,selection:{...state()}}}
export function restore(saved){index=saved.index;views[index]=saved.selection}
