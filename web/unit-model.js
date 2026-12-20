// A selection is a reference to a route span, never a copy of its operations.
// These checks aid authoring. Only the native compiler can accept a model.
const requireThat=(ok,message)=>{if(!ok)throw Error(message)}
const byId=(xs,id)=>xs.find(x=>x.id===id)
const present=(xs,keys)=>keys.some(k=>xs[k]?.length)
const unique=(ids,label)=>requireThat(new Set(ids).size===ids.length,`${label}不能重复。`)
const name=(value,label)=>{
  requireThat(typeof value==='string'&&value.trim()&&value!=='-'&&Array.from(value).length<=100&&!/\p{Cc}/u.test(value),`请填写${label}，不能为 - 或超过 100 字。`)
  return value
}
const integer=(n,max,label)=>{
  requireThat(/^\d+$/.test(String(n))&&+n>=1&&+n<=max,`${label}须为 1 至 ${max} 的整数。`)
  return +n
}
export const callsFor=(model,recipe,step)=>model.unitCalls.find(c=>c.recipe===recipe&&c.links.some(x=>x.step===step))
export const stageNumber=n=>String(n+1).padStart(2,'0')
export function spanOf(model,recipe,start,end,editing=''){
  const route=byId(model.recipes,recipe)
  requireThat(route,'请选择工艺版本。')
  const p=byId(model.parts,route.part),all=route.steps
  requireThat(p.lot===1,`工艺 ${recipe} 的转移批量为 ${p.lot} ${p.unit}，制造单元只支持单件路线。`)
  requireThat(!all.some(s=>present(s,['branches','parallels','choices','entries'])),'此路线含分支、并行、选做或在制接管，请选择顺序工艺。')
  requireThat(Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>=start&&end<all.length&&end-start<32,'请按原顺序选取连续 1 至 32 道工序。')
  const steps=all.slice(start,end+1),inputs=new Map()
  const upstream=all.find(s=>!steps.includes(s)&&s.rework!=='-'&&byId(steps,s.rework))
  requireThat(!upstream,`请把返工来源「${upstream?.id}」一起纳入，不能从段外退入。`)
  requireThat(start!==0||!p.bom.length||all.some(s=>s.doses.length||s.feeds.length),'首道隐式投料没有独立端口，请从后续工序开始或先配置分次用料。')
  const stages=steps.map((s,i)=>{
    const ok=(valid,why)=>requireThat(valid,`${s.id}：${why}`)
    const owner=callsFor(model,recipe,s.id)
    ok(!owner||owner.id===editing,`已经属于调用「${owner?.id}」，不能重叠。`)
    ok(s.kind==='run'||s.kind==='inspect'&&i===steps.length-1,'仅支持顺序加工和段末全检。')
    ok(!present(s,['batches','splitting','feeds','handoffs','occupancies','visits']),'不支持组批、拆批、整行投料、手动转序或独立占用与访问。')
    const pools=kind=>s.requires.filter(r=>byId(model.pools,r.pool)?.kind===kind).map(r=>r.pool)
    const machines=pools('machine'),skills=pools('skill')
    ok(machines.length===1&&skills.length<=1,'需要一个主设备组，至多一个技能组。')
    const ex=model.executions[0],control=s.controls[0],back=steps.findIndex(x=>x.id===s.rework)
    const mode=control&&ex?byId(ex.strategies,control.strategy).mode:'uncontrolled'
    ok(s.kind!=='run'||!s.limit&&s.rework==='-','加工槽位不能带返工规则。')
    const checks=[]
    let gauge
    if(s.kind==='inspect'){
      const spec=ex&&byId(ex.standards,control?.standard),plan=s.inspections[0]
      ok(spec&&plan?.mode==='all'&&plan.count===1&&!plan.checks.length,'需要已绑定量具的单特性全检计划。')
      ok(!s.limit||back>=0&&back<i,`请从「${s.rework}」或更早的工序开始，保留段内返工。`)
      const {id,type,revision,unit,lower,upper}=spec
      checks.push({standard:id,type,revision,unit,lower,upper,inspector:plan.inspector,recheck:ex.recheck===id?'yes':'no'})
      gauge=spec.gauge
    }
    for(const d of s.doses){
      ok(s.kind==='run','只有加工槽位可以分次用料。')
      const part=byId(model.parts,d.part)
      if(!inputs.has(part.id))inputs.set(part.id,{part,uses:[]})
      inputs.get(part.id).uses.push({index:i,qty:d.qty,timing:d.timing})
    }
    return {op:s,mode,checks,gauge,back,pool:machines[0],skill:skills[0]||'-'}
  })
  return {recipe,product:p,stages,inputs:[...inputs.values()],start,end}
}

// A new contract is derived from a real span. One logical material role
// covers every dose of a SKU, including uses at different stages.
export function initialFields(span,definition){
  const d=definition
  return {definition:d?.id||'',revision:d?.revision??1,output:d?.outputs[0].id||'',
    stages:d?d.stages.map(x=>x.id):span.stages.map(x=>x.op.id),
    ports:d?d.inputs.map(x=>x.id):span.inputs.map(x=>x.part.id),
    instance:'',call:'',place:'',limit:1,assets:[],skills:[],parts:[]}
}
const usesOf=(input,slots)=>input.uses.map(({index,qty,timing})=>({stage:slots[index],qty,timing}))
export function defineUnit(model,span,f){
  const id=name(f.definition,'定义编号'),revision=integer(f.revision,2147483647,'定义版次')
  requireThat(!byId(model.unitDefinitions,id),'定义编号已存在，请复用该定义或更换编号。')
  requireThat(span.inputs.length<=128,'输入端口最多 128 个。')
  const stages=span.stages.map(({op,back,checks,mode},i)=>({id:name(f.stages[i],`槽位 ${stageNumber(i)} 名称`),
    kind:op.kind,start:mode,rework:back<0?'-':f.stages[back],limit:op.limit,checks}))
  unique(stages.map(s=>s.id),'槽位名称')
  const inputs=span.inputs.map((x,i)=>({id:name(f.ports[i],`${x.part.id} 的输入端口`),kind:x.part.kind,unit:x.part.unit,uses:usesOf(x,f.stages)}))
  const outputs=[{id:name(f.output,'在制输出端口'),kind:span.product.kind,unit:span.product.unit}]
  unique([...inputs,...outputs].map(x=>x.id),'输入和输出端口名称')
  return {id,revision,stages,inputs,outputs}
}
export function matchesPort(port,input,slots){
  return port.kind===input.part.kind&&port.unit===input.part.unit&&port.uses.length===input.uses.length&&
    input.uses.every(u=>port.uses.some(d=>d.stage===slots[u.index]&&d.qty===u.qty&&d.timing===u.timing))
}
export function checkSpan(d,span){
  const out=d.outputs[0],slots=d.stages.map(s=>s.id)
  requireThat(out.kind===span.product.kind&&out.unit===span.product.unit,'输出的产品类别或单位不符。')
  requireThat(span.stages.length===slots.length,`此定义需要连续 ${slots.length} 道工序，请调整选段。`)
  span.stages.forEach(({op,mode,back,checks},i)=>{
    const s=d.stages[i],gate=s.checks[0]
    requireThat(s.kind===op.kind&&s.start===mode&&s.limit===op.limit&&s.rework===(back<0?'-':slots[back])&&
      s.checks.length===checks.length&&(!gate||Object.keys(gate).every(k=>gate[k]===checks[0][k])),
    `${op.id} 与槽位「${s.id}」的行为、开工、末检或返工要求不一致。`)
  })
  requireThat(d.inputs.length===span.inputs.length,'输入端口数量与目标工序用料不符。')
  for(const p of d.inputs)requireThat(span.inputs.some(x=>matchesPort(p,x,slots)),`端口「${p.id}」没有类别、单位、用量和时点一致的目标物料。`)
}
export function within(model,place,root){
  const seen=new Set()
  while(place&&place!=='@factory'&&!seen.has(place)){
    if(place===root)return true
    seen.add(place);place=byId(model.places,place)?.parent
  }
  return false
}
export function candidates(model,ir,span,stage,place){
  const op=stage.op,point=op.kitStandards[0]?.point
  const qualified=ir?.find(x=>x.recipe===span.recipe&&x.op===op.id)?.semantic?.candidates
  return model.assets.filter(a=>a.pool===stage.pool&&(!stage.gauge||a.id===stage.gauge)&&
    (!point||within(model,a.place,point))&&(!place||within(model,a.place,place))&&
    (!qualified||qualified.some(c=>c.role==='machine'&&c.asset===a.id&&c.accepted)))
}
export function commonPlaces(model,assetsByStage){
  const parents=new Map(model.places.map(p=>[p.id,p.parent]))
  const byStage=assetsByStage.map(assets=>{
    const roots=new Set()
    for(const a of assets){
      let key=a.place
      while(key&&key!=='@factory'&&!roots.has(key)){roots.add(key);key=parents.get(key)}
    }
    return roots
  })
  return model.places.filter(p=>['shop','line','station'].includes(p.kind)&&byStage.every(roots=>roots.has(p.id)))
}
export function loadInstance(f,d,instance){
  const bindings=d.stages.map(s=>instance.equipment.find(e=>e.stage===s.id))
  return {...f,instance:instance.id,limit:instance.wipLimit,place:instance.place,
    assets:bindings.map(x=>x.asset),skills:bindings.map(x=>x.skill)}
}
export function editCall(model,call){
  const inst=byId(model.unitInstances,call.instance),def=byId(model.unitDefinitions,inst.definition)
  const first=byId(model.recipes,call.recipe).steps.findIndex(x=>x.id===call.links[0].step)
  const span=spanOf(model,call.recipe,first,first+call.links.length-1,call.id)
  const fields=loadInstance(initialFields(span,def),def,inst)
  fields.parts=def.inputs.map(p=>call.materials.find(x=>x.port===p.id).part);fields.call=call.id
  const shared=model.unitCalls.some(c=>c!==call&&c.instance===inst.id)
  return {span,fields,definition:def.id,editing:call.id,reuse:shared?inst.id:''}
}

// Only append declarations or replace one explicit binding. No manufacturing
// route, stock, certificate, program or source document is rewritten here.
export function proposeUnit(model,ir,draft,definitionOnly=false){
  const {fields:f,definition,editing,reuse}=draft
  const prior=editing&&byId(model.unitCalls,editing)
  const {recipe,start,end}=draft.span,span=spanOf(model,recipe,start,end,editing)
  const d=definition?byId(model.unitDefinitions,definition):defineUnit(model,span,f)
  requireThat(d&&(!definitionOnly||!definition),'请选择待创建的定义。')
  checkSpan(d,span)
  // The stacked proposals share read-only factory data, not mutable form arrays.
  const result={...model,unitDefinitions:[...model.unitDefinitions],unitInstances:[...model.unitInstances],unitCalls:[...model.unitCalls]}
  if(!definition)result.unitDefinitions.push(structuredClone(d))
  if(definitionOnly)return {model:result,definition:d.id,summary:`新增定义 ${d.id} v${d.revision}`}
  const id=name(f.instance,'实例编号'),call=name(f.call,'调用编号')
  requireThat(prior?prior.id===call&&prior.instance===id&&prior.recipe===recipe:!byId(model.unitCalls,call),'调用编号重复或原调用已变化。')
  const existing=byId(model.unitInstances,id)
  if(prior){
    requireThat(prior.links.length===span.stages.length&&prior.links.every((link,i)=>link.step===span.stages[i].op.id),'调整部署不能移动原调用的工艺段。')
  }
  const shared=prior&&model.unitCalls.some(c=>c!==prior&&c.instance===id)
  requireThat(!shared||reuse===id,'共享实例不能在单个调用中更改设备或在制上限。')
  requireThat(reuse||prior?existing&&(!reuse||reuse===id)&&existing.definition===d.id&&existing.revision===d.revision:!existing,'实例编号重复或定义版次不匹配。')
  const place=byId(model.places,f.place)
  requireThat(['shop','line','station'].includes(place?.kind),'请选择实例所属车间、产线或工位。')
  const wipLimit=integer(f.limit,10000,'在制上限')
  const slots=d.stages.map(x=>x.id)
  const equipment=span.stages.map((s,i)=>{
    const asset=f.assets[i],skill=s.skill==='-'?'-':f.skills[i]
    requireThat(candidates(model,ir,span,s,f.place).some(a=>a.id===asset),`${s.op.id}：请选择范围内的${s.gauge?'指定量具 '+s.gauge:'合格设备'}。`)
    requireThat(skill===s.skill,`${s.op.id}：请核对技能「${s.skill}」。`)
    if(reuse)requireThat(existing.equipment.some(x=>x.stage===slots[i]&&x.asset===asset&&x.skill===skill)&&existing.place===f.place&&existing.wipLimit===wipLimit,'不能变更被复用实例的资源或限额。')
    return {stage:slots[i],asset,skill}
  })
  const materials=d.inputs.map((p,i)=>{
    const part=f.parts[i],input=span.inputs.find(x=>x.part.id===part)
    requireThat(input&&matchesPort(p,input,slots),`请为端口「${p.id}」选择匹配的物料。`)
    if(!definition)requireThat(part===span.inputs[i].part.id,`端口「${p.id}」源自 ${span.inputs[i].part.id}，请核对目标物料。`)
    return {port:p.id,part}
  })
  unique(materials.map(x=>x.part),'不同端口绑定的物料')
  const instance={id,definition:d.id,revision:d.revision,place:f.place,wipLimit,equipment}
  const invocation={id:call,instance:id,recipe,materials,links:span.stages.map((x,i)=>({stage:slots[i],step:x.op.id}))}
  if(!reuse){
    if(prior)result.unitInstances[model.unitInstances.indexOf(existing)]=instance
    else result.unitInstances.push(instance)
  }
  if(prior)result.unitCalls[model.unitCalls.indexOf(prior)]=invocation
  else result.unitCalls.push(invocation)
  return {model:result,definition:d.id,call,summary:`${prior?'调整':'部署'} ${id} / ${recipe} / ${slots.length} 道工序`}
}
