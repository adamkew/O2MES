import {initialFields,spanOf,checkSpan,proposeUnit,candidates,within} from './unit-model.js'
import {proposeSpace} from './space-units.js'

const fields={id:'编号',revision:'定义版次',stages:'槽位',start:'开工',kind:'类别',rework:'返工目标',limit:'返工上限',checks:'检验',standard:'规范',unit:'单位',lower:'下限',upper:'上限',inspector:'指派',recheck:'复检',inputs:'输入',uses:'分次用料',stage:'槽位',qty:'数量',timing:'实耗时点',outputs:'输出',type:'类型'}
export function differences(left,right){
  const rows=[]
  function walk(a,b,path){
    if(a===b)return
    if(a&&typeof a==='object'||b&&typeof b==='object'){
      for(const key of new Set([...Object.keys(a||{}),...Object.keys(b||{})])){
        walk(a?.[key],b?.[key],path+(Array.isArray(a)||Array.isArray(b)?` ${Number(key)+1}`:` / ${fields[key]||key}`))
      }
    }else rows.push([path.slice(3),a??'—',b??'—'])
  }
  walk(left,right,'');return rows
}
export function adoption(model,assets,entry){
  const old=model.unitDefinitions.find(d=>d.id===entry.local)
  const from=old&&assets.find(x=>x.series===entry.series&&!differences({...x.definition,id:x.local},old).length)
  const instances=model.unitInstances.filter(i=>i.definition===entry.local)
  const calls=model.unitCalls.filter(c=>instances.some(i=>i.id===c.instance))
  const status=!old?'可采用':!from?'本地已变更':old.revision===entry.definition.revision?'已采用':old.revision>entry.definition.revision?'不允许降版':'待升级'
  return {old,from,instances,calls,status}
}
// A pure space template can contribute new machine identities. It never
// contributes an operation, a gauge certificate, a skill or a material map.
export function placement(model,template,f){
  if(!template)return model
  if(template.behavior||!template.uid||!template.revision)throw Error('请选取不含加工行为的已存空间模板。')
  return proposeSpace(model,f.parent,{type:'add',template,prefix:f.prefix,serial:f.serial,x:f.x,z:f.z,shift:f.shift})
}
export function unitSpan(model,entry,f){
  if(f.start===''||!f.recipe)throw Error('请选择目标工艺和起始工序。')
  const span=spanOf(model,f.recipe,Number(f.start),Number(f.start)+entry.definition.stages.length-1)
  checkSpan(entry.definition,span);return span
}
export function eligible(model,ir,span,stage,space,template,f){
  const old=candidates(model,ir,span,stage,f.place)
  const rule=ir.find(x=>x.recipe===span.recipe&&x.op===stage.op.id)
  if(!template||stage.gauge||rule?.semantic)return old
  const point=stage.op.kitStandards[0]?.point
  const ids=new Set(template.equipment.filter(x=>x.pool===stage.pool).map(x=>`${f.prefix.trim()}-${x.id}`))
  return [...old,...space.assets.filter(a=>ids.has(a.id)&&(!point||within(space,a.place,point))&&(!f.place||within(space,a.place,f.place)))]
}
export function combine(model,ir,entry,template,f){
  const source=unitSpan(model,entry,f),space=placement(model,template,f)
  let used=false
  source.stages.forEach((stage,i)=>{
    const asset=eligible(model,ir,source,stage,space,template,f).find(x=>x.id===f.assets[i])
    if(!asset)throw Error(`请核对 ${stage.op.id} 的设备、能力与所属空间。`)
    if(!model.assets.some(x=>x.id===asset.id)){
      used=true
      const op=space.recipes.find(r=>r.id===source.recipe).steps[source.start+i]
      // Bind only the selected operation, never add the new machine to a
      // shared pool or change any other job's choice of machine.
      op.requires.find(r=>r.pool===stage.pool).pool=asset.pool
    }
  })
  if(template&&!used)throw Error('组合空间时至少选择一台新安装的同能力设备；纯空间请使用多级空间设计。')
  const span=unitSpan(space,entry,f),d=space.unitDefinitions.find(x=>x.id===entry.local)
  if(!d||differences(d,{...entry.definition,id:entry.local}).length)throw Error('目标定义与选定资产不一致。')
  const form={...initialFields(span,d),...f}
  return proposeUnit(space,ir,{definition:d.id,span,fields:form}).model
}
