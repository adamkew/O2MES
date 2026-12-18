import {workspace,projectId,api} from './projects.js'
import {$,esc} from './ui.js'
const landing=new URLSearchParams(location.search)
const playback=['preview','record','archive']
export function hasPlayback(){return playback.includes(landing.get('source'))}
export function stamp(q,mode,run){
  for(const key of ['source','at','record','generation'])q.delete(key)
  if(!['sim','history'].includes(mode))return
  const archive=mode==='history'&&run.revision
  q.set('source',archive?'archive':run.id?'record':'preview')
  if(archive||run.id)q.set('record',archive||run.id)
  else q.set('generation',workspace().generation)
  q.set('at',Math.round(+$('scrub').value))
}
export function savePosition(){
  const u=new URL(location.href)
  if(!playback.includes(u.searchParams.get('source')))return
  u.searchParams.set('at',Math.round(+$('scrub').value))
  if(u.href!==location.href)history.replaceState(history.state,'',u)
}
let restoring=false
export function restorePlayback(emit,fail){
  const source=landing.get('source'),key=landing.get('record')
  if(source==='preview'&&String(workspace().generation)!==landing.get('generation'))
    return fail('草稿已更新，无法还原原预演。请核对版本后重新预演。')
  if(source!=='preview'&&!(source==='record'?/^[a-zA-Z0-9-]+$/:/^[1-9][0-9]*$/).test(key||''))
    return fail('回放标识不完整，请重新选择历史记录。')
  restoring=true
  if(source==='preview')emit('mode','sim')
  else emit(source==='record'?'open-run':'archive',key)
}
export function restoreCursor(mode,emit){
  if(!restoring||!['sim','history'].includes(mode))return
  restoring=false
  queueMicrotask(()=>{
    const at=Number(landing.get('at'))
    emit('seek',Number.isFinite(at)&&at>=0?at:0)
    savePosition()
    if(landing.get('product')==='runtime')emit('desk','engine')
  })
}
export function journal(revision){
  return (workspace().drill?'独立演练':'项目生产日志')+' R'+revision
}
export function drill(modal,fail){
  const source=workspace()
  modal('创建独立演练',`<p>从「${esc(source.name)}」已保存草稿和场景创建新项目。演练从空日志开始，不复制现场工单。所有回执只写入副本。</p>
    <label>演练项目名称<input required maxlength="100" name="name" value="${esc(source.name.slice(0,67))} · 演练 ${new Date().toLocaleString('zh-CN')}"></label>`,
    '创建并进入演练',async ({name})=>{
      const submit=$('modal-form').querySelector('[type=submit]')
      if(submit.disabled)return
      submit.disabled=true
      const result=await api('/api/projects',{copy:projectId,name,drill:true})
      if(!result.ok){submit.disabled=false;return fail(result.error)}
      location.assign('/?product=operations&project='+encodeURIComponent(result.id))
    })
}
let offline=false
export const disconnected=()=>offline
export function connectivity(failed){
  offline=failed
  const banner=$('connection-warning')
  banner.hidden=!failed
  if(failed)banner.textContent='连接中断 · 页面为上次快照，暂不可提交。恢复连接后请核对回执。'
  const selector='[data-task=dispatch-info],[data-task=ops-task],[data-task=outage],[data-task=clock],[data-act=execution-action],[data-act=clock],[data-act=dispatch-info],#studio.live [data-act=primary]'
  const form=$('modal-form')
  if(form?.querySelector('.write-context')){
    const warning=form.querySelector('.write-context')
    if(failed&&!warning.dataset.saved){
      warning.dataset.saved=warning.textContent
      warning.textContent='连接中断 · 请等待重连后核对任务。'
    }else if(!failed&&warning.dataset.saved){
      warning.textContent=warning.dataset.saved
      delete warning.dataset.saved
    }
  }
  if(failed){
    document.querySelectorAll(selector+',#modal-form:has(.write-context) button[type=submit],#studio.live [data-command]').forEach(b=>{
      if(!b.disabled){b.disabled=true;b.dataset.disconnected='1'}
    })
  }else document.querySelectorAll('[data-disconnected]').forEach(b=>{b.disabled=false;delete b.dataset.disconnected})
}
