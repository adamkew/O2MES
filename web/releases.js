import {esc} from './ui.js'

const actionName={initial:'启动',publish:'发布',rollback:'回滚'}
const button=(action,index,text)=>`<button class="btn" type="button" data-act="${action}" data-arg="${index}">${text}</button>`

export function releaseView(run,catalog,modal,apply,emit){
  const {revision,releases}=catalog
  const {name,version}=run.model
  const last=Math.max(0,...releases.filter(r=>r.name===name).map(r=>r.version))
  const summary=`${esc(name)} · v${version}`
  const note='<label>变更说明<input name="note" maxlength="100" required placeholder="说明本次变更的原因"></label>'
  const confirm=run.model.parts?'工厂切版前须清空在制、离线和隔离状态。已有流水将用新模型验证并保留，不兼容时会拒绝切版。':'切换要求当前没有在制工单和停派资源。系统会保留旧日志，新版本从空生产日志开始。'
  function list(){
    modal('版本发布',`
      <div class="engineering-heading">
        <div><small>待发布草稿</small><h2>${summary}</h2></div>
        ${version<=last?button('bump',0,'草稿升级至 v'+(last+1)):button('confirm-publish',0,'发布草稿')}
      </div>
      <p>发布前将重新编译模型，验证当前场景并检查现场状态。每个模型名称下的版本号递增。</p>
      <b>生产版本 · ${releases.length}</b>
      ${releases.map((row,i)=>`<div class="release-row">
        <span class="badge">R${row.revision}</span>
        <div><b>${esc(row.name)} · v${row.version} ${i?'':'　<em>当前生产</em>'}</b>
        <small>${esc(actionName[row.action])}${row.origin?'自 R'+row.origin:''} · ${new Date(row.created_ms).toLocaleString()} · ${esc(row.note)}</small></div>
        ${button('archive',row.revision,'生产回放')}${button('restore-draft',row.revision,'载入草稿')}
        ${i?button('confirm-rollback',i,'回滚'):''}
      </div>`).join('')}`,null,null,true)
  }
  list()
  return (action,index)=>{
    if(action==='bump'){
      const model=structuredClone(run.model)
      model.version=last+1
      apply(model)
    }else if(action==='confirm-publish'){
      modal('发布到生产',`<h3>${summary}</h3><p>当前生产 R${revision} → R${revision+1}。<br>${confirm}</p>${note}`,
        '确认发布',d=>emit('activate',{expected:revision,note:d.note,source:run.source,scenario:run.scenario}))
    }else if(action==='confirm-rollback'){
      const row=releases[+index]
      modal('回滚生产模型',`<h3>恢复 R${row.revision} · ${esc(row.name)} v${row.version}</h3>
        <p>本次回滚创建 R${revision+1}。历史工单不会重发。<br>${confirm}</p>${note}`,
        '确认回滚',d=>emit('rollback',{expected:revision,note:d.note,target:row.revision}))
    }
  }
}

// The audited API retains Unix timestamps. Playback positions on screen
// use elapsed time since the first command, on a new display-only copy.
export function elapsedArchive(run){
  const copy=structuredClone(run)
  const base=copy.events[0]?.time_ms??0
  for(const frame of [copy.status,...copy.frames]){
    frame.time_ms-=base
    for(const o of frame.orders){
      for(const key of ['released_ms','started_ms','ended_ms','closed','start','due']) if(typeof o[key]==='number') o[key]-=base
    }
  }
  for(const event of copy.events) event.time_ms-=base
  copy.status.mode='archive'
  return copy
}
