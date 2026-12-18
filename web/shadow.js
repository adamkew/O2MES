import {dispatchToken,executionEvents} from './execution.js'
import {esc,svg} from './ui.js'
import {api,workspace,isFactory,scene} from './projects.js'
import {detail,labels,metric,num,sourceTitle} from './shadow-report.js'
import {projectRecord,warnings,guidance,timeLabel,scenarioTitle} from './shadow-tools.js'
import {comparison,experiment} from './shadow-trials.js'

const tabs=[['monitor','Activity','实时旁路'],['compare','GitBranch','模型对照'],['issues','Search','偏差诊断'],
  ['replay','History','历史重放'],['trial','SlidersHorizontal','假设推演']]
const names={...executionEvents,issued:'备料',demand:'物料需求',job:'工单','job-scheduled':'接收计划','job-released':'投放工单',accepted:'接单',uncertain:'待核实',reading:'实测',measured:'实测',signal:'处置',dispatched:'派工',ordered:'下单',reported:'报工',started:'开工',received:'收料',consumed:'耗料',
  fulfilled:'履约',serialized:'赋码',lot:'转移批',point_read:'点位读数',processing_started:'加工开始',
  processing_completed:'加工完成'}
const text=(map,k)=>Object.hasOwn(map,k)?map[k]:k
const typeName=k=>Object.hasOwn(warnings,k)?warnings[k][0]:text(names,k)
const reason=k=>Object.hasOwn(warnings,k)?warnings[k][0]:k==='machine-unknown'?'缺少原机凭据':k==='wait-unknown'?'缺少等待起点':text(labels,k)
const tip=r=>r.unknown?'缺少上游凭据，补齐来源后才能判定。':Object.hasOwn(guidance,r.code)?guidance[r.code]:
  Object.hasOwn(warnings,r.code)?warnings[r.code][1]:'对照原始消息和同批派生事件，核对工序、对象与时间。'
const option=(value,label)=>`<option value="${esc(value)}">${esc(label)}</option>`
const btn=(key,label,glyph,primary='')=>`<button type="button" class="btn ${primary}" data-v="${key}">${glyph?svg(glyph):''}${label}</button>`
const stat=(label,n)=>metric(label,num(n))
const raw=x=>`<pre>${esc(JSON.stringify(x,null,2))}</pre>`
const empty=(title,message='')=>`<div class="sv-empty">${svg('Scan')}<b>${esc(title)}</b><p>${esc(message)}</p></div>`
function related(r,events){
  const token=dispatchToken(r.raw?.event)
  if(!token)return ''
  const list=events.filter(row=>dispatchToken(row.raw?.event)===token)
  return `<div class="sv-related"><b>派工 #${esc(token)} · 截至当前截面</b>
    ${list.map(x=>`<button type="button" data-jump="${x.number}" ${x.number===r.number?'disabled':''}>#${x.number} ${esc(typeName(x.type))}</button>`).join('')}</div>`
}
const eventDetails=(r,chain,open)=>`<section class="sv-card sv-evidence"><div class="sv-heading"><b>#${num(r.number)} · ${esc(typeName(r.type))}</b>
  </div><p>源时间 ${esc(timeLabel(r.time_us))}${r.first?'　日志 #'+r.first+'–'+r.last:''}</p>
  ${r.events.length?`<div class="sv-facts">${r.events.map(([kind,...values])=>`<div><b>${esc(typeName(kind))}</b> ${esc(values.join(' · '))}</div>`).join('')}</div>`:''}
  ${chain}<details ${open?'open':''}><summary>原始记录 · ${esc(r.key)}</summary>${raw(r.raw)}</details></section>`
const read=async(path,body)=>{
  const r=await api('/api/'+path,body)
  if(!r.ok)throw Error(r.error||'读取失败')
  return r
}
function rows(items){
  return items.map(r=>`<button type="button" data-jump="${r.number}" class="sv-row"><span>#${num(r.number)}</span>
    <span>${esc(timeLabel(r.time_us))}</span><strong>${esc(typeName(r.type))}</strong><span>${esc(r.key)}</span>${svg('ChevronRight')}</button>`).join('')
}
function stream(items){
  const points=items.slice(-20)
  const end=points.at(-1).time_us,start=points[0].time_us
  // Bucket counts use observed source time. Equal timestamps stay together.
  const bins=Array.from({length:32},()=>({n:0,issue:false}))
  for(const p of points){
    const cell=bins[end===start?31:Math.floor(31*(p.time_us-start)/(end-start))]
    cell.n++
    cell.issue||=!!p.code||p.events.some(e=>e[0]==='deviation')
  }
  const peak=Math.max(...bins.map(x=>x.n))
  return `<div class="sv-stream"><div class="sv-heading"><b>最近 ${points.length} 条 · 源时间分布</b><small>每格最多 ${peak} 条</small></div>
    <div class="sv-bars">${bins.map(x=>`<i title="${x.n} 条" class="${x.issue?'warn':''}" style="height:${x.n?Math.max(8,100*x.n/peak):3}%"></i>`).join('')}</div>
    <div class="sv-heading"><small>${timeLabel(start)}</small><small>${timeLabel(end)}</small></div></div>`
}

export function shadowView(modal,sessions){
  const params=new URLSearchParams(location.search)
  const factory=isFactory()
  let project=workspace()
  const requested=params.get('shadow')
  const form=modal('影子 MES · 制造模型验证工作台',`<section id="shadow-bench">
    <div class="shadow-head"><select aria-label="旁路会话"></select>
      <select aria-label="项目场景" id="sv-case" hidden>${project.cases.map(x=>option(x.id,scenarioTitle(x))).join('')}</select>
      <span class="sv-signal"></span><span class="spacer"></span>
      ${btn('refresh','刷新','RotateCcw')}
      ${btn('follow','暂停跟随','Pause')}${btn('connect','接入说明','Server')}</div>
    <div class="sv-meta"></div><div class="sv-tabs" role="group" aria-label="验证任务">
      ${tabs.map(([k,icon,name])=>`<button type="button" data-panel="${k}">${svg(icon)}${name}</button>`).join('')}</div>
    <div class="sv-error" role="alert" hidden></div><div class="shadow-view"></div>
    </section>`,null,null,true)
  const root=form.querySelector('#shadow-bench'),dialog=form.closest('dialog')
  const find=s=>root.querySelector(s)
  const panel=find('.shadow-view'),picker=find('.shadow-head select'),choice=find('#sv-case')
  const signal=find('.sv-signal'),notice=find('.sv-error'),follow=find('[data-v=follow]')
  let source=sessions.some(r=>r.session===requested)?requested:
    requested==='preview'?'@preview':factory||requested==='live'?'@live':sessions[0]?.session||'@live'
  let tab=tabs.some(t=>t[0]===params.get('check'))?params.get('check'):'monitor'
  let active,releaseList=[],events=[],status,summary,feed,identity,focus=1,locked=0,latest=0
  let epoch=0,following=true,pollTimer,player,offset=0,filter='',candidate=null,archive=null
  const alive=()=>root.isConnected&&dialog.open
  const external=()=>!source.startsWith('@')
  const live=()=>source==='@live'
  const current=e=>alive()&&epoch===e
  const check=e=>{if(!current(e))throw Error('已切换验证任务')}
  const issues=()=>events.filter(x=>x.code)
  const evidence=(action,params={})=>read('shadow',{session:source,action,identity,...params})
  function stop(){
    clearTimeout(player)
    player=null
    const play=find('[data-v=play]')
    if(play)play.innerHTML=svg('Play')+' 播放'
  }
  function cancel(){
    stop()
    clearTimeout(pollTimer)
    notice.hidden=true
    return ++epoch
  }
  function error(ex,e){
    if(!current(e))return
    stop()
    notice.hidden=false
    notice.textContent=ex.message
    signal.textContent='读取中断 · 数据已停留'
    signal.className='sv-signal warn'
    if(tab==='monitor'&&following)pollTimer=setTimeout(()=>refresh(false),4000)
  }
  function options(){
    picker.innerHTML=`<optgroup label="当前项目">${option('@live','现场 · '+project.name)}${option('@preview','场景预演 · 当前发布')}
      ${releaseList.map(r=>option('@R'+r.revision,'生产归档 · R'+r.revision)).join('')}</optgroup>
      <optgroup label="外部只读会话">${sessions.map(r=>option(r.session,sourceTitle(r)+' · '+r.session)).join('')}</optgroup>`
    picker.value=source
    choice.hidden=source!=='@preview'
  }
  function header(){
    const readout=external()?'外部观测 · '+(summary?.run||source):live()?'生产现场':source==='@preview'?'隔离预演 · '+choice.value:'冻结归档 · '+source.slice(1)
    const link=active?.manifest
    const watching=tab==='monitor'&&following&&(external()||live())
    const tag=watching?'跟随中':tab==='monitor'?'已暂停或固定':'固定截面'
    signal.className='sv-signal'+(watching?' on':'')
    signal.textContent=tag+' · '+new Date().toLocaleTimeString('zh-CN',{hour12:false})
    follow.hidden=tab!=='monitor'||(!external()&&!live())
    follow.innerHTML=following?svg('Pause')+' 暂停跟随':svg('Play')+' 恢复跟随'
    find('.sv-meta').innerHTML=`<span>${esc(readout)} · #${num(locked)}</span>
      <span>验证项目　${esc(project.name)} · R${active?.revision??'…'} · 草稿第 ${project.generation} 代${link?' · '+esc(link.runtime)+' · '+esc(link.digest.slice(0,15)):''}</span>
      <span class="sv-safe">只读 · 无设备输出</span>`
    for(const b of root.querySelectorAll('[data-panel]'))b.setAttribute('aria-pressed',b.dataset.panel===tab)
  }
  async function sync(e,reset){
    if(!active||reset){
      // Read a fresh saved draft for this window only. Never overwrite the
      // editor's local work or rebase a pending experiment in the background.
      const [a,list,saved]=await Promise.all([read('active'),read('releases'),factory?read('factory'):project])
      check(e)
      if(active&&a.revision!==active.revision){events=[];candidate=null}
      if(project.generation!==saved.generation){
        const chosen=choice.value
        choice.innerHTML=saved.cases.map(x=>option(x.id,scenarioTitle(x))).join('')
        choice.value=saved.cases.some(x=>x.id===chosen)?chosen:saved.selected
        candidate=null
      }
      project=saved
      active=a;releaseList=list.releases
      options()
    }
    if(external()){
      const r=await evidence('feed')
      check(e)
      if(r.total<latest)throw Error('会话的源序号回退，请重新选择数据源。')
      const data=await read('shadow')
      check(e)
      sessions=data.sessions
      summary=sessions.find(x=>x.session===source)
      if(!summary||summary.run!==r.run)throw Error('找不到匹配的会话报告，请检查采集器。')
      feed=r;identity=r.identity;locked=latest=r.total
    }else if(live()){
      const s=await read('live',{query:'status'})
      check(e)
      if(s.revision!==active.revision)throw Error('现场已切版，请刷新并核对新的发布。')
      if(s.seq<events.length)throw Error('生产序号回退，请重新载入。')
      const next=events.slice()
      while(next.length<s.seq){
        const page=await read('live',{query:'events',revision:s.revision,after:next.length})
        check(e)
        if(!page.events.length||page.events[0].seq!==next.length+1)throw Error('现场事件不连续')
        next.push(...page.events.slice(0,s.seq-next.length).map(projectRecord))
      }
      events=next;status=s;locked=latest=s.seq
    }else{
      const preview=source==='@preview'
      const data=preview?await read('preview',{source:active.source,scenario:project.cases.find(x=>x.id===choice.value).scenario}):
        await read('releases/'+source.slice(2))
      check(e)
      archive=data
      events=data.events.map(projectRecord)
      status=data.status;locked=latest=events.length
    }
  }
  function monitor(){
    const items=external()?feed.records:events.slice(-20)
    const pending=external()?Object.values(summary.issues).reduce((a,b)=>a+b,0):issues().length
    const unknown=external()?(summary.counts['wait-unknown']||0)+(summary.counts['machine-unknown']||0):0
    const keys=external()?stat('原始观测',locked)+stat('派生后日志',feed.sequence)+stat('对照偏差',pending)+stat('缺少凭据',unknown):
      stat('事件序号',locked)+stat('在制批次',status.wip?.length??status.orders?.length)+stat('成品序列号',status.serial)+stat('待核对事件',pending)
    const open=!!find('.sv-extra[open]')
    panel.innerHTML=`<div class="shadow-stats">${keys}</div>
      ${!sessions.length?'<p>暂无旁路记录。可跟随项目现场，或从「接入说明」连接采集器。</p>':''}
      ${external()&&summary.observations!==locked?'<p>采集器仍在提交。报告对应源序号 #'+num(summary.observations)+'，下次跟随时更新。</p>':''}
      ${items.length?`<div class="sv-grid"><section class="sv-card sv-list"><div class="sv-heading"><b>事件流</b>
        <small>最新在前 · 点击定位回放</small></div>${rows(items.slice().reverse())}</section>
        <aside>${stream(items)}<section class="sv-card"><b>核对重点</b>
         <p>${pending?'有 '+num(pending)+' 条记录需要复核。':'本段未记录偏差。'}${unknown?'另有 '+num(unknown)+' 条缺少上游凭据。':''}</p>
         ${btn('issues','查看诊断','Search')}${btn('replay','重放记录','History')}</section></aside></div>`:
        empty('当前截面没有事件','等待现场回执，或用发布模型预演本项目场景。')+btn('preview','使用场景预演','Play','primary')}
      ${external()?`<details class="sv-extra" ${open?'open':''}><summary>会话报告 · 资源、工艺与源事件分布</summary>${detail(summary)}</details>`:''}`
  }
  async function diagnose(e){
    const available=external()?{...summary.issues,...Object.fromEntries(['wait-unknown','machine-unknown'].filter(k=>summary.counts[k]).map(k=>[k,summary.counts[k]]))}:
      issues().reduce((a,r)=>{a[r.code]=(a[r.code]||0)+1;return a},{})
    const list=issues().filter(r=>!filter||r.code===filter)
    const data=external()?await evidence('issues',{through:locked,offset,code:filter,limit:12}):{records:list.slice(offset,offset+12),matches:list.length}
    check(e)
    panel.innerHTML=`<div class="sv-heading"><b>需核对 ${num(data.matches)} 条</b><select aria-label="偏差类型" id="sv-filter">
      ${option('','全部类型')}${Object.entries(available).map(([key,n])=>option(key,reason(key)+' · '+n)).join('')}</select></div>
      ${data.matches?`<section class="sv-diagnoses">${data.records.map(r=>`<article class="sv-card"><div class="sv-heading">
        <strong class="${r.unknown?'unknown':'alarm'}">${esc(reason(r.code))}</strong><small>#${r.number} · ${esc(r.key)}</small></div>
        <div class="sv-proof">${esc(r.detail)}</div><p>${esc(tip(r))}</p>
        <button type="button" data-jump="${r.number}">定位原始证据 ${svg('ArrowRight')}</button></article>`).join('')}</section>
        <div class="sv-page">${btn('prev','上一页')}<span>${offset+1}–${offset+data.records.length} / ${data.matches}</span>${btn('next','下一页')}</div>`:
        empty('当前范围没有匹配的偏差','未采集、缺少凭据和验证通过是不同的结果。')}`
    find('#sv-filter').value=filter
    if(find('[data-v=prev]')){
      find('[data-v=prev]').disabled=offset===0
      find('[data-v=next]').disabled=offset+12>=data.matches
    }
  }
  function replay(e){
    if(!locked){panel.innerHTML=empty('暂无可重放的记录')+btn('preview','使用场景预演','Play');return}
    panel.innerHTML=`<div class="sv-heading"><b>${external()?'源观测重放':'有序事件重放'} · 固定至 #${num(locked)}</b>
      ${btn('audit',external()?'内核复算至此条':'内核复核本次记录','CircleCheck')}</div>
      <div class="sv-controls">${btn('back','上条','ChevronLeft')}${btn('play','播放','Play','primary')}${btn('step','下条','ChevronRight')}
        <select aria-label="播放速度" id="sv-rate">${[1,2,5,10].map(n=>option(n,n+' 条/秒')).join('')}</select>
        <input id="sv-time" type="range" aria-label="重放位置" min="1" max="${locked}" value="${focus}">
        <input id="sv-position" type="number" aria-label="定位序号" min="1" max="${locked}" value="${focus}"></div>
      <div id="sv-verified" aria-live="polite"></div><div class="sv-grid"><section class="sv-card sv-list" id="sv-window"></section>
        <div id="sv-data"></div></div>`
    let buffer=[],cursor=0,playing=false
    async function seek(n){
      const token=++cursor
      focus=Math.min(Math.max(1,Math.floor(n||1)),locked)
      find('#sv-position').value=find('#sv-time').value=focus
      find('#sv-verified').textContent=''
      find('[data-v=back]').disabled=focus===1
      find('[data-v=step]').disabled=focus===locked
      const first=Math.max(1,Math.min(focus-3,locked-15))
      if(!buffer.some(x=>x.number===focus)){
        const items=external()?(await evidence('feed',{through:locked,start:first,limit:24})).records:events.slice(first-1,first+23)
        if(!current(e)||token!==cursor)return
        buffer=items
      }
      const r=buffer.find(x=>x.number===focus)
      if(!r)throw Error('该序号缺少原始记录')
      find('#sv-window').innerHTML=rows(buffer)
      const row=find('#sv-window [data-jump="'+focus+'"]')
      row.classList.add('current')
      const list=find('#sv-window')
      list.scrollTop=Math.max(0,row.offsetTop-list.offsetTop-list.clientHeight/3)
      const open=find('#sv-data details')?.open
      find('#sv-data').innerHTML=eventDetails(r,external()?'':related(r,events),open)
      if(focus>=locked){playing=false;stop()}
      if(playing)player=setTimeout(()=>seek(focus+1).catch(ex=>error(ex,e)),1000/+find('#sv-rate').value)
    }
    function move(n){
      playing=false;stop();seek(n).catch(ex=>error(ex,e))
    }
    find('#sv-time').oninput=ev=>move(+ev.target.value)
    find('#sv-position').onchange=ev=>move(+ev.target.value)
    find('#sv-position').onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();move(+ev.target.value)}}
    find('#sv-window').onclick=ev=>{
      const b=ev.target.closest('[data-jump]')
      if(b){ev.stopPropagation();move(+b.dataset.jump)}
    }
    find('[data-v=back]').onclick=()=>move(focus-1)
    find('[data-v=step]').onclick=()=>move(focus+1)
    find('[data-v=play]').onclick=ev=>{
      if(playing){move(focus);return}
      playing=true
      ev.currentTarget.innerHTML=svg('Pause')+' 暂停'
      seek(focus===locked?1:focus+1).catch(ex=>error(ex,e))
    }
    find('[data-v=audit]').onclick=async ev=>{
      const b=ev.currentTarget
      playing=false;stop()
      const through=focus,token=++cursor
      b.disabled=true
      find('#sv-verified').textContent='正在按冻结输入复算，长会话可能需要一些时间…'
      try{
        let line
        if(external()){
          const audit=await evidence('audit',{through})
          const s=audit.summary
          line=`已验证前 ${num(s.observations)} 条观测与 ${num(s.sequence)} 条日志事件 · 在制 LOT ${num(s.wip)} · 偏差 ${num(Object.values(s.issues).reduce((a,b)=>a+b,0))}`
        }else{
          const r=source==='@preview'?await read('preview',{source:active.source,scenario:project.cases.find(x=>x.id===choice.value).scenario}):
            await read('releases/'+(live()?active.revision:archive.revision))
          if(events.some((x,i)=>JSON.stringify(x.raw)!==JSON.stringify(r.events[i])))throw Error('重放事件与已读截面出现差异')
          line=`内核重放一致 · 已核对前 ${num(locked)} 条事件`
        }
        if(current(e)&&token===cursor)find('#sv-verified').textContent=line
      }catch(ex){if(current(e)&&token===cursor){find('#sv-verified').textContent='';error(ex,e)}}
      finally{b.disabled=false}
    }
    return seek(focus)
  }
  function connect(){
    panel.innerHTML=`<div class="sv-card sv-connect"><h3>接入实时观测</h3>
      <p>选择「现场」可跟随当前项目已提交的事件。接入外部数据时，在本机仓库启动独立采集器，等第一条消息提交后点「刷新」，在会话中选择新来源。</p>
      <b>从标准输入接收点位</b><pre>bin/shadow industrial bench -</pre>
      <p>每行一个 point-v1 观测。序号从 1 连续递增。以下示例可粘贴到上面的进程中。</p>
      <pre>${esc([1,2].map(n=>JSON.stringify({schema_version:'point-v1',run_id:'bench',event_id:'bench:'+n,event_sequence:n,simulation_time_us:n*1000,event_type:'point_read',payload:{address:'CNC1/speed',value:1200+n,unit:'rpm'}})).join('\n'))}</pre>
      <b>连接已配置的本机数据源</b>
      <pre>bin/observe modbus lineA 1 127.0.0.1 1502 1 23 2 | bin/shadow industrial holding-demo -
bin/observe opcua lineB 1 4840 'ns=2;s=reading' | bin/shadow industrial ua-demo -</pre>
      <p>MQTT 可订阅虚拟工厂观测流。浏览器只读本机旁路日志，不连接设备。暂停跟随或关闭窗口不会停止独立采集器。</p>
      ${btn('monitor','返回实时旁路','ArrowLeft')}</div>`
  }
  async function render(e){
    check(e)
    panel.oninput=null
    header()
    panel.dataset.panelName=tab
    if(tab==='monitor')return monitor()
    if(tab==='issues')return diagnose(e)
    if(tab==='replay')return replay(e)
    if(tab==='connect')return connect()
    const ctx={panel,project,active,source,locked,status,summary,read,find,check:()=>check(e),btn,option,
      model:()=>evidence('model',{through:locked}),external:external(),live:live(),scene:choice.value,archive,profile:threshold=>evidence('profile',{through:locked,threshold}),
      adopt:x=>{candidate=x;switchTab('trial')},candidate,show:n=>jump(n)}
    if(tab==='compare')return comparison(ctx)
    if(tab==='trial')return experiment(ctx)
  }
  function switchTab(name){
    tab=name
    const e=cancel()
    delete panel.dataset.panelName
    panel.innerHTML='<p>正在读取验证数据…</p>'
    if(!active||!latest&&external())return refresh(true)
    if(tab==='monitor'&&following&&(external()||live()))return refresh(false)
    render(e).then(()=>schedule(e)).catch(ex=>error(ex,e))
  }
  function jump(n){focus=n;switchTab('replay')}
  function schedule(e){
    if(current(e)&&tab==='monitor'&&following&&(external()||live())){
      pollTimer=setTimeout(()=>refresh(false),2000)
    }
  }
  async function refresh(reset=true){
    const e=cancel()
    const previous=latest
    if(reset)signal.textContent='连接中…'
    try{
      if(reset){
        const list=await read('shadow')
        check(e)
        sessions=list.sessions
        options()
      }
      await sync(e,reset)
      check(e)
      if(reset||previous!==latest||panel.dataset.panelName!==tab)await render(e)
      else header()
      schedule(e)
    }catch(ex){error(ex,e)}
  }
  function select(value){
    source=value
    feed=summary=archive=candidate=null
    identity=undefined
    events=[];latest=locked=offset=0;filter='';focus=1;tab='monitor';following=true
    options()
    panel.innerHTML='<p>正在读取已提交的观测…</p>'
    refresh()
  }
  picker.onchange=()=>select(picker.value)
  choice.value=scene().id
  choice.onchange=()=>select('@preview')
  root.onchange=ev=>{
    if(ev.target.id==='sv-filter'){filter=ev.target.value;offset=0;switchTab('issues')}
  }
  root.onclick=ev=>{
    const b=ev.target.closest('button')
    if(!b)return
    if(b.dataset.v==='refresh'){
      ev.stopPropagation()
      if(tab==='connect')tab='monitor'
      refresh()
    }else if(b.dataset.panel){
      if(b.dataset.panel==='issues'){offset=0;filter=''}
      switchTab(b.dataset.panel)
    }else if(b.dataset.jump)jump(+b.dataset.jump)
    else switch(b.dataset.v){
      case 'preview':select('@preview');break
      case 'follow':
        following=!following
        if(following)refresh()
        else{cancel();header()}
        break
      case 'issues':case 'connect':case 'monitor':case 'replay':switchTab(b.dataset.v);break
      case 'prev':case 'next':offset+=b.dataset.v==='prev'?-12:12;switchTab('issues');break
    }
  }
  dialog.addEventListener('close',()=>{
    cancel()
    const url=new URL(location.href)
    if(url.searchParams.has('shadow')){
      url.searchParams.delete('shadow')
      url.searchParams.delete('check')
      history.replaceState(null,'',url)
    }
  },{once:true})
  options()
  if(requested&&!['preview','live'].includes(requested)&&!sessions.some(x=>x.session===requested)){
    notice.hidden=false
    notice.textContent='指定会话不存在。请选择可用会话，或启动采集后刷新。'
    header()
    return
  }
  refresh()
}
