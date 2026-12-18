import './experiment.css'
import {$,esc,clock,svg} from './ui.js'

const time=ms=>clock(ms)+(ms>=1000&&ms%1000?'.'+String(ms%1000).padStart(3,'0'):'')
const pending=s=>(s.operations?.jobs||[]).filter(j=>j.phase==='scheduled')
const fulfilled=s=>s.fulfilled&&s.orders.length&&!pending(s).length&&s.orders.every(o=>Number.isFinite(o.closed))
const finish=s=>s.orders.reduce((t,o)=>Math.max(t,o.closed),0)
const demand=s=>s.orders.map(o=>JSON.stringify([o.id,o.sku,o.qty,o.due])).sort().join('\n')

function verdict(a,b){
  if(!fulfilled(a)||!fulfilled(b))return '有订单未履约或尚未投放，暂不比较交付用时'
  if(demand(a)!==demand(b))return '订单、产品、需求数量或交期不同，暂不比较交付用时'
  const gain=finish(a)-finish(b)
  return gain===0?'相同订单的交付用时一致':'相同订单，对照场景'+(gain>0?'提前 ':'延后 ')+time(Math.abs(gain))+' 完成交付'
}

function exceptions(s,parts){
  const lines=[]
  const held=new Map()
  for(const lot of s.stock)if(lot.held&&lot.qty)held.set(lot.sku,(held.get(lot.sku)||0)+lot.qty)
  for(const [sku,n] of held)lines.push(parts.get(sku).label+' 隔离 '+n+' '+parts.get(sku).unit)
  const states={inspecting:'待检验',unknown:'待核实',pending:'待审批',paused:'已暂停'}
  for(const r of s.runs)if(states[r.state])lines.push(r.step+' · #'+r.token+' '+states[r.state])
  for(const lot of s.wip){
    for(const {sku,qty} of lot.missing)lines.push(lot.id+' · '+parts.get(sku).label+' 缺 '+qty+' '+parts.get(sku).unit)
  }
  for(const [id] of s.offline)lines.push(id+' 离线')
  for(const j of pending(s))lines.push(j.id+' 待投放')
  if(s.wip.length&&!lines.length)lines.push('仍有 '+s.wip.length+' 批在制')
  return lines.length?'<ul>'+lines.slice(0,6).map(v=>'<li>'+esc(v)+'</li>').join('')+
    (lines.length>6?'<li>另有 '+(lines.length-6)+' 项</li>':'')+'</ul>':''
}

function card(side,name,s,parts){
  const done=fulfilled(s)
  const orders=s.orders.map(o=>{
    const p=parts.get(o.sku)
    return `<div class="trial-order"><small>${esc(o.id)} · ${esc(p.label)} · ${esc(o.sku)}</small>
      <b>实收 / 需求　${o.good} / ${o.qty} ${esc(p.unit)}</b>
      <progress value="${o.good}" max="${o.qty}"></progress>
      <small>交期 ${time(o.due)}　${o.closed===false?'在制':(o.short?'已短结 ':'已入库 ')+time(o.closed)}</small></div>`
  }).join('')
  return `<section data-side="${side}">
    <strong>${side==='base'?'本次':'对照'} · ${esc(name)}</strong>
    <div class="trial-state" data-complete="${!!done}">${done?'已履约':s.orders.length?'未履约':'无已投放订单'}</div>
    ${orders}
    ${exceptions(s,parts)}
    <div class="trial-time">${done?'交付用时 '+time(finish(s)):'仿真截至 '+time(s.time_ms)}</div>
    <small>${s.seq} 条事件 · 返工 ${s.reworked} · 报废 ${s.scrap} · 在制 ${s.wip.length} 批</small>
  </section>`
}

function difference(a,b){
  const line=e=>e?`#${e.seq} · ${time(e.time_ms)} · ${esc(e.request_id)}<br>${esc(e.event.join(' · '))}`:'无后续事件'
  const count=Math.max(a.length,b.length)
  for(let i=0;i<count;i++){
    const x=a[i],y=b[i]
    if(!x||!y||x.time_ms!==y.time_ms||x.request_id!==y.request_id||JSON.stringify(x.event)!==JSON.stringify(y.event))
      return `<b>首个事件分歧</b><div class="trial-pair"><div>本次　${line(x)}</div><div>对照　${line(y)}</div></div>`
  }
  return '两次事件的时刻、请求和载荷一致'
}

// Keep the current run immutable. An archived scenario may differ from every
// saved input, so match by script and always use the run's own source.
export async function compareScenes({run,cases,modal,api}){
  const current=cases.find(c=>c.scenario===run.scenario)
  const baseName=run.scene||current?.title||'当前场景'
  const choices=cases.filter(c=>c.scenario!==run.scenario)
  const parts=new Map(run.model.parts.map(p=>[p.id,p]))
  const arrivals=run.events.filter(e=>e.event[0]==='supplied'&&e.time_ms>0)
  const options=arrivals.map(({event:[,,sku,qty],time_ms},i)=>
    `<option data-supply="${i}">${esc(sku)} × ${qty} · 从 ${time(time_ms)} 提前到起点</option>`)
  options.push(...choices.map(c=>`<option value="${esc(c.id)}">${esc(c.title)}</option>`))
  options.push('<option data-current>本次场景 · 修改输入</option>')
  modal('场景对比',`<p>${esc(run.model.name)} v${run.model.version} · 只改变场景输入，使用本次模型预演。不会修改草稿、保存记录或下发生产指令。</p>
    <label>对照场景<select id="experiment-scene">${options.join('')}</select></label>
    <details class="trial-edit"><summary>${svg('ChevronDown')}调整对照输入</summary>
      <textarea aria-label="对照场景输入" name="trial" rows="5" spellcheck="false" required></textarea></details>
    <div id="experiment-report" aria-live="polite"></div>`,'重新对比',()=>compare(),true)
  const report=$('experiment-report'), select=$('experiment-scene')
  const input=$('modal-form').elements.namedItem('trial')
  let version=0,chosen
  async function compare(early){
    const stamp=++version
    const scenario=input.value
    const label=early?select.selectedOptions[0].textContent:chosen?.scenario===scenario?chosen.title:'自定义输入'
    report.textContent='正在预演对照场景…'
    const trial=await api('/api/preview',{source:run.source,scenario,earlyReceipt:early?.request_id})
    if(stamp!==version||!report.isConnected||!$('dialog').open)return
    if(!trial.ok){report.textContent=trial.error;return}
    if(early)input.value=trial.scenario
    const lines=s=>s.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith(';'))
    const base=lines(run.scenario),changed=lines(trial.scenario??scenario)
    const diff=Array.from({length:Math.max(base.length,changed.length)},(_,i)=>i).find(i=>base[i]!==changed[i])
    const stimulus=diff===undefined?'输入相同':esc((base[diff]||'无').slice(0,124))+' → '+esc((changed[diff]||'无').slice(0,124))
    report.innerHTML=`<div id="experiment-verdict">${verdict(run.status,trial.status)}</div>
      <div id="experiment-input"><b>首处输入变化</b> ${stimulus}</div>
      <div class="trial-pair">${card('base',baseName,run.status,parts)}${card('trial',label,trial.status,parts)}</div>
      <div id="experiment-difference">${difference(run.events,trial.events)}</div>`
  }
  function load(){
    const option=select.selectedOptions[0]
    const early=arrivals[option.dataset.supply]
    const custom=option.hasAttribute('data-current')
    chosen=!custom&&!early&&choices.find(c=>c.id===select.value)
    input.closest('details').open=custom
    input.value=chosen?.scenario??run.scenario
    return compare(early)
  }
  input.oninput=()=>{version++;report.textContent='输入已变更，点击「重新对比」查看结果。'}
  if(select)select.onchange=load
  return load()
}

// Compare model alternatives with the exact same stimulus. Store small
// summaries, not full copies of every run's replay frames in the browser.
function metrics(run,trial,name,changes){
  const s=trial.status,ref=run.status
  const done=fulfilled(s),comparable=done&&fulfilled(ref)&&demand(s)===demand(ref)
  const finishAt=done?finish(s):null
  const moves=trial.events.filter(e=>e.event[0]==='departed')
  return {name,changes,finishAt,delta:comparable?finishAt-finish(ref):null,
    delivery:s.orders.map(o=>o.good+'/'+o.qty).join(' · ')||'无订单',
    peak:trial.frames.reduce((n,f)=>Math.max(n,f.wip_count),0),
    trips:moves.length,mm:moves.reduce((n,e)=>n+e.event[6],0),
    queue:s.performance.queues.find(q=>q.wait_ms>0),
    details:trial===run?'':difference(run.events,trial.events),source:trial.source}
}
function grid(rows){
  const max=rows.reduce((n,r)=>Math.max(n,r.finishAt??0),1)
  return `<div class="plan-row plan-head"><b>方案 / 订单实收</b><b>最后交付</b><b>相对基线</b><b>在制峰值</b><b>搬运</b><b>等待最长的能力组</b></div>`+
    rows.map((r,i)=>{
      const {delta,finishAt,queue}=r
      return `<section data-plan="${i}" data-delta="${delta??''}" data-mm="${r.mm}">
        <div class="plan-row"><div><b>${esc(r.name)}</b><small>${esc(r.delivery)}</small></div>
        <div>${finishAt===null?'未履约':time(finishAt)+'<progress max="'+max+'" value="'+finishAt+'"></progress>'}</div>
        <b class="${delta>0?'slower':delta<0?'faster':''}">${!i||delta===null?'—':delta===0?'不变':(delta>0?'+':'−')+time(Math.abs(delta))}</b>
        <div>${r.peak} 批</div><div>${r.trips} 趟<small>${r.mm/1000} m</small></div>
        <div>${queue?esc(queue.pool)+'<small>累计 '+time(queue.wait_ms)+'</small>':'—'}</div></div>
        ${i?`<details><summary>${svg('ChevronDown')}${esc(r.changes.join(' · '))}</summary>${r.details}
          <div><button type="button" class="btn" data-download="${i}">导出模型</button>
          <button type="button" class="btn" data-remove="${i}">移除方案</button></div></details>`:''}</section>`
    }).join('')
}
export function comparePlans({run,modal,api}){
  const model=run.model,layout=model.layouts[0],lanes=layout?.lanes??[]
  const ops=model.recipes.flatMap(r=>r.steps.map(step=>({recipe:r.id,step})))
  const options=(items,label)=>items.map((item,i)=>`<option value="${i}">${esc(label(item))}</option>`).join('')
  const field=(key,title,min=1,max=2147483647)=>`<label>${title}<input name="${key}" type="number" min="${min}" max="${max}" required></label>`
  const select=(key,title,items,label)=>`<label>${title}<select name="${key}"><option value="">沿用基线</option>${options(items,label)}</select></label>`
  const rows=[metrics(run,run,'当前基线',[])]
  const form=modal('多方案仿真对比',`<p>${esc(model.name)} v${model.version} · 锁定当前场景。每次从基线组合修改，在内存中预演。关闭后清空方案，不写入草稿、历史或生产。</p>
    <div class="plan-controls">
    ${lanes.length?`<div>${select('lane','布局与物流',lanes,l=>l.origin+' → '+l.destination)}
      <fieldset disabled><label>搬运<select name="enabled"><option value="on">启用</option><option value="off">关闭</option></select></label>
      ${field('x','终点 X · mm',0)}${field('z','终点 Z · mm',0)}${field('speed','mm/s',1,100000)}${field('slots','批位',1,1000)}</fieldset></div>`:'<p>当前模型未定义搬运通道，可比较资源和工序。</p>'}
    <div>${select('resource','资源日历',model.assets,a=>a.id+' · '+a.pool)}
      <fieldset disabled>${field('minutes','开班停用 · 分钟')}</fieldset></div>
    <div>${select('op','工艺与节拍',ops,o=>o.recipe+' · '+o.step.id)}
      <fieldset disabled>${field('cycle','单件或炉次 · ms')}</fieldset></div>
    </div>
    <div id="plan-grid" aria-live="polite"></div><p>仅同订单、同需求且全部履约时计算交付差。正值表示延后。展开方案查看首个事件分歧。</p>`,
    '运行并加入对比',submit,true)
  const input=form.elements,report=$('plan-grid'),problem=$('problem'),button=form.querySelector('[type=submit]')
  let serial=0
  const render=()=>{report.innerHTML=grid(rows)}
  render()
  report.onclick=e=>{
    const {remove,download}=e.target.dataset
    if(remove){rows.splice(+remove,1);render()}
    if(download){
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([rows[+download].source],{type:'text/plain;charset=utf-8'}))
      a.download='plan-'+download+'.scm'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    }
  }
  for(const k of ['lane','resource','op']){
    const control=input.namedItem(k)
    if(!control)continue
    control.onchange=()=>{
      const v=control.value
      control.closest('div').querySelector('fieldset').disabled=v===''
      if(v==='')return
      if(k==='lane'){
        const l=lanes[v],dest=layout.machines.find(m=>m.asset===l.destination)
        input.enabled.value='on'
        for(const key of ['speed','slots'])input[key].value=l[key]
        for(const key of ['x','z'])input[key].value=dest[key]
      }else if(k==='op')input.cycle.value=ops[v].step.cycle
      else input.minutes.value=10
    }
  }
  async function submit(d){
    if(button.disabled)return
    const m=structuredClone(model),changes=[]
    if(d.lane){
      const l=m.layouts[0].lanes[d.lane]
      const to=m.layouts[0].machines.find(o=>o.asset===l.destination)
      Object.assign(l,{enabled:d.enabled,speed:+d.speed,slots:+d.slots})
      Object.assign(to,{x:+d.x,z:+d.z})
      changes.push(l.id+' · '+l.destination+' ('+to.x+', '+to.z+') · '+(l.enabled==='on'?l.speed+' mm/s · '+l.slots+' 批位':'关闭'))
    }
    if(d.resource){
      const asset=m.assets[d.resource].id
      m.shiftOverrides.push({asset,start:0,until:+d.minutes*60000,mode:'closed'})
      changes.push(asset+' 停用 '+d.minutes+' 分钟')
    }
    if(d.op){
      const {recipe,step}=ops[d.op]
      m.recipes.find(r=>r.id===recipe).steps.find(s=>s.id===step.id).cycle=+d.cycle
      changes.push(recipe+' · '+step.id+' '+step.cycle+' → '+d.cycle+' ms')
    }
    if(JSON.stringify(m)===JSON.stringify(model)){problem.textContent='请至少调整一项模型参数';return}
    problem.textContent=''
    button.disabled=true
    button.textContent='正在编译和预演…'
    try{
      const compiled=await api('/api/compile',{model:m})
      if(!compiled.ok){problem.textContent=compiled.error;return}
      if(!form.isConnected||!$('dialog').open)return
      const trial=await api('/api/preview',{source:compiled.source,scenario:run.scenario})
      if(!trial.ok){problem.textContent=trial.error;return}
      if(!form.isConnected||!$('dialog').open)return
      rows.push(metrics(run,trial,'方案 '+(++serial),changes))
      render()
      report.lastElementChild.scrollIntoView({block:'nearest'})
    }finally{
      button.disabled=false
      button.textContent='运行并加入对比'
    }
  }
}
