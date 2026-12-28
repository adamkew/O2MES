// Capture before the asynchronous compile, not when the POST is constructed.
// The same object also carries the original scenario for undo/redo.
export function captureEdit(project,spec){
  const {input,route,step,scenario,selected,new_title,cases}=spec
  return {input:structuredClone(input),route,step,scenario,new_title,cases:structuredClone(cases),
    selected:selected??project.selected,
    base:{project:project.id,expected:project.generation,selected:project.selected}}
}

export function draftData(compiled,spec){
  const {base,scenario,selected,new_title,cases}=spec
  return {base,intent:{source:compiled.source,scenario,selected,new_title,cases,expected:base.expected}}
}

function same(a,b){
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]))
}
const failed=error=>({ok:false,error})
const changed=()=>failed('项目或场景已变化，请保留输入并重新核对。')

// Only store a lookup handle in this tab. Never retry a write after response
// loss. A status read may explain an old save; it cannot apply an old preview.
export async function resolveDraft(project,api,storage){
  const slot='mes-draft:'+project,pending=storage.getItem(slot)
  if(!pending)return null
  const status=await api('/api/draft/status',{confirmation:pending},project)
  if(!status.ok||status.confirmation!==pending||status.projectId!==project||
     !['committed','stale'].includes(status.state)||storage.getItem(slot)!==pending)return null
  storage.removeItem(slot)
  return status
}
export async function saveDraft({base,intent,prepared,inverseOf,redo},api,workspace,storage,current=()=>true){
  const project=workspace()
  const valid=()=>project===workspace()&&project.id===base.project&&project.generation===base.expected&&
    project.selected===base.selected&&current()
  if(!valid()||intent.expected!==base.expected)return changed()
  const slot='mes-draft:'+base.project
  if(storage.getItem(slot)){
    const status=await resolveDraft(base.project,api,storage)
    if(status){
      return failed(status.state==='committed'?`上次保存已提交至草稿第 ${status.generation} 代，请刷新核对。本次未保存。`:
        '上次确认已过期，请刷新并重新核对。本次未保存。')
    }
    return failed('上次草稿保存结果仍待核对，本次未提交。请保留输入。')
  }
  if(inverseOf){
    if(project.source!==inverseOf)return changed()
    const priorCases=structuredClone(project.cases)
    const inverse=await api('/api/language',{project:base.project,expected:base.expected,action:redo?'redo-prepare':'undo-prepare'})
    if(!inverse.ok)return inverse
    prepared=inverse.draft
    if(!inverse.valid||!prepared||prepared.intent.source!==intent.source||prepared.intent.selected!==intent.selected||
       prepared.intent.scenario!==intent.scenario||!same(project.cases,priorCases)||
       !same(priorCases.map(c=>c.id===intent.selected?{...c,scenario:intent.scenario}:c),intent.cases)||!valid())return changed()
    intent=prepared.intent
  }
  const frozen=JSON.parse(JSON.stringify(intent))
  // A language review already has a linked confirmation. Preparing again
  // through the generic path would discard the object lineage and rulebook.
  const review=prepared??await api('/api/draft/prepare',structuredClone(frozen))
  if(!review.ok)return review
  const {confirmation}=review
  if(!valid()||storage.getItem(slot)||review.projectId!==base.project||typeof confirmation!=='string'||!confirmation||
     !same(review.intent,frozen)||!same(frozen,JSON.parse(JSON.stringify(intent))))return changed()
  storage.setItem(slot,confirmation)
  const result=await api('/api/draft',{...frozen,confirmation})
  if(result.offline)return {...result,error:'草稿保存结果未知。请保留输入，恢复连接后再次点击保存将仅核对原请求。'}
  if(result.ok===false){storage.removeItem(slot);return result}
  if(result.ok!==true||result.projectId!==base.project||result.confirmation!==confirmation||result.state!=='committed'||
     result.generation!==base.expected+1)return failed('保存回执不匹配，请核对原请求。')
  storage.removeItem(slot)
  if(!valid()||!result.source||!result.cases||result.selected!==frozen.selected)
    return failed('草稿已提交，但当前内容已变化，请保留输入并刷新核对。')
  if(inverseOf){result.linkedPrior=inverseOf;result.linkedOperation=redo?'redo':'undo'}
  return result
}
