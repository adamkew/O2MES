import {esc,table} from './ui.js'
import {jobPhase} from './operations.js'
import {runLabel} from './execution.js'
import {explain} from './engineering.js'
import {dispatchOwner} from './order-flow.js'
import registry from '../adapters/operations.json' with {type:'json'}
import {evidence} from './workbench-model.js'
import {unitOutcome} from './unit-history.js'
import {fusion} from './fusion.js'
import {dispatchDesk} from './workspaces/execution.js'
import {studyPage} from './workspaces/analysis.js'

const {roles,actions}=registry
export const option=(id,label,selected)=>`<option value="${esc(id)}" ${id===selected?'selected':''}>${esc(label)}</option>`
const block=(title,headers,rows)=>`<h3>${title}</h3>${table(headers,rows)}`
const join=xs=>xs.filter(Boolean).join(' / ')||'未记录'
const disposition={rework:'返工',accept:'接收',reject:'拒收',scrap:'报废'}
const resourceState={available:'可用',busy:'占用',offline:'离线','off-shift':'未开班',unqualified:'资格无效'}

// These are role hints, not an executable command list. No actor is impersonated.
function tasks(r,role){
  const rows=[],spec=roles[role],flow=r.operations?.fulfillment
  const add=(title,object,why,job='',lot='',token=null)=>rows.push({title,object,why,job,lot,token,role})
  const hint=(command,object,why,job,lot)=>{
    if(spec.commands.includes(command))add(actions[command].label,object,why,job,lot)
  }
  for(const a of r.operations?.assurance?.tasks||[])hint(a.command,a.title,a.actors.join('、')||'等待符合资格的人员')
  for(const d of r.execution?.documents||[])for(const action of d.actions)
    if(action.role===role)add(action.label,join([d.id,d.job]),action.blocked||d.state,d.job)
  for(const t of r.execution?.app_starts||[])if(t.role===role)add(t.label,t.application,t.blocked||t.task)
  for(const t of r.runs)if(dispatchOwner(r,t)===role)for(const lot of t.members){
    const w=r.wip.find(x=>x.id===lot)
    add((w?.step||t.step)+' #'+t.token,lot,join([t.machine,t.worker]),w?.order,lot,t.token)
  }
  if(flow){
    for(const w of r.wip){
      const object=join([w.order,w.id,w.step])
      if(w.reason==='rework-review')hint('authorize-rework',object,'核对本次是否需要追加用料',w.order,w.id)
      if(w.phase==='awaiting-stock')hint('receive-output',object,`待实点 ${w.qty}，核对条码与库位`,w.order,w.id)
    }
    for(const x of flow.incoming)if(x.state==='pending'){
      if(x.readings.length<x.samples*(r.model.operations[0].incomingPlans.find(p=>p.part===x.part)?.checks.length||0))
        hint('inspect-material',x.id,'核对来料抽样与实测')
      else hint('release-material',x.id,'来料独立处置，核对实测及凭据')
    }
    for(const x of flow.rework){
      if(x.state==='reserved')hint('deliver-rework',join([x.job,x.wip]),x.prior,x.job,x.wip)
      if(x.state==='delivered')hint('consume-rework',join([x.job,x.wip]),x.prior,x.job,x.wip)
    }
    const jobs=new Map(r.operations.jobs.map(j=>[j.id,j]))
    for(const x of flow.jobs){
      const j=jobs.get(x.id)
      if(!j)continue
      if(j.phase==='scheduled'){
        if(!x.admitted)hint('authorize-job',x.id,x.admission_gaps.join('；')||'核对配置与物料',x.id)
        if(x.ready_to_release)hint('release-job',x.id,'已满足投放条件',x.id)
      }else if(!['completed','cancelled','short_closed'].includes(j.phase)&&!x.reconciliation_gaps.length)
        hint('reconcile-job',x.id,'核对实收与来源账',x.id)
    }
  }
  return rows
}
function roleView(r,state,live){
  const role=state.role
  const heading=`<div class="wb-actions"><label>岗位视角<select data-pick="role">${Object.entries(roles).map(([k,v])=>option(k,v.name,role)).join('')}</select></label>
    </div>
    <p>${live?'仅查看提示，生产办理请登录独立岗位终端。':'当前是试制数据，不是现场任务。'}切换岗位不会改变身份或权限。</p>`
  if(role==='manager'){
    const d=r.operations?.delivery
    return (state.professional?'':heading)+'<h3>全厂交付概览</h3><p>'+(d?`有效原单 ${esc(d.commitments)}　净可交达标 ${esc(d.covered)}　待投放 ${esc(d.waiting)}`:'尚无交付数据')+'</p>'
  }
  const entries=Object.keys(roles).flatMap(key=>tasks(r,key))
  const detail=`${block('岗位提示（全厂）',['事项','对象','需核对'],entries.filter(x=>x.role===role).map(x=>[x.title,x.object,x.why]))}
    ${block('开放流程（全厂）',['流程','工单 / 批次','当前节点','所需技能'],(r.execution?.workflows||[]).filter(w=>w.state==='open').map(w=>{
      const node=w.stages[w.position-1]
      return [w.workflow,join([w.job,w.lot]),node.id,w.active_skill||node.skill]
    }))}
    ${block('在制与等待',['工单','批次','工序','状态 / 原因'],r.wip.map(w=>[w.order,w.id,w.step,({'rework-review':'待返工用料复核','rework-delivery':'待追加配送',warehouse:'待实点入库',prepare:'待备料',delivery:'待送达'})[w.reason]||runLabel[w.phase]||explain(w)]))}`
  return state.professional?dispatchDesk(r,state,entries,detail):fusion(r,state,entries,live,detail)
}
function monitor(r){
  const caps=r.operations?.capabilities||[]
  return block('活动派工',['派工号','工序','批次','设备','人员','状态'],r.runs.map(t=>[t.token,t.step,t.members.join('、'),t.machine||'—',t.worker||'—',runLabel[t.state]||t.state]))+
    block('资源状态',['车间 / 产线 / 工位','资源','能力','状态'],caps.map(x=>[join(x.path||[]),x.resource,x.pool,resourceState[x.status]||x.status]))+
    block('停用资源',['资源','原因'],r.offline.map(([id,reason])=>[id,reason]))
}
function units(r,task,job,lot){
  if(!r.unit_executions?.length&&!r.model.unitInstances?.length)return ''
  const visits=r.unit_executions.filter(u=>(!job||u.job===job)&&(!lot||u.lot===lot))
  const busy=r.wip.filter(x=>x.unit_visit&&(!job||x.order===job)&&(!lot||x.id===lot))
  return block(`制造单元 / ${busy.length} 批占用`,['准入号','工单 / 批次','实例','调用','派工次数','状态'],visits.map(u=>[
    '#'+u.id,join([u.job,u.lot]),u.instance,u.call,u.assignments.length,unitOutcome[u.outcome]]))+
    (task?task('unit-history','单元执行履历'):'')
}
function history(r,state,task){
  const e=evidence(r,state.job,state.lot),j=e.job
  if(!e.jobs.length)return units(r,task)||'<p role="status">当前快照没有工单。试制和现场记录分别保存。</p>'
  if(j&&state.job==null)state.job=j.id
  const jobPick=`<label>工单<select data-pick="job">${j?'':option('','请选择工单','')}${e.jobs.map(x=>option(x.id,x.id+' / '+x.part,j?.id)).join('')}</select></label>`
  if(!j)return jobPick+'<p role="status">所选工单不在当前快照，请重新选择。</p>'
  const controls=`<div class="wb-actions">${jobPick}<label>生产批次<select data-pick="lot">${e.visits?'':'<option disabled selected>批次已变化</option>'}${option('','全部批次',state.lot)}${e.lots.map(x=>option(x,j.id+' / '+x,state.lot)).join('')}</select></label></div>`
  if(!e.visits)return controls+'<p role="status">未找到原批次，请重新选择。</p>'
  const binding=join([j.recipe,j.version&&'v'+j.version,j.release&&'R'+j.release])
  const detail=`<h3>工单 ${esc(j.id)}　${esc(jobPhase(j))}</h3><p>工单绑定 ${esc(binding)}　计划 ${esc(j.qty)} ${esc(j.unit)}${j.fulfillment?'　整单实收 '+esc(j.fulfillment.receipts.reduce((sum,x)=>sum+x.qty,0))+' / '+esc(j.qty):''}</p>`+
    units(r,task,j.id,state.lot)+block('实际派工',['派工号','生产批','工序','实际位置','设备','人员'],e.visits.map(x=>[x.token,x.lots.join('、'),x.step,join(x.path||[]),x.machine||'—',x.employee||'—']))+
    block('检验实测',['生产批','特性','实测','当时限值','判定','凭据'],e.readings.map(x=>[x.lot,x.characteristic,x.value+' '+x.unit,x.lower+'–'+x.upper,x.pass?'合格':'不合格',x.reference]))+
    block('处置依据',['生产批','结果','原因','凭据'],e.decisions.map(x=>[x.lot,disposition[x.action]||x.action,x.reason,x.reference]))+
    block('返工用料复核',['生产批','工序','批准 / 实耗','原因','凭据'],e.rework.map(x=>[x.wip,x.step,x.qty+' / '+x.consumed,x.reason,x.reference]))+
    block('单件与程序核验',['生产批','实物号','工序','凭据'],e.proofs.map(x=>[x.lot,x.uid||'—',x.step,x.reference]))+
    block('实耗谱系',['工序','生产批','实物号','来源批','数量','凭据'],e.materials.map(x=>[x.step,x.wip,x.uid||'—',x.lot,x.qty+' '+x.unit,x.reference||'—']))+
    block('实点入库',['生产批','库存批','实收','库位','条码','凭据'],e.receipts.map(x=>[x.source,x.lot,x.qty,x.bin,x.codes.join('、'),x.reference]))+
    block('整单关闭记录（非 ERP 回执）',['工单','实收','复核人','凭据'],e.closures.map(x=>[x.job,x.received,x.employee,x.reference]))
  return state.professional?studyPage(r,state,controls,detail):controls+detail
}
function standards(model,task){
  const org=model.operations[0],adoptions=org?.standardAdoptions||[]
  const rows=[...(org?.fulfillmentStandards||[]),...(org?.assuranceStandards||[])].map(s=>[s.id,org.id,'工厂'])
  for(const route of model.recipes)for(const step of route.steps)
    for(const s of [...step.kitStandards,...step.stationStandards,...step.firstStandards])
      rows.push([s.id,join([route.id,step.id]),s.point||'工序'])
  return `<div class="wb-actions">${task('standard-work','标准库与作业设计')}${task('enterprise-governance','企业标准与工程变更')}${task('releases','核对发布条件')}</div>
    <p>这里只展示草稿引用。是否已在现场生效，请查采用回执和发布记录。</p>`+
    block('制造标准',['标准','使用范围','交接点 / 层级'],rows)+
    block('企业标准映射',['标准','版次','逻辑对象','本地对象'],adoptions.flatMap(s=>s.bindings.map(b=>[s.id,s.revision,b.logical,b.local])))
}
export function report(state,run,live,task,partial=false){
  const r={...run.status,model:run.model,events:run.events}
  if(state.tab==='roles')return roleView(r,state,live)
  if(state.tab==='runtime')return units(r,partial?null:task)+monitor(r)
  if(state.tab==='history')return history(r,state,partial?null:task)
  if(state.tab==='standards')return standards(run.model,task)
  return `<div class="wb-actions">${task('validation','验证实验')}${task('scenario','编辑完整场景')}${task('mode','预演草稿','sim',true)}${task('mode','历史回放','history')}${task('shadow','影子 MES 验证')}</div>
    <h3>内核预演结果</h3><p>${esc(r.time_ms)} ms　事件 #${esc(r.seq)}　已核验派工 ${esc(r.verification?.checked??'未记录')}　${r.fulfilled?'已结清':'未结清'}</p>`+
    block('工单进度',['工单','产品','计划数量','状态'],(r.operations?.jobs||[]).map(j=>[j.id,j.part,j.qty+' '+j.unit,jobPhase(j)]))+
    block('最近 20 条事件',['序号','时刻（ms）','事件','对象与结果'],run.events.slice(-20).reverse().map(e=>[e.seq,e.time_ms,e.event[0],e.event.slice(1).join(' / ')]))
}
