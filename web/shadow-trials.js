import {esc,svg} from './ui.js'
import {changedOperations,toCycle,scenarioTitle} from './shadow-tools.js'

const fmt=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:3})
const ms=n=>Math.abs(n)<1000?fmt(n)+' ms':fmt(n/1000)+' 秒'
const title=x=>x.recipe+' / '+x.op
const pretty=x=>esc(JSON.stringify(x,null,2))
const fieldNames={cycle:'节拍',setup:'准备时间',capacity:'容量',requires:'所需资源',control:'执行契约',semantic:'语义绑定',
  specifications:'质量规范',dedications:'原机要求',waitLimits:'等待期限',device:'设备回执',branches:'分支',rework:'返工',limit:'次数上限'}
const seriesName=s=>s.kind==='visit'?s.scope+' / '+s.step:s.scope+(s.step?' · '+s.step:'')
const stamp=m=>`工厂 v${m.metamodel} · ${esc(m.digest)}`
const options=(ops,option)=>ops.map((op,n)=>option(n,title(op)+' · '+op.cycle+' ms')).join('')
const paragraph=message=>`<p class="sv-warning">${esc(message)}</p>`

function modelTable(base,draft){
  const diffs=changedOperations(base.ir,draft.ir)
  const sections=[...new Set([...Object.keys(base.model),...Object.keys(draft.model)])].filter(k=>
    JSON.stringify(base.model[k])!==JSON.stringify(draft.model[k]))
  return `<section class="sv-card"><div class="sv-heading"><b>发布 R${base.revision} 与已保存草稿</b>
    <span class="sv-label">${diffs.length} 道工序有变化</span></div>
    <div class="sv-pair"><div><small>发布清单</small><p>${stamp(base.manifest)}</p></div>
    <div><small>草稿清单</small><p>${stamp(draft.manifest)}</p></div></div>
    ${!sections.length?'<p>规范化模型一致。可在假设推演中修改单道工序节拍。</p>':
      `<details><summary>模型字段差异 · ${esc(sections.join('、'))}</summary>${sections.map(k=>
        `<b>${esc(k)}</b><div class="sv-pair"><pre>${pretty(base.model[k])}</pre><pre>${pretty(draft.model[k])}</pre></div>`).join('')}</details>`}
    ${diffs.map(x=>`<details><summary>${esc(x.path.join(' / '))} · ${x.left&&x.right?esc(x.fields.map(k=>fieldNames[k]||k).join('、')):x.left?'移除':'新增'}</summary>
        <div class="sv-pair">${[x.left,x.right].map(r=>`<pre>${r?pretty(Object.fromEntries(x.fields.map(k=>[k,r[k]]))):'无此工序'}</pre>`).join('')}</div></details>`).join('')}
    </section>`
}

async function sourceComparison(ctx){
  const {panel,find,option,btn,active}=ctx
  const [profile,model]=await Promise.all([ctx.profile(),ctx.model()])
  ctx.check()
  const sets=profile.series
  const rules=new Map(model.rules)
  const source=ctx.summary
  const types=Object.entries(source.events).sort((a,b)=>b[1]-a[1])
  panel.insertAdjacentHTML('afterbegin',`<section class="sv-card"><div class="sv-heading">
    <b>源事件与冻结映射</b><small>${esc(model.observation)} · ${esc(source.session)}</small></div>
    <p>${model.manifest?'观测投影使用 '+stamp(model.manifest):'此来源提供点位观测，没有可执行的工艺路线。'}</p>
    <details><summary>${types.length} 类源事件 · ${types.filter(([k])=>!rules.has(k)).length} 类未映射 · 报告 #${source.observations}</summary>
      <table><thead><tr><th>消息类型</th><th>冻结规则</th><th>观测数</th></tr></thead>
      <tbody>${types.map(([k,v])=>`<tr><td>${esc(k)}</td><td>${esc(rules.get(k)||'未映射')}</td><td>${fmt(v)}</td></tr>`).join('')}</tbody></table></details>
    </section><section class="sv-card" id="sv-profile"><div class="sv-heading"><b>历史观测对照</b>
    <small>截至 #${fmt(ctx.locked)} · ${fmt(profile.open)} 次未结束访问不计时</small></div>
    ${sets.length?`<div class="sv-pair"><label>源对象与工序<select id="sv-series">${sets.map((s,n)=>option(n,seriesName(s)+' · '+s.count+' 次')).join('')}</select></label>
      <div id="sv-sample"></div></div><div id="sv-map"></div><div id="sv-threshold"></div>`:
    '<p>没有可配对的完整加工访问或数值点位。可在偏差诊断中检查缺失的证据。</p>'}</section>`)
  if(!sets.length)return
  let token=0
  const render=()=>{
    ++token
    const s=sets[+find('#sv-series').value],visit=s.kind==='visit'
    const unit=visit?'µs':s.step
    find('#sv-sample').innerHTML=`<small>最小 / 平均 / 最大 · ${esc(unit||'源读数')}</small>
      <p>${fmt(s.min)} / <b>${fmt(s.mean)}</b> / ${fmt(s.max)}</p>`
    const link=visit&&active.ir
    find('#sv-map').innerHTML=link?`<p>将一次完整访问映射到本项目的一道工序。请先确认产品、工艺与时间口径可比。映射仅用于本次实验。</p>
      <div class="sv-pair"><label>对照工艺与工序<select id="sv-op"><option value="">选择已发布工序</option>${options(active.ir,option)}</select></label>
      <label>每次访问包含的节拍数<input id="sv-qty" type="number" min="1" step="1" value="1"></label></div>
      <div id="sv-mapped"></div>`:''
    find('#sv-threshold').innerHTML=`<div class="sv-controls"><label>假设上限 · ${esc(unit||'源读数')}<input id="sv-limit" type="number" step="any" value="${Math.round(s.mean*1000)/1000}"></label>
      ${btn('threshold','按原始样本复核','ChartColumn')}</div><div id="sv-limit-result" aria-live="polite"></div>`
    const clear=()=>{++token;find('#sv-limit-result').textContent=''}
    find('#sv-limit').oninput=clear
    find('[data-v=threshold]').onclick=async()=>{
      clear()
      const id=token,threshold=find('#sv-limit').valueAsNumber,output=find('#sv-limit-result')
      if(!Number.isFinite(threshold)){output.textContent='请填写有效上限';return}
      output.textContent='正在复核样本…'
      try{
        const result=await ctx.profile(threshold)
        ctx.check()
        if(id!==token)return
        const row=result.series.find(x=>x.kind===s.kind&&x.scope===s.scope&&x.step===s.step)
        output.innerHTML=`超过假设上限 <b>${row.above} / ${row.count}</b> 次 · 等于上限不计入。
          ${row.first_above?`<button type="button" data-jump="${row.first_above}">首条超限 #${row.first_above} ${svg('ArrowRight')}</button>`:''}`
      }catch(err){if(id===token)output.textContent=err.message}
    }
    if(link){
      const map=()=>{
        clear()
        const index=find('#sv-op').value,box=find('#sv-mapped')
        if(!index){box.replaceChildren();return}
        const op=active.ir[+index],qty=find('#sv-qty').valueAsNumber
        const cycle=toCycle(s.mean,op,qty)
        if(cycle===null){box.innerHTML=paragraph('请检查节拍数和准备时间。样本不足以推算有效的整毫秒节拍。');return}
        const planned=op.setup+op.cycle*qty
        find('#sv-limit').value=planned*1000
        box.innerHTML=`<p>模型标称 ${ms(planned)}，实测均值 ${ms(s.mean/1000)}，差值 ${ms(s.mean/1000-planned)}。扣除准备时间后，候选节拍为 ${cycle} ms。</p>
          ${btn('adopt','带入假设推演','ArrowRight','primary')}`
        find('[data-v=adopt]').onclick=()=>ctx.adopt({index:+index,cycle,note:source.session+' · '+seriesName(s)+' · '+s.count+' 次访问，按每次 '+qty+' 个节拍换算'})
      }
      find('#sv-op').onchange=find('#sv-qty').oninput=map
    }
  }
  find('#sv-series').onchange=render
  render()
}
// These proofs come from verify-history in the factory kernel. A newer
// result cannot be mixed with the event numbers of a paused live view.
async function projectEvidence(ctx){
  const s=ctx.live?await ctx.read('live',{query:'result'}):ctx.status
  ctx.check()
  if(ctx.live&&(s.seq!==ctx.locked||s.revision!==ctx.active.revision)){
    ctx.panel.insertAdjacentHTML('afterbegin',paragraph('现场已经变化，请刷新后重新核对派工凭据。'))
    return
  }
  const proof=s.verification
  if(!proof)return
  // Operations counts all dispositions. The kernel's independent quality
  // check applies only to dispatches carrying an inspection standard.
  const kpi=s.operations?.indicators
  const dispatches=proof.evidence
  const name=ctx.live?'现场':ctx.source==='@preview'?'场景 '+ctx.scene:'归档 '+ctx.source.slice(1)
  ctx.panel.insertAdjacentHTML('afterbegin',`<section class="sv-card" id="sv-proofs"><div class="sv-heading">
    <b>${esc(name)} · 内核核对执行凭据</b><small>截至 #${fmt(ctx.locked)} · ${stamp(s.manifest)}</small></div>
    ${kpi?`<div class="shadow-source" aria-label="同一截面的制造运营实绩">
      <span>生产完工 ${fmt(kpi.production.completed)} 单</span><span>质量处置 ${fmt(kpi.quality.decisions)} 次</span>
      <span>库存待复核 ${fmt(kpi.inventory.pending_counts)} 笔</span><span>维修闭环 ${fmt(kpi.maintenance.closed)} 单</span>
    </div>`:''}
    <p>已核对 ${fmt(proof.checked)} 次派工，其中 ${fmt(proof.bound)} 次有资源语义绑定。按工序检验标准核对 ${fmt(proof.quality)} 次质量处置。</p>
    ${dispatches.length?`<label>按令牌定位工序与资源<select id="sv-token">${dispatches.map(x=>ctx.option(x.seq,
      '#'+x.seq+' · '+title(x)+' · '+x.machine+' · '+x.worker+' · 令牌 '+x.token)).join('')}</select></label>
      <div><button type="button" data-jump="${dispatches[0].seq}">定位派工证据 ${svg('ArrowRight')}</button></div>`:
      '<small>当前截面没有可定位的绑定派工。</small>'}</section>`)
  if(dispatches.length)ctx.find('#sv-token').onchange=ev=>{ctx.find('#sv-proofs button').dataset.jump=ev.target.value}
}
export async function comparison(ctx){
  const draft=await ctx.read('compile',{source:ctx.project.source})
  ctx.check()
  ctx.panel.innerHTML=ctx.active.ir?modelTable(ctx.active,draft):
    `<section class="sv-card"><b>发布路线与已保存草稿</b><p>${draft.source===ctx.active.source?'模型一致':'模型已变化'}</p>
     <div class="sv-pair"><pre>${esc(ctx.active.source)}</pre><pre>${esc(draft.source)}</pre></div></section>`
  if(ctx.external)await sourceComparison(ctx)
  else if(ctx.active.ir)await projectEvidence(ctx)
}

function results(x){
  const live=!!x.calibration
  const a=x.baseline,b=x.candidate
  const time=r=>live?r.elapsed_ms:r.time_ms
  const gain=live?x.gain_ms:a.fulfilled&&b.fulfilled?time(a)-time(b):false
  const longest=Math.max(1,time(a),time(b))
  const branch=(name,r)=>`<div class="sv-branch"><b>${name}</b><div><i style="width:${time(r)*100/longest}%"></i></div>
    <strong>${ms(time(r))}</strong><small>${r.fulfilled?'已履约':'未履约'} · ${live?'新增':'成品'} ${live?r.added:r.serial} · 在制 ${r.open} · ${fmt(live?r.events:r.seq)} 条事件</small></div>`
  const delta=gain===false?'未同时履约或需求不一致，不能比较交付耗时':gain===0?'交付耗时相同':(gain>0?'候选提前 ':'候选延后 ')+ms(Math.abs(gain))
  const diff=(label,item)=>item?`<details><summary>${label} · ${esc(item.after?.op||item.before?.op||'#'+(item.after?.seq??item.before?.seq))}</summary>
    <div class="sv-pair"><pre>${pretty(item.before)}</pre><pre>${pretty(item.after)}</pre></div></details>`:`<p>${label} · 一致</p>`
  return `<div class="sv-heading"><b>${delta}</b><small>R${x.revision} · ${live?'现场截面 #'+x.from_seq:'场景 '+esc(x.scene)}</small></div>
    ${branch('基准',a)}${branch('候选',b)}
    ${live?`<p>校准训练 ${x.calibration.train} 次，留出验证 ${x.calibration.holdout} 次</p>`:
      diff('工序首处变化',x.first_ir)+diff('事件首处分歧',x.first_event)+diff('状态帧首处分歧',x.first_frame)}`
}

export async function experiment(ctx){
  const {panel,find,active,btn,project,option,read,check}=ctx
  if(!active.ir){
    panel.innerHTML=paragraph('工艺节拍与在制推演需要完整的 factory 项目。请切换到精密或 SMT 工厂。')
    return
  }
  const canForecast=!!active.model.executions?.length
  panel.innerHTML=`<section class="sv-card"><div class="sv-heading"><b>隔离实验 · R${active.revision}</b><small>不保存草稿、仿真或生产事件</small></div>
    <div class="sv-pair"><label>推演方式<select id="sv-kind"><option value="cycle">改变单道工序节拍</option>
      <option value="draft">发布版与已保存草稿</option>${canForecast?option('forecast','从当前现场截面分支'):''}</select></label>
    <label id="sv-case-label">共同输入场景<select id="sv-trial-case">${project.cases.map(x=>option(x.id,scenarioTitle(x))).join('')}</select></label></div>
    <div id="sv-input"></div><div class="sv-controls">${btn('run','运行对照','Play','primary')}</div></section>
    <section class="sv-card" id="sv-result" aria-live="polite" hidden></section>`
  const kind=find('#sv-kind'),which=find('#sv-trial-case'),input=find('#sv-input'),run=find('[data-v=run]'),result=find('#sv-result')
  let generation=0,anchor=null
  which.value=ctx.scene
  if(ctx.live&&ctx.locked&&canForecast&&!ctx.candidate)kind.value='forecast'
  function invalidate(){
    generation++
    result.hidden=true
    result.replaceChildren()
  }
  const fill=async()=>{
    invalidate()
    const id=generation
    run.disabled=false
    find('#sv-case-label').hidden=false
    if(kind.value==='forecast'){
      run.disabled=true
      input.textContent='读取现场截面…'
      try{
        const s=await read('live',{query:'status'})
        check()
        if(id!==generation)return
        if(s.revision!==active.revision)throw Error('生产已切版，请刷新')
        anchor=s.seq
        find('#sv-case-label').hidden=!!anchor
        const start=anchor?'(scenario)':project.cases.find(x=>x.id===which.value).scenario
        input.innerHTML=`<p>复制现场截面 #${anchor}，在制 ${s.wip.length} 批。只追加相对毫秒的后续场景。现场变化后需重新读取。</p>
          <div class="sv-pair">${['基准','候选'].map((k,i)=>`<label>${k}输入<textarea id="sv-script-${i}" rows="7" spellcheck="false">${esc(start)}</textarea></label>`).join('')}</div>
          <label>历史工时<select id="sv-cal"><option value="no">采用标称工时</option><option value="yes">按已完成记录校准</option></select></label>`
        run.disabled=false
      }catch(ex){input.textContent=ex.message}
    }else if(kind.value==='draft'){
      input.innerHTML='<p>用同一份场景分别运行发布模型和已保存的 Studio 草稿，比较工序、事件和状态帧。</p>'
    }else{
      input.innerHTML=`<div class="sv-pair"><label>工艺与工序<select id="sv-trial-op">${options(active.ir,option)}</select></label>
        <label>候选节拍 · ms<input id="sv-cycle" type="number" min="1" step="1"></label></div><p id="sv-basis"></p>`
      const op=find('#sv-trial-op'),cycle=find('#sv-cycle')
      const seed=()=>{
        const item=active.ir[+op.value]
        cycle.value=Math.max(1,Math.round(item.cycle*.9))
        find('#sv-basis').textContent='基准节拍 '+item.cycle+' ms。候选默认缩短约 10%，可直接修改。只对所选工艺的该道工序生效。'
      }
      op.onchange=seed
      seed()
      if(ctx.candidate){
        op.value=ctx.candidate.index
        cycle.value=ctx.candidate.cycle
        find('#sv-basis').textContent='来自 '+ctx.candidate.note+'。试算采用所选项目场景，外部观测不会作为生产指令输入。'
        cycle.oninput=()=>{find('#sv-basis').textContent='已手动修改候选节拍。'}
      }
    }
  }
  panel.oninput=invalidate
  kind.onchange=fill
  which.onchange=()=>{if(kind.value==='forecast')fill()}
  run.onclick=async()=>{
    const id=++generation
    run.disabled=true
    result.hidden=false
    result.textContent='正在运行两个独立分支…'
    try{
      let data
      if(kind.value==='forecast'){
        data=await read('forecast',{expected:active.revision,seq:anchor,calibrated:find('#sv-cal').value==='yes',
          scenario:find('#sv-script-0').value,candidate:find('#sv-script-1').value})
      }else{
        const req={expected:active.revision,digest:active.manifest.digest,generation:project.generation,kind:kind.value,scene:which.value}
        if(kind.value==='cycle'){
          const {recipe,op}=active.ir[+find('#sv-trial-op').value]
          Object.assign(req,{recipe,op,cycle:find('#sv-cycle').valueAsNumber})
          if(!Number.isSafeInteger(req.cycle)||req.cycle<1)throw Error('请填写正整数毫秒')
        }
        data=await read('validation',req)
      }
      check()
      if(generation===id)result.innerHTML=results(data)
    }catch(ex){if(generation===id)result.innerHTML=paragraph(ex.message)}
    finally{run.disabled=false}
  }
  await fill()
}
