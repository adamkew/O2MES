import {api,projectId} from './projects.js'

const key='o2mes:focus:'+projectId
export function selectOperation(recipe,step){
  if(recipe&&step)sessionStorage.setItem(key,JSON.stringify([recipe.id,step.id]))
}
export function selection(model){
  const [path,name]=JSON.parse(sessionStorage.getItem(key)||'[]')
  const recipe=model.recipes?.find(x=>x.id===path)
  const op=recipe?.steps.find(x=>x.id===name)
  if(op)return {recipe,op}
}

const cycle=op=>op?(op.cycle/1000)+' 秒 / '+(op.batches?.length?'批':op.kind==='heat'?'炉':'件'):'未配置'
export function focusLabel(model){
  const item=selection(model)
  return item?item.recipe.id+' · '+item.op.id+' · '+cycle(item.op):''
}

export async function baseline(node,model,revision){
  const focus=selection(model)
  if(!node||!focus)return
  node.textContent='核对 '+focusLabel(model)
  if(!revision)return
  const [active,status]=await Promise.all([api('/api/active'),api('/api/live',{query:'status',revision})])
  if(!node.isConnected)return
  if(!active.ok||!status.ok||active.revision!==revision||status.revision!==revision){
    node.textContent+=' · 生产版无法确认，请刷新版本目录'
    return
  }
  const before=active.model.recipes.find(r=>r.id===focus.recipe.id)?.steps.find(s=>s.id===focus.op.id)
  const wip=status.wip.filter(w=>w.recipe===focus.recipe.id)
  const pools=op=>op?.requires.map(x=>x.pool).join('、')||'无'
  node.textContent=focus.recipe.id+' / '+focus.op.id+'　生产 R'+revision+' → 草稿 v'+model.version+
    '\n节拍 '+cycle(before)+' → '+cycle(focus.op)+'　准备 '+(before?before.setup/1000:'—')+' → '+focus.op.setup/1000+' 秒'+
    '\n资源 '+pools(before)+' → '+pools(focus.op)+
    '\n该工艺当前在制 '+wip.length+' 批，其中本工序 '+wip.filter(w=>w.step===focus.op.id).length+' 批。切版影响以发布检查为准。'
}
