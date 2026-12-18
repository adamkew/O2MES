import {esc} from './ui.js'
import './business-app.css'

export const fieldTypes={text:'文本',integer:'整数',positive:'正整数',part:'物料编码',asset:'资源编号',stock:'库存批号',wip:'同工单当前在制批号',serial:'同工单成品号',case:'同工单质量案号',document:'同工单已结单号'}
export const blockTypes={form:'单据表单',lines:'明细行',job:'工单信息',proofs:'制造实绩',history:'办理履历',query:'查询',list:'单据列表',actions:'操作按钮'}
export const linkTitle=(p,parts=[])=>p.kind==='receipt'?`成品累计入库 · ${p.source} · 同工单入库数达到工单数量，不等于可交付量`:p.kind==='consumption'?`逐批实耗 · ${p.recipe} / ${p.step} / ${p.source}（${parts.find(x=>x.id===p.source)?.unit||'需绑定本站物料'}）· 明细须有一列库存批号和一列正整数数量`:`${p.kind==='case'?'质量结案':p.kind==='standard'?'标准作业':'本站动作'} · ${p.source} / ${p.recipe==='-'?'结案':p.recipe+' / '+p.step+' / '+p.action+' v'+p.revision}`
export const fields=(a,scope)=>a.objects[0].fields.filter(f=>f.scope===scope)
const number=f=>['positive','integer'].includes(f.type)
const entry=(name,label,type='text',value='')=>`<label>${esc(label)}<input required name="${name}" ${number({type})?`type="number" step="1" min="${type==='positive'?1:-2147483648}" max="2147483647"`:'maxlength="100"'} value="${esc(value)}"></label>`
const cell=(p,f,i,v)=>entry(p+i,`${f.label} · ${fieldTypes[f.type]}`,f.type,v)
const cells=xs=>xs.map(x=>`<span>${esc(x.label)} <b>${esc(x.value)}</b></span>`).join('')
export const entryInputs=xs=>xs.map((f,i)=>cell('answer',f,i)).join('')
export const entryPayload=(root,xs)=>xs.map((f,i)=>{
  const el=root.querySelector(`[name="answer${i}"]`)
  return number(f)?el.valueAsNumber:el.value.trim()
})
const related=r=>`${r.source} v${r.revision} · ${r.origin} → ${r.terminal}`
const proof=p=>p.kind==='receipt'?p.receipts.map(r=>`<small>#${r.seq} ${r.time_ms} ms · 成品入库 ${esc(`${r.part} / ${r.lot} × ${r.qty} ${r.unit} → ${r.bin}`)}</small>`).join(''):p.receipts?p.receipts.map(r=>`<small>#${r.seq} ${r.time_ms} ms · ${esc(p.step+' / '+p.source+' / '+r.lot+' × '+r.qty+' '+r.unit+' · '+r.reference+' / '+r.wip)} · 派工 #${r.token}</small>`).join(''):`<small>#${p.seq}　${esc(linkTitle(p))} · ${esc(p.actor)} / ${esc(p.reference||p.wip)}</small>`
export function lineInputs(a,i,values=[]){
  return `<fieldset data-app-row><legend>明细 ${i+1}</legend>${fields(a,'line').map((f,j)=>cell(`l${i}_`,f,j,values[j])).join('')}</fieldset>`
}
export function objectInputs(a,values=[]){
  return entry('document','单据号','text',values[0])+entry('job','关联工单','text',values[1])+fields(a,'header').map((f,i)=>cell('h',f,i,values[i+2])).join('')+
    (a.relations||[]).map(r=>`<small>${esc(r.id+' 须引用 '+related(r))}</small>`).join('')
}
export const lineButtons='<button type="button" class="btn" data-app-add>＋ 明细</button> <button type="button" class="btn" data-app-pop>删除末行</button>'
export function bindLines(root,a){
  const add=root.querySelector('[data-app-add]'),pop=root.querySelector('[data-app-pop]')
  if(!add||!fields(a,'line').length)return
  const rows=()=>root.querySelectorAll('[data-app-row]')
  const refresh=()=>{add.disabled=rows().length>=32;pop.disabled=rows().length<2}
  add.onclick=()=>{add.insertAdjacentHTML('beforebegin',lineInputs(a,rows().length));refresh()}
  pop.onclick=()=>{const xs=rows();xs[xs.length-1].remove();refresh()}
  refresh()
}
export function payload(root,a){
  const read=(k,f)=>{const el=root.querySelector(`[name="${k}"]`);return number(f)?el.valueAsNumber:el.value.trim()}
  const rows=[...root.querySelectorAll('[data-app-row]')]
  return [root.querySelector('[name=job]').value.trim(),rows.length,...fields(a,'header').map((f,i)=>read('h'+i,f)),
    ...rows.flatMap((_,i)=>fields(a,'line').map((f,j)=>read(`l${i}_${j}`,f)))]
}

// Preview and Operations share one ordered block renderer. It is not a
// template interpreter: field names never become selectors or HTML.
export function businessPage({app:a,page,doc,offers=[],docs=[],jobs=[],parts=[],preview=false,readonly=false,asOf=false}){
  const current=doc&&jobs.find(j=>j.id===doc.job)
  const closure=doc?.closed||readonly
  const lines=fields(a,'line')
  function content(kind){
    switch(kind){
      case 'form':return doc?`<b>${esc(doc.id+' · '+doc.job+' · '+doc.state)}</b>${cells(doc.header)}`+
        (doc.related||[]).map(r=>`<small>${esc(`${related(r)} · ${r.document} · #${r.seq} ${r.actor} / ${r.reference}`)}</small>`).join('')+
        cells((asOf?offers[0]:doc.history.at(-1))?.results||[]):objectInputs(a)
      case 'lines':return doc?doc.lines.map((r,i)=>`<div class="ba-row"><b>#${i+1}</b>${cells(r.cells)}</div>`).join('')||'无明细':lines.length?lineInputs(a,0)+lineButtons:'未定义明细列'
      case 'query':if(asOf)return '时点预览不查询其他单据';return '<input type="search" data-app-query placeholder="按单号、工单、内容、状态查询" aria-label="查询业务单据">'
      case 'list':if(asOf)return esc(doc.id);return docs.map(d=>`<small data-app-record>${esc(d.id+' · '+d.job+' · '+d.state)} ${cells(d.header)}</small>`).join('')||'暂无单据'
      case 'job':if(asOf)return esc(doc.job);return current?esc(`当前汇总 · ${current.id} · ${current.part} × ${current.qty} · 已入库 ${current.good} · 净可交 ${current.deliverable_qty}`):'按关联工单核实生产信息'
      case 'history':return doc?.history.map(h=>`<small>#${h.seq} ${esc(`${h.from} → ${h.to} · ${h.actor} / ${h.reference} · ${h.note}`)}${cells(h.entries||[])}${cells(h.results||[])}</small>`).join('')||'尚无办理记录'
      case 'proofs':{
        const records=[...(doc?.history||[]),...offers].flatMap(h=>h.proofs||[]).map(proof).join('')
        const missing=offers.flatMap(o=>(a.edges.find(e=>e.id===o.id)?.links||[])
          .filter(link=>!o.proofs?.some(p=>Object.keys(link).every(k=>p[k]===link[k]))))
        return records+missing.map(p=>`<small>${doc?'待取得':'提交时核对'}：${esc(linkTitle(p,parts))}</small>`).join('')||'暂无制造实绩依赖'
      }
      case 'actions':return closure?(asOf?cells(offers[0]?.entries||[]):'')+(offers.filter(o=>o.blocked).map(o=>`<small>${esc(o.label+' · '+o.blocked)}</small>`).join('')||'只读记录'):offers.map((o,i)=>`<button type="button" class="btn" data-app-choice="${i}" ${preview||o.blocked?'disabled':''}>${esc(o.label+' → '+o.to)}</button>${o.blocked?`<small>${esc(o.blocked)}</small>`:''}${preview?entryInputs(a.tasks.find(t=>t.id===o.task)?.entries||[]):''}`).join('')+
        (preview?'':'<label>办理资源<select name="actor" required></select></label><div data-app-entries></div>'+entry('note','办理说明')+entry('ref','唯一凭据'))
    }
  }
  return `<section class="ba-page ${page.layout==='columns'?'ba-columns':''}">${page.blocks.map(b=>`<div data-app-block="${b.kind}"><strong>${esc(b.label)}</strong>${content(b.kind)}</div>`).join('')}</section>`
}
export function bindPage(root,a){
  bindLines(root,a)
  const q=root.querySelector('[data-app-query]')
  if(q)q.oninput=()=>{for(const item of root.querySelectorAll('[data-app-record]'))item.hidden=!item.textContent.toLowerCase().includes(q.value.trim().toLowerCase())}
}
export function documentAction(run,arg,modal,command){
  const [kind,index,role]=arg.split('/'),x=run.status.execution,doc=kind==='start'?null:x.documents[+index]
  const initial=kind==='start'?x.app_starts[+index]:null
  const app=run.model.businessApps.find(a=>a.id===(doc||initial)?.application)
  if(!app)return modal('单据已更新','请重新核对当前记录。')
  const offers=(initial?[initial]:doc.actions).filter(t=>t.role===role)
  const page=doc?.page||app.pages.find(p=>p.id===app.states.find(n=>n.id===initial.from).page)
  const readonly=kind==='view'||doc?.closed||!offers.some(t=>!t.blocked)
  let selected
  const form=modal(`${doc?.title||app.title} v${doc?.revision||app.revision} · ${page.title}`,businessPage({app,page,doc,offers,docs:x.documents.filter(d=>d.application===app.id),jobs:run.status.operations.jobs,parts:run.model.parts,readonly}),
    readonly?null:'确认办理',d=>{
      if(!selected||readonly)return
      command(['app-step',app.id,app.revision,doc?.id||d.document.trim(),doc?.prior||'-',selected.id,d.actor,role,d.ref.trim(),d.note.trim(),...(doc?entryPayload(form,selected.entries):payload(form,app))])
    },true)
  bindPage(form,app)
  if(readonly)return
  const buttons=[...form.querySelectorAll('[data-app-choice]')],save=form.querySelector('[type=submit]')
  save.disabled=true
  for(const b of buttons)b.onclick=()=>{
    const next=offers[+b.dataset.appChoice]
    if(next!==selected)form.querySelector('[data-app-entries]').innerHTML=entryInputs(next.entries)
    selected=next
    for(const x of buttons)x.setAttribute('aria-pressed',String(b===x))
    form.elements.actor.replaceChildren(...selected.actors.map(x=>new Option(x,x)))
    save.textContent='确认'+selected.label;save.disabled=false
  }
  const enabled=buttons.filter(b=>!b.disabled)
  if(enabled.length===1)enabled[0].click()
}
