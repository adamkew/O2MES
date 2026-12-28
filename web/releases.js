import {esc,$} from './ui.js'
import {baseline} from './selection.js'
import {api,workspace} from './projects.js'

const actionName={initial:'启动',publish:'发布',rollback:'回滚'}
const button=(action,index,text)=>`<button class="btn" type="button" data-act="${action}" data-arg="${index}">${text}</button>`

export function releaseView(run,catalog,modal,apply,emit){
  const {revision,releases}=catalog
  const draftGeneration=catalog.production?undefined:workspace().generation
  const {name,version}=run.model
  const last=Math.max(0,...releases.filter(r=>r.name===name).map(r=>r.version))
  const summary=`${esc(name)} · v${version}`
  const note='<label>变更说明<input name="note" maxlength="100" required placeholder="说明本次变更的原因"></label>'
  const confirm=run.model.parts?'工厂切版前核对在制、离线与隔离状态。历史流水按原发布模型逐段验证。':'切换要求当前没有在制工单和停派资源。系统保留旧日志，新版本从空日志开始。'
  function review(target){
    const proposed=target?`恢复生产版本 R${target}`:summary
    modal('申请生产变更',`<h3>${proposed}</h3><p>${revision?'从 R'+revision+' 创建 R'+(revision+1):'项目尚未投产，首次发布将创建 R1'}。${!workspace().asset&&!workspace().derivation?'按本次模型和试制场景验收':'按项目验收要求执行场景'}，并核对在制和库存。</p>
      <label>申请人<input name="author" required maxlength="100"></label>${note}
      ${catalog.production&&workspace().derivation?'<label>现场绑定确认单号<input name="siteConfirmation" required maxlength="100"></label>':''}
      ${revision?'<label>在制订单处理<select name="wip"><option value="block">等待所有订单完结</option><option value="pin">沿用原工时，仅切换后续订单工时</option></select></label>':''}`,
      '运行回归验收',async form=>{
        const btn=$('modal-form').querySelector('[type=submit]')
        btn.disabled=true
        btn.textContent='场景验收中…'
        const change={...form,expected:revision,...(target?{target}:{source:run.source,scenario:run.scenario,draftGeneration})}
        const gate=await api('/api/qualify',change)
        if(!btn.isConnected||!$('dialog').open)return
        if(!gate.ok){
          btn.textContent='重新验收';btn.disabled=false
          $('problem').textContent=gate.error;return
        }
        const {pass,results,impact,reviewScope:scope}=gate
        const items=xs=>esc(xs.map(x=>x.join(' · ')).join('，')||'无')
        const values=xs=>esc(xs?.map(v=>v===true?'完成':v===false?'未完成':v).join(' / ')??'—')
        modal(pass?'验收通过 · 复核变更':'验收未通过',`
          <h3>${proposed} · ${results.filter(r=>r.pass).length} / ${results.length}</h3>
          <p>申请人 ${esc(gate.author)}　${esc(form.note)}</p>
          ${gate.siteReview?`<p>现场绑定 · ${esc(gate.siteReview.reference)} · ${gate.siteReview.stations.length} 台设备，${gate.siteReview.people.length} 名员工</p>`:''}
          ${(gate.appCoverage||[]).map(a=>`<p>制造应用 · ${esc(a.id)} v${a.revision} · ${a.documents.length} 张单据<br>${a.edges.map(e=>esc(e.edge+' × '+e.count+' · '+(e.events.map(x=>'#'+x).join('、')||'未覆盖'))).join('　')}</p>`).join('')}
          ${(gate.upgrades||[]).map(c=>`<p>标准升级 · ${esc(c.recipe+' / '+c.step+' · '+c.from+' → '+c.to)}<br>${esc(c.digest)} · ${esc(c.actual.join('、')||'未覆盖')}
            ${c.observations.map(x=>`<br>试制点数 · ${esc(x.actor+' / '+x.code+' × '+x.qty+' / '+x.reference)}`).join('')}</p>`).join('')}
          <p>变更前 · ${items(impact.before)}<br>变更后 · ${items(impact.after)}</p>
          ${scope?`<details open><summary>建议复核范围 · 现场事件 #${scope.at}</summary>
            <p>物料及上层产品 · ${esc(scope.products.join('、')||'无')}<br>
            候选资源 · ${esc(scope.resources.join('、')||'无')}<br>
            未结订单 · ${items(scope.orders)}</p>
            <p>共享规则变化按全厂列出。提交前会重新核对现场状态。</p></details>`:''}
          <p>依次核对履约、序列号、返工与报废。展开场景可查看用料和关键事件。</p>
          <div class="gate-cases"><table><thead><tr><th>场景</th><th>预期</th><th>实际</th><th>判定</th></tr></thead>
          <tbody>${results.map(r=>`<tr data-pass="${r.pass}"><td>${r.checks?.length?`<details><summary>${esc(r.id)} · ${r.checks.length} 项</summary>
            ${r.checks.map(c=>`<small>${c.metric==='events'?'事件':'消耗'} ${esc(c.key)} · ${esc(c.actual)} / ${esc(c.expected)}</small>`).join('<br>')}</details>`:esc(r.id)}</td><td>${values(r.expected)}</td>
          <td>${r.error?esc(r.error):values(r.actual)}</td><td>${r.pass?'通过':'失败'}</td></tr>`).join('')}</tbody></table></div>
          ${pass?'<label>独立复核人<input name="reviewer" maxlength="100" required></label>':''}`,
          pass?(target?'确认回滚':'确认发布'):null,
          d=>emit(target?'rollback':'activate',{...change,gate:gate.id,reviewer:d.reviewer}),true)
      })
  }
  function list(){
    modal('版本发布',`
      <div class="engineering-heading">
        <div><small>待发布草稿</small><h2>${summary}</h2></div>
        ${version<=last?button('bump',0,'草稿升级至 v'+(last+1)):button('confirm-publish',0,'发布草稿')}
      </div>
      <div id="baseline-operation" class="op-focus"></div>
      <p>发布前将重新编译模型，验证当前场景并检查现场状态。每个模型名称下的版本号递增。载入草稿会选中与发布时相同的场景，找不到时会另存一份。</p>
      ${catalog.production?'':'<small>演示模式 · 此目录的发布和运行记录仅供本机试用。</small>'}
      <div class="engineering-heading"><b>生产版本 · ${releases.length}</b>
        ${revision&&run.model.parts?button('desk','runtime','在 Runtime 核对 R'+revision):''}</div>
      ${releases.map((row,i)=>`<div class="release-row">
        <span class="badge">R${row.revision}</span>
        <div><b>${esc(row.name)} · v${row.version} ${i?'':'　<em>当前生产</em>'}</b>
        <small>${esc(actionName[row.action])}${row.origin?'自 R'+row.origin:''} · ${new Date(row.created_ms).toLocaleString()} · ${esc(row.note)}</small>
        ${row.evidence?.qualification?`<small>回归 ${row.evidence.qualification.results.length} 项 · ${esc(row.evidence.qualification.author)} 申请 · ${esc(row.evidence.qualification.reviewer||'自动验收')}</small>`:''}</div>
        ${button('archive',row.revision,'生产回放')}${button('restore-draft',row.revision,'载入草稿')}
        ${i?button('confirm-rollback',i,'回滚'):''}
      </div>`).join('')}`,null,null,true)
    baseline(document.getElementById('baseline-operation'),run.model,revision)
  }
  list()
  return (action,index)=>{
    if(action==='bump'){
      const model=structuredClone(run.model)
      model.version=last+1
      apply(model)
    }else if(action==='confirm-publish'){
      if(run.model.parts)return review()
      modal('发布到生产',`<h3>${summary}</h3><p>当前生产 R${revision} → R${revision+1}。<br>${confirm}</p>${note}`,
        '确认发布',d=>emit('activate',{expected:revision,note:d.note,source:run.source,scenario:run.scenario}))
    }else if(action==='confirm-rollback'){
      const row=releases[+index]
      if(run.model.parts)return review(row.revision)
      modal('回滚生产模型',`<h3>恢复 R${row.revision} · ${esc(row.name)} v${row.version}</h3>
        <p>本次回滚创建 R${revision+1}。历史工单不会重发。<br>${confirm}</p>${note}`,
        '确认回滚',d=>emit('rollback',{expected:revision,note:d.note,target:row.revision}))
    }
  }
}

// Releases carry the validated script, not a mutable scenario ID. Match
// the original text and never overwrite a different scenario in the draft.
export function restoreDraft({source,scenario,revision}){
  const {cases,selected}=workspace()
  const match=cases.find(c=>c.id===selected&&c.scenario===scenario)??cases.find(c=>c.scenario===scenario)
  const edit={input:{source},scenario,route:0,step:0}
  if(match)return {...edit,selected:match.id}
  const prefix='发布场景 R'+revision
  let title=prefix,n=1
  while(cases.some(c=>c.title===title))title=prefix+' · '+(++n)
  return {...edit,selected:crypto.randomUUID(),new_title:title}
}

// The audited API retains Unix timestamps. Playback positions on screen
// use elapsed time since the first command, on a new display-only copy.
export function elapsedArchive(run){
  const copy=structuredClone(run)
  const base=copy.events[0]?.time_ms??0
  for(const frame of [copy.status,...copy.frames]){
    frame.time_ms-=base
    for(const lot of frame.scene?.lots??[])if(lot.move){lot.move.start-=base;lot.move.due-=base}
    for(const o of frame.orders){
      for(const key of ['released_ms','started_ms','ended_ms','closed','start','due']) if(typeof o[key]==='number') o[key]-=base
    }
  }
  for(const event of copy.events) event.time_ms-=base
  copy.status.mode='archive'
  return copy
}
