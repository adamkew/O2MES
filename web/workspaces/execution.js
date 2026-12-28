// The rail, dispatch register and process ribbon follow operations/workbench.js.
// Bind a station to the actual job + lot + dispatch, not to a route position.
import {action,btn,choice,esc,head,icon,note,props,row,stamp,table} from './shared.js'
import {equipmentArt,records,trace,tolerance} from '../fusion.js'
import {evidence} from '../workbench-model.js'
import {floorPlan} from '../space.js'
import registry from '../../adapters/operations.json' with {type:'json'}
const spaces=[['home','制造工作台','LayoutDashboard'],['inbox','岗位待办','Inbox'],['alerts','异常中心','TriangleAlert'],['handover','交接记录','History']]
const domains=[['production','生产管理','ClipboardList'],['quality','质量管理','InspectionPanel'],['stock','库存管理','Warehouse'],['equipment','设备管理','Wrench']]
const panels={events:'事件记录',materials:'物料实耗',quality:'检验依据',model:'模型版本'}
const label={accept:'接收',scrap:'报废',rework:'返工',reject:'拒收'}
const scope={all:'全部',mine:'本岗',other:'他岗',orders:'工单记录'}
export function rail(area,extra=''){
  const group=(title,items)=>`<section><h2>${title}</h2>${items.map(([id,name,i])=>choice('area-open',id,icon(i)+name,area,'rail-item')).join('')}</section>`
  return `<div class="work-rail" data-scroll="menu" aria-label="制造执行菜单">${group('工作空间',spaces)}${group('制造业务',domains)}<section><h2>快捷入口</h2>${['home','alerts','inbox'].includes(area)?action('facts','对象追溯','Network','rail-item'):action('area-open','对象追溯','Network','rail-item','trace')}${extra}${action('area-open','运行监控','MonitorDot','rail-item','monitor')}</section><small>${icon('ShieldCheck')}试制快照 · 只读</small></div>`
}
export function dispatchDesk(s,state,entries,details){
  const {role,fx}=state,{tasks,orders}=records(s,s.operations?.jobs||[],entries)
  const handover=fx.area==='handover'
  const work=fx.area==='inbox'||fx.scope==='mine'||fx.scope==='other'||fx.scope==='all'&&tasks.length&&fx.area!=='alerts'
  const jobs=new Map((s.operations?.jobs||[]).map(j=>[j.id,evidence(s,j.id)]))
  const areas=fx.area==='alerts',register=fx.scope==='all'&&(!work||areas||handover)
  const actual=[]
  if(register)for(const [job,e] of jobs)for(const v of e.visits){
    for(const lot of v.lots){
      const decision=e.decisions.find(x=>x.token===v.token&&x.lot===lot)
      const failed=e.readings.some(x=>x.token===v.token&&x.lot===lot&&x.pass===false)
      if(areas&&!failed&&(!decision||decision.action==='accept'))continue
      if(handover){
        for(const [index,c] of (v.wip_checks||[]).entries())if(c.lot===lot)actual.push({job,lot,token:v.token,key:JSON.stringify(['handover',job,lot,v.token,index,c.reference]),title:v.step+'　#'+v.token,object:c.reference,person:v.employee,phase:c.phase})
        continue
      }
      actual.push({job,lot,token:v.token,key:JSON.stringify([job,lot,v.token]),title:v.step+'　#'+v.token,object:v.machine,person:v.employee,decision,failed})
    }
  }
  const source=register?actual.reverse():fx.scope==='orders'?orders:tasks.filter(x=>fx.scope==='all'||x.roles.includes(role)===(fx.scope==='mine'))
  const query=fx.query.trim().toLowerCase()
  const rows=source.filter(x=>(!fx.onlyDecisions||!register||x.decision)&&(!query||(/^#\d+$/.test(query)?x.token===Number(query.slice(1)):[x.title,x.job,x.lot,x.object,x.uid,x.person].join(' ').toLowerCase().includes(query))))
  if(register&&!fx.initialized&&rows.length&&!query&&jobs.size===1&&!fx.key){fx.key=rows[0].key;fx.initialized=true}
  const selected=fx.key?rows.find(x=>x.key===fx.key):rows.length===1?rows[0]:null
  if(selected&&!fx.key)fx.key=selected.key
  const j=selected?.job&&jobs.get(selected.job)?.job,lot=selected?.lot
  const e=j?evidence(s,j.id,lot):null,visits=e?.visits||[],token=fx.token??selected?.token
  const v=visits.find(x=>x.token===token),readings=e?.readings?.filter(x=>x.token===token)||[],reading=readings.at(-1)
  const geometry=floorPlan(s.model).layout.machines
  const machine=x=>equipmentArt(x.version===s.model.version?geometry.find(m=>m.asset===x.machine)?.shape:null)
  const decisions=e?.decisions||[],roleName=registry.roles[role].name
  const intro=head(areas?'异常中心':fx.area==='inbox'?'岗位待办':'制造工作台',`<small>${esc(s.model.name)}　/　试制 ${stamp(s.time_ms)}</small>`)
  const controls=handover?'':`<div class="ledger-tabs">${Object.entries(scope).map(([k,l])=>choice('fx-scope',k,l,fx.scope)).join('')}${register?choice('decision-filter',1,'质量决定 '+actual.filter(x=>x.decision).length,Number(!!fx.onlyDecisions)):''}</div>`
  const body=rows.map(x=>row([btn('fx-row',x.key,esc(fx.scope==='orders'?x.title+'　'+x.lot:x.title),'entry',`data-fx-job="${esc(x.job)}" aria-pressed="${selected===x}"`),esc([x.job,x.lot].filter(Boolean).join(' / ')||x.object),esc([x.object,x.uid||orders.find(o=>o.job===x.job&&o.lot===x.lot)?.uid].filter(Boolean).join(' / ')||'—'),esc(x.person||x.roles?.map(k=>registry.roles[k].name).join('、')||'—'),esc(handover?x.phase:x.decision?label[x.decision.action]||x.decision.action:x.failed?'超差':x.token?'派工 #'+x.token:'—')],selected===x))
  const ledger=`<section class="ledger">${head(handover?'在制交接记录':register?'工单档案':fx.scope==='orders'?'工单记录':'试制岗位提示',controls,2)}${body.length?table(['工序 / 派工','工单 / 批次','关联对象','岗位人员','记录'],body,'register'):note('当前范围没有匹配记录，不代表现场没有待办。')}</section>`
  const stations=visits.map(x=>{
    const rework=decisions.some(d=>d.token===x.token&&d.action==='rework')
    return choice('fx-token',x.token,machine(x)+`<b>${icon(rework?'TriangleAlert':'Route')}${esc(x.step)}</b><small>${esc(x.machine||'—')}　#${x.token}</small>`,token,'station'+(rework?' rework':''))
  }).join(icon('ArrowRight'))
  const pages=`<span data-fx-pages hidden>${btn('fx-scroll',-1,icon('ChevronLeft'),'ib','aria-label="前面的工序"')}${btn('fx-scroll',1,icon('ChevronRight'),'ib','aria-label="后面的工序"')}</span>`
  const route=`<section class="routing">${head('工单流程',`<small>${esc(j?.id)}　${esc(lot)}　${visits.length} 次访问</small>${pages}`,2)}<div class="stations fx-route">${stations||note('选择关联工单的记录后查看实际派工。')}</div><div class="decisions">${decisions.map(d=>choice('decision-token',d.token,esc('#'+d.seq+'　'+(label[d.action]||d.action)),token,d.action==='rework'?'rework':'')).join('')}</div></section>`
  const proof=`<section class="proof"><div class="ledger-tabs">${Object.entries(panels).map(([k,l])=>choice('fx-panel',k,l,fx.panel)).join('')}</div><div data-scroll="proof">${e&&(!token||v)?trace(e,v,fx.panel):note('未选中当前范围内的派工。')}</div></section>`
  const measurement=reading?`<section>${head(esc(reading.characteristic),esc(reading.pass?'合格':'超差'),2)}<strong>${esc(reading.value)} ${esc(reading.unit)}</strong><small>规格 ${esc(reading.lower)} – ${esc(reading.upper)}</small>${tolerance(reading)}${readings.map(m=>m.seq==null?note('未提供可定位的测量序号。'):btn('investigate',m.seq,esc(`#${m.seq}　${m.value} ${m.unit}　${m.reference}`),'listbtn')).join('')}</section>`:''
  const side=head('制造上下文','<small>试制快照</small>',2)+(selected?`${v?`<div class="blueprint">${machine(v)}<small>${esc(v.machine)} / 设备示意</small></div>`:''}${head(esc(v?.step||selected.title),v?'派工 #'+v.token:'',2)}${props([['工单',selected.job],['生产批',lot],['产品 / 工艺',j?[j.part,v?.recipe||j.recipe].join(' / '):null],['位置 / 设备',v?[...(v.path||[]),v.machine].join(' / '):null],['人员',v?.employee],['开工 – 结束',v?stamp(v.start_ms)+' – '+stamp(v.end_ms):null]])}${selected.uid?props([['绑定单件',selected.uid]]):''}${measurement}${selected.why?note(esc(selected.why)):''}${j?`<div class="context-actions">${action('fx-trace','查看完整追溯','Network','sub',JSON.stringify([j.id,lot||'']))}</div>`:''}`:note(fx.key?'原任务已不在当前结果，请重新选择。':'选择工单、批次或派工，查看制造上下文。'))
  const context=JSON.stringify({job:j?.id,lot,token:v?.token,asset:v?.machine})
  return `<div role="main" class="workspace workbench wb-report" data-dispatch-context="${esc(context)}">${rail(fx.area)}<article data-scroll="main">${intro}<section class="briefing">${head(esc(roleName)+' · 接班核对','<input type="search" data-fx-search placeholder="工单、批次、设备或 #派工" aria-label="筛选任务、工单或批次" value="'+esc(fx.query)+'">',2)}<small>试制提示不等于现场待办，切换岗位不会改变身份或权限。</small></section>${ledger}${route}${proof}<details><summary>岗位提示、开放流程与等待明细</summary>${details}</details></article><aside class="fx-info" data-scroll="side">${side}</aside></div>`
}
