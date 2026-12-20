import {esc} from './ui.js'
import {labels} from './actions.js'

export const assuranceActions=new Set(['open-quality','investigate-quality','review-quality','execute-quality','reopen-quality','verify-quality',
  'open-capa','amend-capa','plan-capa-task','review-capa','complete-capa-task','verify-capa',
  'open-calibration','record-calibration','review-calibration','ack-instruction'])
const phases={investigation:'调查',review:'待独立复核',implementation:'执行处置',closed:'已结案',planning:'制定措施',
  executing:'执行措施',observing:'效果观察',open:'待办理',approved:'已批准',rejected:'已拒绝'}
export function assuranceView(r,live,ctrl,table,area){
  const p=r.operations?.assurance
  if(!p)return ''
  const visible=x=>!area||x===area
  const tasks=p.tasks.filter(x=>visible(x.area))
  const buttons=[...new Set(tasks.map(t=>t.command))]
  const section=(name,headers,rows)=>`<article><h3>${esc(name)}</h3>${table(headers,rows)}</article>`
  let html=live?`<div class="fac-actions">${buttons.map(k=>ctrl('ops-task',labels[k],k)).join('')}</div>`:''
  if(visible('quality')){
    html+=section('质量问题审理',['问题 / 对象','状态','原因 / 根因','处置','实际证据','最新凭据'],p.issues.map(q=>[
      `${q.id} / ${q.target}`,phases[q.phase],`${q.reason} / ${q.root_cause}`,q.disposition,q.evidence,q.prior]))
    html+=section('CAPA',['编号 / 源问题','状态','纠正预防任务','期限','效果观察截止','最新凭据'],p.capas.map(c=>[
      `${c.id} / ${c.issue}`,phases[c.phase],c.tasks.map(t=>`${t.id} · ${t.owner} · ${t.phase} · ${t.evidence}`).join('；'),
      c.due,c.observe_until||'待执行',c.prior]))
    html+=section('SPC 个体值图',['控制图 / 版次','下限 / 中心 / 上限','实际点数','报警与审理','控制限验证依据'],p.charts.map(c=>[
      `${c.id} / R${c.revision}`,`${c.lower} / ${c.center} / ${c.upper} ${c.unit}`,c.points.length,
      c.signals.map(s=>`${s.rule} → ${s.issue}`).join('；')||'无报警',c.baseline]))
  }
  if(visible('maintenance')){
    html+=section('预防性维护',['计划 / 设备','累计运行 ms / 次数','到期触发'],p.maintenance_plans.map(x=>[
      `${x.id} / ${x.machine}`,`${x.totals.runtime} / ${x.totals.cycles}`,x.due.join('、')||'未到期']))
    html+=section('保养工单',['工单','计划 / 版次','状态','触发条件','验收依据'],p.preventive.map(x=>[
      x.id,`${x.plan} / R${x.revision}`,phases[x.phase],x.triggers.join('、'),x.evidence||'待独立验收']))
    html+=section('计量校准',['校准记录 / 器具','状态','校准前 / 后示值','有效截止','最新凭据'],p.calibrations.map(x=>[
      `${x.id} / ${x.gauge}`,phases[x.phase],x.readings.map(m=>`${m.id}: ${m.found} / ${m.left} ${m.unit} · ${m.standard}`).join('；'),x.until||'尚未批准',x.prior]))
  }
  if(visible('production'))html+=section('受控作业指导',['派工','文件 / 版次','步骤','执行人','凭据'],p.instruction_receipts.map(x=>[
    x.token,`${x.instruction} / R${x.revision}`,`${x.step} · ${x.text}`,x.worker,x.reference]))
  return `<section class="assurance" data-standard="${esc(p.standard.id)}">${html}</section>`
}

export function assuranceArguments(task,values,actor){
  if(!task.actors.includes(actor))throw new Error('办理人不在当前任务资格范围内')
  return [task.command,...task.arguments.map((v,i)=>v==='@actor'?actor:typeof v!=='object'?v:
    v.type==='number'?Number(values['a'+i]):v.type==='choice'?v.options[Number(values['a'+i])]:values['a'+i].trim())]
}
export function assuranceAction(key,r,{modal,command}){
  const tasks=(r.operations?.assurance?.tasks||[]).filter(x=>x.command===key)
  if(!tasks.length)return modal(labels[key],'当前没有符合办理条件的任务。')
  const options=(xs)=>xs.map((x,i)=>`<option value="${i}">${esc(x)}</option>`).join('')
  const render=task=>{
    const fields=task.arguments.map((v,i)=>{
      if(typeof v!=='object')return ''
      const input=v.type==='choice'?`<select name="a${i}" required>${options(v.options)}</select>`:
        `<input name="a${i}" required ${v.type==='number'?`type="number" step="1" min="${v.min}" max="${v.max}"`:'maxlength="100"'}>`
      return `<label>${esc(v.label)}${input}</label>`
    }).join('')
    return modal(task.title,fields+`<label>办理人工号<select name="actor" required>${options(task.actors)}</select></label>`,
      '提交并复核',d=>command(assuranceArguments(task,d,task.actors[+d.actor])))
  }
  if(tasks.length===1)return render(tasks[0])
  return modal(labels[key],`<label>待办对象<select name="task">${options(tasks.map(t=>t.title))}</select></label>`,
    '办理所选任务',d=>render(tasks[+d.task]))
}
