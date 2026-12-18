'use strict'
// The token stays in memory. An unfinished intent survives a reload and is
// namespaced by site, project and login. No new ID until the outcome is known.
const el = id => document.getElementById(id)
const roles = {auditor:'审计员', edge:'设备', erp:'ERP'}
let secret, session, revision, pending, storageKey, area, section, busy=false, cards=[], scans=[], stopped=false
const dialog = document.querySelector('dialog')
const text = (tag, value) => {
  const element=document.createElement(tag)
  element.textContent=value
  return element
}
function note(value, error=false) {
  el('message').textContent=value
  el('message').hidden=!value
  el('message').classList.toggle('error',error)
}
async function api(path, body) {
  const headers = {Authorization:'Bearer '+secret,'Content-Type':'application/json'}
  const response = await fetch(path,{headers,method:body?'POST':'GET',body:JSON.stringify(body),
    signal:AbortSignal.timeout(15000),redirect:'error'})
  const result = await response.json()
  if (!response.ok && result.state!=='rejected') {
    const error = new Error(response.status===401?'登录令牌无效，请重新登录。':result.error)
    error.status=response.status
    throw error
  }
  return result
}
async function run(fn) {
  if (busy) return
  busy=true
  try { await fn() }
  catch(error) {
    note((error.status?error.message:'未能完成操作，请检查网络与终端存储。')+
      (pending?' 上次操作未确认，请核对回执。':''),true)
    stopped=true
  } finally {
    busy=false
    if (storageKey) pump()
  }
}
function pump() {
  drawQueue()
  if (!busy && !pending && !stopped && scans.length && revision) {
    const head=scans[0]
    run(()=>submit('/scan',head,'扫码 '+head.barcode))
  }
}
function saveScans(next) {
  if (next.length) localStorage.setItem(storageKey+'.scans',JSON.stringify(next))
  else localStorage.removeItem(storageKey+'.scans')
  scans=next
  drawQueue()
}
function drawQueue() {
  el('queue').hidden=!scans.length
  el('queue').textContent='暂存 '+scans.length+' 条，下一条 '+(scans[0]?.barcode||'')
  el('drain').hidden=!scans.length || !stopped || !!pending || busy
}
function receipt(value,error) {
  const list=el('receipts').querySelector('ol')
  el('receipts').hidden=false
  const item=text('li',value)
  item.classList.toggle('error',error)
  list.prepend(item)
  if (list.children.length>10) list.lastElementChild.remove()
}
function showPending() {
  el('pending').hidden=!pending
  el('scan').hidden=!revision || !session.commands.some(k=>['receive','release-job','report','reading','measure','scan-material'].includes(k))
  if (pending) {
    const {body,label}=pending
    el('pending').querySelector('p').textContent=label+' · R'+body.revision+' · '+body.id+'\n'+
      (body.barcode || body.command.join(' · '))
  }
}
async function check(resend=false) {
  if (!pending) return
  let result
  const {path,body,label}=pending
  try { result=await api('/receipt?id='+encodeURIComponent(body.id)) }
  catch (e) { if (e.status!==404) throw e }
  if (resend && (!result || result.state==='queued')) result=await api(path,body)
  if (!result || result.state==='queued') {
    note(result?'请求已入队，正在等待生产端确认。':'未查到回执，可按原请求重试。')
    return
  }
  await finish(result,label)
}
async function finish(result,label) {
  if (!['applied','rejected'].includes(result.state)) return
  stopped=result.state!=='applied'
  const receiptText=pending.receiptText
  const scan=pending.path==='/scan'
  localStorage.removeItem(storageKey)
  pending=null
  showPending()
  const r=result.result || result
  const message=stopped?label+'未执行 · '+r.error:(receiptText||label+'已确认')+' · 事件 '+r.first+' – '+r.last
  if (scan) receipt(message,stopped)
  note(message,stopped)
  await refresh()
}
async function submit(path, data, label, receiptText) {
  if (pending || !revision) return
  const original=localStorage.getItem(storageKey)
  if (original) {
    pending=JSON.parse(original)
    showPending()
    draw()
    return note('另一个窗口已有未决操作，请先核对。',true)
  }
  const body={revision,id:crypto.randomUUID(),...data}
  const intent={path,body,label,receiptText}
  localStorage.setItem(storageKey,JSON.stringify(intent))
  pending=intent
  // Persist the original request ID before removing the queue head.
  if (scans[0]?.id===body.id) saveScans(scans.slice(1))
  showPending()
  draw()
  note('正在提交…')
  try {
    const result=await api(path,body)
    if (result.state==='queued') return note('请求已入队，等待生产端确认。')
    await finish(result,label)
  } catch(e) {
    // A local policy/format refusal happened before enqueue. Network errors,
    // timeouts and conflicting IDs must stay pending for reconciliation.
    if (pending && [400,403,413,415].includes(e.status)) {
      if (path==='/scan') receipt(label+'未执行 · '+e.message,true)
      localStorage.removeItem(storageKey)
      pending=null
      showPending()
      draw()
    }
    throw e
  }
}
let offset=0
const elapsed=c=>c?.deadline&&c.deadline<=performance.now()+offset
function form(card, action) {
  if(elapsed(card))return note('回执已到期，请刷新并联系调度核实。',true)
  dialog.dataset.deadline=card.deadline||''
  dialog.querySelector('footer button:last-child').disabled=false
  if (busy || pending) return
  dialog.querySelector('footer button:last-child').dataset.tone=action.tone
  el('name').textContent=action.label
  el('detail').textContent=card.title+'\n'+card.detail
  el('fields').replaceChildren()
  const fieldValue=arg=>{
    if (typeof arg!=='object') return ()=>arg
    const label=text('label',arg.label)
    const input=document.createElement(arg.options?'select':'input')
    input.required=true
    if (arg.options) {
      const opts=Array.isArray(arg.options)?arg.options.map(x=>[x,x]):Object.entries(arg.options)
      if(action.command[0]==='verify-repair')input.add(new Option('请选择验收结论',''))
      for (const [key,title] of opts) input.add(new Option(title,key))
    } else if (arg.datetime) input.type='datetime-local'
    else if ('min' in arg) {
      input.type='number'
      input.min=arg.min
      input.max=arg.max
      input.step='1'
    } else input.maxLength=96
    label.append(input)
    if (arg.leading) el('fields').prepend(label)
    else el('fields').append(label)
    return ()=>arg.datetime?new Date(input.value).getTime():input.type==='number'?input.valueAsNumber:input.value.trim()
  }
  const args=action.command.map(fieldValue),width=action.lineWidth
  let lines=1
  if(width){
    const add=text('button','增加明细'),remove=text('button','移除末行')
    add.type=remove.type='button';remove.disabled=true
    const fields=el('fields')
    const update=()=>{fields.append(add,remove);add.disabled=lines===32;remove.disabled=lines===1}
    add.onclick=()=>{args.push(...action.command.slice(-width).map(fieldValue));lines++;update()}
    remove.onclick=()=>{
      args.splice(-width);for(let i=0;i<width;i++)remove.previousElementSibling.previousElementSibling.remove()
      lines--;update()
    }
    update()
  }
  el('action').onsubmit=e=>{
    e.preventDefault()
    if(elapsed(card))return note('回执已到期，请刷新并联系调度核实。',true)
    const command=args.map(value=>value())
    if(width)command[11]=lines
    dialog.close()
    run(()=>submit('/commands',{command},action.label,action.receipt))
  }
  dialog.showModal()
}
function draw() {
  const nav=document.querySelector('nav')
  nav.replaceChildren()
  const areas=session.workspace?.areas||[]
  const tabs=el('areas')
  tabs.replaceChildren()
  tabs.hidden=!areas.length
  for(const item of areas){
    const button=text('button',item.name)
    button.dataset.area=item.id
    button.setAttribute('aria-current',item.id===area)
    button.onclick=()=>{area=item.id;section=undefined;draw()}
    tabs.append(button)
  }
  const visible=area?cards.filter(c=>c.area===area):cards
  const sections=[...new Set(visible.map(c=>c.section))]
  const order={检验:1,派工:2,工单:3,在制:4}
  if (['operator','inspector','edge'].includes(session.role)) {
    sections.sort((a,b)=>(order[a]||5)-(order[b]||5))
  }
  if (!sections.includes(section)) section=sections[0]
  for (const name of sections) {
    const group=visible.filter(c=>c.section===name)
    const actionable=group.filter(c=>c.actions.length).length
    const tab=text('button',name+' · '+(actionable?'可办 '+actionable:'只读')+' / '+group.length)
    tab.setAttribute('aria-current',name===section)
    tab.onclick=()=>{section=name;draw()}
    nav.append(tab)
  }
  const list=el('tasks')
  list.replaceChildren()
  if (!visible.length) list.append(text('p','当前没有待办任务。'))
  for (const card of visible.filter(c=>section===c.section)) {
    const item=document.createElement('article')
    const actions=document.createElement('div')
    actions.className='actions'
    item.append(text('h2',card.title),text('p',card.detail),actions)
    if(card.deadline)item.dataset.deadline=card.deadline
    for (const action of card.actions) {
      const button=text('button',action.label)
      button.className=action.tone
      button.dataset.command=action.command[0]
      button.disabled=!!pending
      button.onclick=()=>form(card,action)
      actions.append(button)
    }
    list.append(item)
  }
}
async function refresh() {
  const result=await api('/work')
  offset=result.server_ms-performance.now()
  revision=result.revision
  showPending()
  el('title').textContent=session.workspace?.title||result.name
  el('terminal').dataset.role=session.role
  el('terminal').dataset.revision=revision
  el('terminal').dataset.digest=result.manifest?.digest||''
  el('project').textContent=result.name+' / '+session.project+' · R'+revision+' · 事件 '+result.seq+' · 更新于 '+new Date().toLocaleTimeString()
  cards=result.cards
  if (!cards.some(c=>c.section===section&&c.actions.length) &&
      ['operator','inspector','edge'].includes(session.role)) section=undefined
  if (['auditor','planner'].includes(session.role)) {
    const s=await api('/metrics')
    el('metrics').textContent='待提交 '+(s.inbox.queued||0)+'　ERP 待确认 '+(s.outbox.queued||0)+
      '　重试 '+(s.inbox_retries+s.outbox_retries)+'　'+(s.outbox_error||s.inbox_error||'')
    el('sync').hidden=false
    if (session.role==='auditor') {
      const log=await api('/audit?after='+Math.max(0,s.last_audit-100))
      cards.unshift(...log.records.reverse().map(r=>({section:'审计',title:'#'+r.n+' · '+r.actor+' · '+r.action,
        detail:new Date(r.time_ms).toLocaleString()+' · '+r.outcome+'\n'+(r.request_id||'')+'\n'+(r.detail||''),actions:[]})))
    }
  }
  draw()
}
el('login').onsubmit=e=>{
  e.preventDefault()
  run(async()=>{
    secret=el('login').elements.token.value.trim()
    el('login').reset()
    session=await api('/session')
    const expected=new URLSearchParams(location.search).get('project')
    if (expected && expected!==session.project) {
      const actual=session.project
      secret=session=null
      return note('Studio 项目 '+expected+' 与终端绑定项目 '+actual+' 不一致，已阻止操作。',true)
    }
    const profile=session.workspace
    area=profile?.areas[0]?.id
    if (!profile && !roles[session.role]) return note('此账号未分配现场岗位。',true)
    storageKey='o2mes.pending.'+JSON.stringify([session.project,session.actor])
    pending=JSON.parse(localStorage.getItem(storageKey))
    const saved=JSON.parse(localStorage.getItem(storageKey+'.scans')||'[]')
    saveScans(saved.filter(scan=>scan.id!==pending?.body.id))
    stopped=!!scans.length
    el('account').textContent=(profile?.name||roles[session.role])+' · '+session.actor+
      (session.resource && session.resource!==session.actor?' / '+session.resource:'')
    el('login').hidden=true
    el('terminal').hidden=el('logout').hidden=false
    note('')
    showPending()
    if (pending) await check()
    await refresh()
  })
}
el('scan').onsubmit=e=>{
  e.preventDefault()
  const barcode=el('scan').elements.barcode.value.trim()
  if (!barcode || !revision) return note('请等待现场数据加载并核对条码。',true)
  try {
    // Pin revision and ID at capture time, even while /work is refreshing.
    saveScans([...scans,{barcode,revision,id:crypto.randomUUID()}])
    el('scan').reset()
    el('scan').elements.barcode.focus()
    pump()
  } catch { note('条码尚未暂存，请检查终端存储。',true) }
}
el('drain').onclick=()=>{stopped=false;pump()}
el('logout').onclick=()=>location.reload()
el('cancel').onclick=()=>dialog.close()
el('refresh').onclick=()=>run(async()=>{note('');await refresh()})
el('sync').onclick=()=>run(async()=>{await api('/sync',{});await refresh()})
el('check').onclick=()=>run(()=>check())
el('retry').onclick=()=>run(()=>check(true))
setInterval(()=>{
  for(const item of document.querySelectorAll('[data-deadline]')){
    if(!elapsed(item.dataset))continue
    if(item===dialog){
      const submit=item.querySelector('footer button:last-child')
      submit.disabled=true
      el('detail').textContent='派工已到期，请关闭、刷新并联系调度核实。'
    }else{
      const actions=item.querySelector('.actions')
      if(actions?.childElementCount)actions.textContent='派工已到期，请刷新并联系调度核实。'
    }
  }
},250)
