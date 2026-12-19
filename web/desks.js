import {$,esc,seconds,table} from './ui.js'
import {expired} from './deadlines.js'
import {presentation} from './actions.js'
import {hasPlayback,stamp,journal} from './ux-context.js'
import {api,projectId,workspace} from './projects.js'
import {deviceBoard} from './device-board.js'
import {jobHistory} from './job-history.js'
import {operationsProduct,bindRecordSearch} from './operations-product.js'
import {executionEvents,runLabel} from './execution.js'
import {explain} from './engineering.js'

let active='',lastView=''
const title={dev:'Studio',engine:'Runtime',floor:'Operations'}
export function initialDesk(){
  const q=new URLSearchParams(location.search)
  if(q.get('source')==='live'&&!q.has('product'))return 'live'
  if(hasPlayback())return 'restore'
  switch(q.get('product')){
    case 'studio':return 'dev'
    case 'runtime':return q.get('source')==='draft'?'engine':'runtime'
    case 'operations':return 'floor'
    default:return q.get('desk')||(!location.search&&!location.hash?'dev':'')
  }
}
function address(key,mode,run){
  const url=new URL(location.href),q=url.searchParams
  for(const name of ['area','role','desk','product','source'])q.delete(name)
  q.set('project',projectId)
  stamp(q,mode,run)
  if(!key&&mode==='live')q.set('source','live')
  if(key&&key!=='engine'&&key!=='floor')q.delete('job')
  if(key&&q.get('view')==='trace')q.delete('view')
  if(key){
    q.set('product',title[key].toLowerCase())
    if(key==='engine'&&mode==='model')q.set('source','draft')
    const ops=$('desk-view').querySelector('.ops-workspace')
    if(ops){
      q.set('area',ops.dataset.area)
      q.set('role',ops.dataset.role)
    }
  }
  if(url.href!==location.href)history.replaceState(history.state,'',url)
}
let restoreScroll=history.state?.scroll
const caption={dev:'工程设计',engine:'运行监控',floor:'岗位作业'}
const task=(action,text,arg='',leave=false)=>`<button type="button" class="btn" ${presentation(action,arg)} data-task="${action}" data-arg="${esc(arg)}" ${leave?'data-leave="1"':''}>${esc(text)}</button>`
const card=(label,body,actions='')=>`<article><div><b>${esc(label)}</b><p>${esc(body)}</p></div><div class="desk-actions">${actions}</div></article>`
const stat=(title,value)=>`<div><small>${esc(title)}</small><b>${esc(value)}</b></div>`
const time=(t,live)=>live&&t>1e12?new Date(t).toLocaleTimeString('zh-CN'):seconds(t)+' 秒'
async function readiness(node,run){
  const active=await api('/api/active')
  if(!node?.isConnected)return
  const label=node.querySelector('strong'),detail=node.querySelector('span')
  if(!active.ok){
    label.textContent='生产版未确认'
    detail.textContent=active.error||'查看版本记录后再判断是否投产'
    return
  }
  const a=active.manifest?.digest,b=run.status.manifest?.digest||run.manifest?.digest
  const changed=a&&b?a!==b:JSON.stringify(active.model)!==JSON.stringify(run.model)
  node.dataset.match=String(!changed)
  label.textContent='草稿 v'+run.model.version+'　/　'+journal(active.revision)+' · 模型'+(changed?'有差异':'一致')
  detail.textContent=(changed?'先比较变更并验证场景。':'工艺变更后请重新验证。')+'发布前仍需检查在制、库存和版本条件。'
}
const build=(run)=>{
  const factory=!!run.model.parts,m=run.model
  return `<div class="md-tools">${task('new-factory','自主建厂')}
    ${factory&&m.operations.length?`<a class="btn" href="/?project=${encodeURIComponent(projectId)}&amp;product=operations&amp;role=planner&amp;area=production">进入工单计划 ↗</a>
      <a class="btn" href="/?project=${encodeURIComponent(projectId)}&amp;product=operations&amp;role=warehouse&amp;area=inventory">进入收货与备料 ↗</a>
      <small>现场使用已生效的模型。草稿修改后请先核对发布条件。</small>`:''}</div>
    <div class="readiness"><div><strong>正在读取生产版本…</strong><span></span></div>${task('releases','核对发布条件')}</div>
    <div class="desk-stats">${stat('工艺',(m.recipes||m.routes).length)}${stat('资源',(m.assets||m.resources||[]).length)}${stat('验证场景',workspace().cases.length)}${stat('当前场景',workspace().cases.find(c=>c.id===workspace().selected)?.title||'—')}</div>
    ${factory?`<h2>工厂主数据</h2><div class="md-tools">${[['part','产品与 BOM'],['op','工艺与投料'],['program','设备程序'],['asset','设备与工位'],['person','人员与资格'],['standard','检验标准'],['stock','期初库存'],['service-plan','维修计划'],['job','期初工单'],['workflow','业务流程']].map(([k,l])=>task('master-data',l,k)).join('')}</div>`:''}
    <h2>项目交付流程</h2><div class="desk-cards">
    ${card('01　产品与工艺',factory?'核对产品、物料清单和制造路线。':'按路线编辑工序和资源需求。',factory?task('fac-page','物料与工艺','bom',true):task('back','工艺建模','',true))}
    ${card('02　资源与空间','配置设备、工位、能力及项目字段。',(factory?task('fac-page','制造空间','layout',true):'')+task('schema','元模型与对象'))}
    ${card('03　工序与质量','检查节拍、合格去向、等待约束和返工。',task('behavior','编辑工序规则')+(factory?task('fac-page','语义验证','semantics',true):''))}
    ${factory?card('04　岗位与应用','设计工单单据、状态图、岗位与页面；用本站工序和实绩做全应用试制。',task('business-designer','制造业务应用设计器')+task('standard-work','标准库与作业设计')+task('compose-action','组合制造动作')+task('case-board','质量审理应用'))
      :card('04　从路线建厂','建立工厂项目并配置岗位后，再设计制造业务应用。',task('project','新建或选择项目'))}
    ${card('05　验证实验','选择对照输入，定位交付和事件差异。',task('validation','设计实验')+(factory?task('study','增配对比'):'')+task('scenario','编辑场景'))}
    ${card('06　发布前复核','核对草稿事件，再用页面顶部的发布入口检查版本和在制影响。',task('desk','核对草稿事件','draft'))}
    </div>`
}
const values={dispatched:'接单',accepted:'确认开工',paused:'恢复加工',running:'报工或暂停',
  pending:'审批恢复方案',unknown:'核实状态',inspecting:'实测与处置'}
function floor(view){
  const {run,jobs}=view,s=run.status
  if(s.seq===-1)return '<p>正在读取生产任务…</p>'
  const simple='<p class="desk-empty">当前项目仅维护工艺执行。可打开 <a href="/?project=factory&product=operations">精密制造</a> 或 <a href="/?project=smt&product=operations">SMT</a> 项目查看四大领域和岗位。</p>'
  if(!run.model.parts)return `${simple}<h2>工单</h2>${jobs.map((x,i)=>card(x.id,x.route,task('job','查看任务',i))).join('')||'<p>暂无工单</p>'}${task('primary','投放工单')}`
  const dispatch=r=>{
    const lot=s.wip.find(w=>w.id===r.members[0])
    const unit=(r.visits||[]).filter(v=>v.required>v.done)
    const specs=s.operations&&!s.execution?run.model.operations[0].specifications.filter(x=>x.recipe===lot?.recipe&&x.step===r.step):[]
    const inspection=specs.length?(specs.some(x=>!s.operations.measurements.some(m=>m.token===r.token&&m.spec===x.id))?'登记实测':'提交处置'):''
    const linked=r.device_controlled
    const cycle=s.device_cycles?.find(x=>x.token===r.token)
    const running=r.state==='running'
    const missing=running&&(unit.length>0||(r.awaiting_release&&!r.independent))
    const reasons=[]
    if(r.machine)reasons.push(r.machine)
    if(r.worker)reasons.push(r.worker)
    if(expired(run,r))return card(lot.order+' · '+r.step+' · 派工 #'+r.token,
      '回执已到期，尚未核对现场。核对时限后由计划员处理。',task('clock','核对时限',r.token))
    if(r.deadline)reasons.push('请于 '+time(r.deadline,true)+' 前'+values[r.state])
    if(linked){
      if(r.state==='unknown'&&cycle?.review){
        reasons.push('原工件 '+cycle.piece,cycle.review==='missing'?'设备证据缺失':'回传 '+cycle.observed+'，工件号冲突')
        return card(r.step+' · '+lot.order+' · '+lot.id,reasons.join(' · '),
          cycle.review_mode!=='onsite'?'工艺要求保持锁定':cycle.survey_ref?
            task('dispatch-info','现场核实在制',r.token):'已锁定，等待独立复读')
      }
      reasons.push(cycle?.detail||'等待设备响应')
      if(cycle?.piece&&cycle.piece!=='-')reasons.push('工件 '+cycle.piece)
      if(r.state==='unknown')reasons.push(cycle?.phase==='ready'?'已核对在制，请确认原位续作':'保留设备与工件，等待设备复核回执')
      if(cycle?.phase==='complete')reasons.push('设备已释放，请报工')
      if(r.state==='accepted'&&cycle?.phase!=='queued')
        return card(r.step+' × '+r.qty+'　·　'+lot.order,reasons.join('　·　'),'设备确认排队后可开工')
      if(r.phase==='permitted')return card(r.step+' × '+r.qty+'　·　'+lot.order,reasons.join('　·　'),runLabel.permitted)
      if(running&&missing)return card(r.step+' × '+r.qty+'　·　'+lot.order,reasons.join('　·　'),
        cycle?.phase==='fault'?'设备异常，已阻止报工':'等待设备完成，回执自动更新')
    }
    if(!linked&&unit.length)reasons.push('待确认 '+unit.reduce((n,v)=>n+v.required-v.done,0)+' 件')
    if(running&&r.awaiting_release)reasons.push('待设备释放信号')
    const deadline=lot?.constraints?.find(e=>e.target===lot.step&&e.due_us&&e.status==='open')
    if(deadline)reasons.push('最晚开工 '+time(deadline.due_us/1000,true))
    const held=lot?.constraints?.some(e=>e.target===lot.step&&e.status==='expired'&&e.policy==='hold')
    if(held)reasons.push('已超时，先复核放行')
    if(r.state==='unknown')reasons.push('派工 #'+r.token+' · '+(r.cause==='timeout'?'回执超时':'现场待核实'))
    return card(`${r.step} × ${r.qty}　·　${r.members.join('、')}`, [lot?.order,...reasons].filter(Boolean).join('　·　'),
      (running&&unit.length?task('record-unit','登记单件',r.token):'')+
      (running&&r.awaiting_release?task('release-resource','确认释放',r.token):'')+
      (held&&r.state==='accepted'?'':task('dispatch-info',linked&&running?'核对并报工':missing?'查看未完成事项':r.state==='accepted'&&r.needs_uid?'登记单件':r.state==='accepted'&&r.pending_inputs?.length?'核验安装件':r.state==='accepted'&&r.needs_program?'核验设备程序':s.execution?values[r.state]:inspection||'报工',r.token)))
  }
  if(s.operations)return operationsProduct(view,{task,card,stat,table,dispatch})
  const todo=s.runs.map(dispatch)
  for(const r of s.pending_releases||[])todo.push(card(r.machine,'工序已报工，等待设备实际释放。',task('release-resource','确认设备释放',r.token)))
  const waits=s.wip.flatMap((l,i)=>{
    const actions=[]
    const blocking=l.constraints?.filter(e=>e.policy==='hold'&&e.status==='expired')||[]
    for(const e of blocking)actions.push(task('clear-wait','复核 '+e.target,i+'-'+l.constraints.indexOf(e)))
    if(l.phase==='running'&&!blocking.length)return []
    if(l.reason==='choice')actions.push(task('choose-step','登记执行决定',i))
    if(l.phase==='transit'){
      const move=s.scene?.lots.find(x=>x.id===l.id)?.move
      if(move)actions.push(task('arrival','确认到站',move.token))
    }
    if(l.reason==='material')actions.push(task('receive','登记到料'))
    if(l.phase==='held')actions.push(l.rejection?task('ops-task','确认首件整改','correct-first'):task('correct','整改复检',l.id))
    const detail=blocking.length?blocking.map(e=>e.source+' → '+e.target+' 超过等待期限，联系调度员复核').join('、'):
      l.phase==='transit'?'搬运中，请实物到站后确认':explain(l)
    return [card(l.id+' · '+l.step,detail,actions.join(''))]
  })
  return `${simple}<div class="desk-stats">${stat('正在执行',s.runs.length)}${stat('在制批次',s.wip.length)}${stat('待处理或等待',waits.length)}${stat('离线资源',s.offline.length)}</div>
    <div class="eng-heading"><h2>当前任务</h2><div class="desk-actions">${task('primary','下达订单')}${task('receive','登记到料')}
    </div></div>
    ${todo.join('')||'<p class="desk-empty">暂无派工。下达订单后，满足齐套、在班和设备条件的任务会出现在这里。</p>'}
    ${waits.length?'<h2>等待与复核</h2>'+waits.join(''):''}
    ${s.offline.map(([id])=>card(id,'当前离线，请先核实设备或人员状态。',task('asset','查看资源',run.model.assets.findIndex(x=>x.id===id)))).join('')}`
}
function engine({run,mode}){
  const s=run.status,live=mode==='live',factory=!!run.model.parts
  if(s.seq===-1)return '<p>正在读取引擎状态…</p>'
  const rows=run.events.filter(x=>['wait-expired','wait-cleared','wait-met','wait-exceeded','machine-match','machine-bound','wait-opened'].includes(x.event[0]))
  const count=k=>rows.filter(x=>x.event[0]===k).length
  const rules=(s.ir||[]).flatMap(o=>[
    ...o.waitLimits.map(w=>[o.recipe,o.op,w.target,`${seconds(w.maxMs)} 秒内开工，超时${w.policy==='hold'?'暂停':'提醒'}`]),
    ...o.dedications.map(t=>[o.recipe,o.op,t,'沿用同一台主设备'])])
  const proof=rows.slice(-150).reverse().map(({event:[k,lot,from,to,source,arg,machine,ms],time_ms})=>{
    const detail={'wait-expired':'等待超期，需要'+(machine==='hold'?'复核放行':'关注'),
      'wait-cleared':'复核放行 · '+arg+' · '+machine,'machine-bound':'绑定 '+arg,'machine-match':'原机开工 · '+machine,
      'wait-met':'按期开工，等待 '+seconds(ms)+' 秒','wait-exceeded':'超期开工，等待 '+seconds(ms)+' 秒',
      'wait-opened':'最迟开工 '+time(arg,live)}
    return [time(time_ms,live),lot,from+' → '+to,detail[k],'#'+source]
  })
  const manifest=s.manifest||run.manifest
  const attempts=(s.runs||[]).map(t=>['#'+t.token,t.members.join('、'),t.step,t.machine||'—',t.worker||'—',
    live&&expired(run,t)?'已到期，待核对':runLabel[t.phase]||t.phase,t.deadline?time(t.deadline,live):'—'])
  const log=run.events.slice(-20).reverse().map(({seq,time_ms,event:[verb,...args]})=>
    ['#'+seq,time(time_ms,live),executionEvents[verb]||verb,args.filter(x=>typeof x==='string'||typeof x==='number').slice(0,5).join(' · ')])
  return `<div class="desk-stats">${stat('执行事件',s.seq)}${stat(live?'当前在制':'期末在制',s.wip?.length??s.orders.length)}${stat('超期 / 按期开工',count('wait-expired')+' / '+count('wait-met'))}${stat('核实原机开工',count('machine-match'))}</div>
    <div class="eng-heading"><h2>执行依据</h2><div class="desk-actions">
    ${!live?task('desk','查看生产版','runtime'):task('desk','打开现场任务','floor')}
    ${live&&s.execution?task('forecast','在线推演'):''}${task('shadow','影子 MES 验证')}${task('mode','历史记录','history')}${task('mode','预演草稿','sim',true)}</div></div>
    ${deviceBoard(run)}
    ${jobHistory(run,live)}
    ${factory?card(s.name+' · v'+run.model.version,`内核已核验 ${s.verification?.checked??0} 次派工。占用资源 ${s.activity?.occupied??0} 个，已结束访问 ${s.activity?.closed??0} 次。`,
        task('fac-page','查看工序与派工依据','semantics',true)):card(run.model.name,'查看工艺路线的实际执行顺序。',task('back','查看路线','',true))}
    <details class="tech"><summary>版本清单与编译信息</summary>${manifest?table(['元模型','工厂模型','规则','编译器','运行时','清单摘要'],[[manifest.metamodel,manifest.model,manifest.rules,manifest.compiler,manifest.runtime,manifest.digest]]):''}</details>
    ${attempts.length?'<h2>执行与恢复 · 当前派工</h2>'+table(['派工号','批次','工序','设备','人员','状态','回执截止'],attempts):''}
    ${s.offline?.length?card('离线资源',s.offline.map(([id])=>id).join('、')):''}
    ${s.wip?.filter(w=>w.reason).map(w=>card(w.id+' · '+w.step,explain(w))).join('')||''}
    ${rules.length?'<h2>跨工序规则</h2>'+table(['工艺版本','合格报工','目标工序','开工条件'],rules):''}
    ${proof.length?'<h2>判定记录 · 最近 '+proof.length+' 条</h2>'+table(['时刻','批次','工序','结果','来源派工号'],proof):''}
    <h2>事件记录 · 最近 20 条</h2>${table(['序号','时刻','事件','对象与结果'],log)}`
}
export function closeDesk(){
  if(active)address('')
  active=''
  $('studio').dataset.surface='detail'
  const panel=$('desk-view')
  panel.hidden=true
  panel.replaceChildren()
  document.querySelector('#studio main').inert=false
}
export function showDesk(key,view){
  $('desk-view').scrollTop=0
  active=key==='runtime'?'engine':key
  refreshDesk(view)
}
export function refreshDesk(view){
  const key=active||(view.mode==='model'?'dev':view.mode==='live'?'floor':'engine')
  const panel=$('desk-view'),{run,mode}=view
  document.title='O2MES '+title[key]+' · '+run.model.name
  $('studio').dataset.surface=active||'detail'
  const context=active?caption[key]:({model:'工艺图',sim:run.id?'已存档仿真':'草稿预演',live:'现场控制台',history:'历史回放'})[mode]
  $('desk-caption').textContent=title[key]+' / '+context+(mode==='live'?' · '+journal(run.revision):'')
  for(const b of $('desks').querySelectorAll('[data-arg]'))b.title=caption[b.dataset.arg]
  for(const b of $('desks').querySelectorAll('button')){
    const selected=key===b.dataset.arg
    b.classList.toggle('active',selected)
    b.setAttribute('aria-pressed',selected)
  }
  if(!active){if(mode!=='model')address('',mode,run);return}
  const source=mode==='live'?journal(run.revision)+(active==='floor'?(workspace().production?' · 只读，提交请登录岗位终端':' · 提交写入当前项目'):' · 只读监控'):mode==='history'?'历史回放 · 期末汇总 · 只读':
    mode==='sim'?(run.id?'仿真存档 · 期末汇总':'草稿预演 · 期末汇总'):'草稿预演 · 不影响生产'
  panel.hidden=false
  document.querySelector('#studio main').inert=true
  const digest=run.status.manifest?.digest||run.manifest?.digest||''
  const seq=run.status.seq
  const html=`<div class="desk-root" data-desk="${active}" data-product="${title[active].toLowerCase()}" data-mode="${mode}"
    data-revision="${esc(run.revision)}" data-digest="${esc(digest)}" data-seq="${seq}"><div class="eng-heading"><div><small>${esc(run.model.name)}　/　${esc(source)}</small>
    <h1>${caption[active]} <small>v${esc(run.model.version)}${seq>=0?(mode==='model'?' · 草稿预演 #':' · 事件 #')+seq:''}</small></h1></div>
    ${active==='floor'?task('desk','查看运行记录','runtime'):task('back',active==='dev'?'打开工艺图':'查看当前工作区','',true)}</div>
    ${active==='dev'?build(run):active==='floor'?floor(view):engine(view)}</div>`
  // Identical polls must leave keyboard focus and scroll position intact.
  if(panel.firstElementChild&&lastView===html)return
  const previous=panel.querySelector('.ops-workspace')?.dataset
  const prior=panel.querySelector('#ops-query')
  const focused=prior&&document.activeElement===prior
  panel.innerHTML=html
  if(active==='floor')bindRecordSearch(panel,previous,prior,focused)
  if(active==='dev')readiness(panel.querySelector('.readiness'),run)
  const selected=panel.querySelector('.ops-workspace')?.dataset
  if(previous?.area!==selected?.area||previous?.role!==selected?.role)panel.scrollTop=0
  if(restoreScroll!=null&&seq>=0){
    panel.scrollTop=restoreScroll
    restoreScroll=null
  }
  address(active,mode,run)
  lastView=html
}
