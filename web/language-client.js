// Pin a single server generation across reads, preparation and the ordinary
// draft command. In particular never fall back to a source save on rejection.
import {api,request,workspace} from './projects.js'
import {resolveDraft} from './draft-save.js'

export function languageClient(run,form){
  const project=workspace(),{id,selected,generation:expected}=project
  const base={project:id,expected,selected},slot='mes-draft:'+id
  const current=()=>form.isConnected&&form.closest('dialog').open&&workspace()===project&&
    project.generation===expected&&project.selected===selected&&run.source===project.source
  const call=(action,data={})=>api('/api/language',{...data,project:id,expected,action},id)
  const resolve=()=>resolveDraft(id,api,sessionStorage)
  async function save({action,data,preview},unchanged=()=>true){
    const valid=()=>current()&&unchanged()
    if(!valid())throw Error('工程依据已变化，请保留提案并重新核对。')
    // Resolve an earlier confirmation before preparing another ticket. A
    // stale reply never removes a newer lookup handle from this tab.
    if(sessionStorage.getItem(slot)){
      const ack=await resolve()
      if(ack){
        throw Error(ack.state==='committed'?`已保存至草稿第 ${ack.generation} 代，请刷新工程。本次未提交。`:'上次确认已过期，请重新预审。')
      }
      throw Error('上次保存仍待核对，请保留输入。本次未提交。')
    }
    const r=await call(action==='preview'?'prepare':action.replace(/-preview$/,'-prepare'),data)
    if(!r.ok)throw Error(r.error)
    if(!valid()||!r.valid||!r.draft||r.source!==preview.source||r.draft.intent.source!==preview.source||
       r.draft.intent.scenario!==(preview.scenario??run.scenario)||r.draft.intent.selected!==selected||
       r.manifest.digest!==preview.manifest.digest||['diff','parents','origin','diagnostics','rulebook','inverseOf'].some(k=>
         JSON.stringify(r[k])!==JSON.stringify(preview[k])))throw Error('复核结果变化，未提交。请重新预审。')
    const reply=await new Promise(done=>request('/api/draft',{base,intent:r.draft.intent,prepared:r.draft},done,valid))
    if(!reply.ok)throw Error(reply.error)
    reply.linkedPrior=run.source
    reply.linkedOperation=r.operation||'change'
    return reply
  }
  return {call,current,save,slot,resolve}
}
