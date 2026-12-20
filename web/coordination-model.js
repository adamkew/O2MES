// Per-unit engineering allocations and observed material events are deliberately
// separate. A feed and a dose for the same SKU describe one input, not two.
export const timing={begin:'开工',scan:'扫码',manual:'人工登记',finish:'完工',dispatch:'派工'}
const reject=message=>{throw Error(message)}
const item=(model,id)=>model.parts.find(p=>p.id===id)
const kind=(model,pool)=>model.pools.find(p=>p.id===pool)?.kind
const requirements=(model,op,k)=>op.requires.filter(r=>kind(model,r.pool)===k)
const explicit=recipe=>recipe.steps.some(s=>s.feeds.length||s.doses.length)
const strategy=(model,op)=>model.executions[0]?.strategies.find(s=>s.id===op.controls[0]?.strategy)?.mode||false
function integer(value,lo,hi){
  if(!/^\d+$/.test(String(value))||+value<lo||+value>hi)reject(`请输入 ${lo} 到 ${hi} 的整数。`)
  return +value
}
export function allocations(model,recipe){
  const product=item(model,recipe.part),defined=explicit(recipe)
  return product.bom.map(n=>{
    const part=item(model,n.part),lines=recipe.steps.flatMap((op,i)=>{
      const dose=op.doses.find(x=>x.part===n.part),feed=op.feeds.find(x=>x.part===n.part)
      if(!dose&&!feed&&(defined||i!==0))return []
      const at=dose?.timing??op.consumption[0]?.mode??(strategy(model,op)==='confirmed'?'begin':'dispatch')
      return [{op:op.id,qty:dose?.qty??n.qty,timing:at,feed}]
    })
    const locked=!defined?'沿用工艺默认投料，未拆成分次定额。':lines.some(l=>l.feed)?'含整行投料或装配位，保留来源工艺及核验定义。':''
    return {part,qty:n.qty,lines,locked,total:lines.reduce((sum,l)=>sum+l.qty,0)}
  })
}
export function canDose(model,s){
  return s.kind==='run'&&!s.choices.length&&strategy(model,s)==='confirmed'&&model.operations.length>0&&
    requirements(model,s,'machine').length>0&&requirements(model,s,'skill').length>0
}
// All debits and credits for one BOM line form a single edit. Changing a
// shared BOM without simultaneously reconciling other revisions is unsafe.
export function allocate(model,recipe,input){
  const allocation=allocations(model,recipe).find(a=>a.part.id===input.material)
  if(!allocation||allocation.locked)reject(allocation?.locked||'请选择当前产品的物料。')
  const need=item(model,recipe.part).bom.find(n=>n.part===input.material)
  const qty=integer(input.quota,1,1000000)
  if(qty!==need.qty&&model.recipes.some(r=>r!==recipe&&r.part===recipe.part))reject('此产品有多个工艺版本，不能只修改一版的单位定额。')
  const changes=recipe.steps.map((s,i)=>{
    const old=s.doses.find(d=>d.part===input.material)
    if(!canDose(model,s)){
      if(old||+input['amount'+i])reject(`${s.id} 不支持分次投料。`)
      return null
    }
    const n=integer(input['amount'+i],0,1000000),at=input['timing'+i]
    if(n&&!['begin','scan','manual','finish'].includes(at))reject('请选择实耗时点。')
    if(n&&s.kitStandards.length&&allocation.part.kind!=='buy')reject('线边配送只接受外购物料。')
    if(!n&&old&&s.kitStandards.length&&s.doses.length===1&&!s.feeds.length)reject(`${s.id} 的配送标准仍需用料，请保留至少一项。`)
    return {s,old,n,at}
  }).filter(Boolean)
  const sum=changes.reduce((v,c)=>v+c.n,0)
  if(sum!==qty)reject(`已分配 ${sum}，单位定额 ${qty} ${allocation.part.unit}。请先核平各工序用量。`)
  if(!changes.some(({old,n,at})=>n!==(old?.qty||0)||n&&at!==old?.timing))reject('分配未改变。')
  need.qty=qty
  for(const {s,old,n,at} of changes){
    if(!n){if(old)s.doses.splice(s.doses.indexOf(old),1)}
    else if(old)Object.assign(old,{qty:n,timing:at})
    else s.doses.push({part:input.material,qty:n,timing:at})
  }
  return `分配 ${input.material}，每件 ${qty} ${allocation.part.unit}`
}
export function trialEntries(trial,recipe,step){
  // Keep every source event, including returns and exchanges. No batch joins
  // on SKU, equipment, job count or wall clock; no inferred net consumption.
  return (trial?.status.operations?.jobs||[]).flatMap(job=>{
    const match=x=>x.recipe===recipe&&x.step===step
    const rows=(xs,category)=>xs.filter(match).map(row=>({job:job.id,category,row}))
    return [...rows(job.kit_movements||[],'logistics'),...rows((job.material_actuals||[]).filter(m=>m.action==='consumed'),'usage')]
  }).sort((a,b)=>a.row.seq-b.row.seq)
}

const fields=new Set(['id','kind','setup','cycle','capacity','rework','limit','requires','doses','kitStandards','controls','bindings','activities'])
function plainRun(model,r,s){
  return s.kind==='run'&&s.rework==='-'&&!s.limit&&(!s.controls.length||s.controls[0].standard==='-')&&
    requirements(model,s,'machine').length===1&&requirements(model,s,'skill').length<=1&&
    s.requires.length===1+requirements(model,s,'skill').length&&
    Object.entries(s).every(([key,value])=>fields.has(key)||Array.isArray(value)&&!value.length)&&
    (s!==r.steps[0]||!item(model,r.part).bom.length||explicit(r))
}
const linear=r=>r.steps.every(s=>['branches','parallels','choices','entries','splitting'].every(k=>!s[k]?.length))
const closed=(r,ops)=>!r.steps.some(s=>s!==ops.at(-1)&&ops.some(o=>o.id===s.rework))
function inspection(model,ops){
  const op=ops.at(-1),plan=op.inspections?.[0],execution=model.executions[0]
  const spec=execution?.standards?.find(s=>s.id===op.controls[0]?.standard)
  if(op.kind!=='inspect'||!spec||!plan||plan.checks.length||Object.entries(op).some(([k,v])=>
    !['id','kind','setup','cycle','capacity','rework','limit','requires','controls','inspections'].includes(k)&&(!Array.isArray(v)||v.length)))return
  const back=ops.slice(0,-1).findIndex(s=>s.id===op.rework)
  if(back<0?(op.rework!=='-'||op.limit):!op.limit)return
  return {...spec,step:op.id,plan,back:back<0?false:back,limit:op.limit,recheck:execution.recheck===spec.id}
}
export function sourcePorts(model,scope){
  const local=new Set(scope.machines.map(b=>b.asset)),pools=new Set(model.assets.filter(a=>local.has(a.id)).map(a=>a.pool))
  return model.recipes.flatMap(r=>{
    const run=s=>plainRun(model,r,s)&&s.requires.some(q=>pools.has(q.pool))&&
      (!s.kitStandards.length||scope.members.includes(s.kitStandards[0].point))
    const list=r.steps.filter(run).map(s=>({recipe:r.id,step:s.id}))
    if(linear(r))r.steps.forEach((s,i)=>{
      if(!run(s))return
      for(let j=i+1;j<Math.min(i+32,r.steps.length);j++){
        const ops=r.steps.slice(i,j+1),end=ops.at(-1),gate=end.kind==='inspect'
        if(gate?!local.has(inspection(model,ops)?.gauge):!run(end))break
        if(closed(r,ops))list.push({recipe:r.id,steps:ops.map(o=>o.id)})
        if(gate)break
      }
    })
    return list
  })
}
function matchesConstraint(model,op,port){
  const need=op.bindings?.[0]||op.activities?.[0],source=port.constraint,ontology=model.ontologies?.[0]
  if(!source||!need)return !need&&!source
  return ontology&&port.ontology&&ontology.id===port.ontology.id&&ontology.version===port.ontology.version&&
    ['type','material','diameter','tolerance','unit'].every(k=>source[k]===need[k])
}
export const portKey=t=>JSON.stringify([t.recipe.id,...(t.ops||[t.op]).map(o=>o.id)])
function segments(model,segment){
  const {ports,gate}=segment,n=ports.length+(gate?1:0)
  const eligible=ports.map(p=>new Set(targetPorts(model,p).map(t=>t.op)))
  return model.recipes.filter(linear).flatMap(recipe=>recipe.steps.flatMap((op,i)=>{
    const ops=recipe.steps.slice(i,i+n)
    if(ops.length!==n||!closed(recipe,ops)||!eligible.every((set,k)=>set.has(ops[k])))return []
    const check=gate&&inspection(model,ops)
    if(gate&&(!check||!['id','type','revision','lower','upper','unit','back','limit','recheck'].every(k=>gate[k]===check[k])||
      !['mode','count','inspector'].every(k=>gate.plan[k]===check.plan[k])))return []
    return [{recipe,ops,check,product:item(model,recipe.part)}]
  }))
}
export function targetPorts(model,port){
  if(port.kind==='segment-v1')return segments(model,port)
  return model.recipes.flatMap(recipe=>{
    const product=item(model,recipe.part)
    if(product.unit!==port.output.unit||product.kind!==port.output.kind)return []
    return recipe.steps.filter(op=>plainRun(model,recipe,op)&&matchesConstraint(model,op,port)&&strategy(model,op)===port.start&&
      !!requirements(model,op,'skill').length===!!port.skill&&!!op.kitStandards.length===!!port.kit&&
      op.doses.length===port.inputs.length).map(op=>({recipe,op,product}))
  })
}
export function acceptsInput(model,dose,input){
  const p=item(model,dose.part)
  return p.unit===input.unit&&p.kind===input.kind&&dose.qty===input.qty&&dose.timing===input.timing
}
// Binds to an existing route slot. Do not import a source product, create
// implicit material requirements, relax a policy, or manufacture a crew.
export function bindBehavior(model,t,input,pools,place){
  const port=t.behavior
  if(!port)reject('此模板未附带加工定义。')
  const target=targetPorts(model,port).find(x=>portKey(x)===input.target)
  if(!target)reject('请选择兼容的目标产品与工序。')
  if(!target.ops)return bindRun(model,target.op,port,input,pools,place)
  if(target.check&&input.gauge!==target.check.gauge)reject('请核对目标末检、返工边界及沿用的量具。')
  const mapping=new Map(),reverse=new Map()
  for(const [i,p] of port.ports.entries()){
    const prefix=`s${i}_`,fields=Object.fromEntries(Object.entries(input).filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k.slice(prefix.length),v]))
    bindRun(model,target.ops[i],p,fields,pools,place)
    for(const [j,d] of p.inputs.entries()){
      const id=fields['port'+j]
      if(mapping.has(d.part)&&mapping.get(d.part)!==id||reverse.has(id)&&reverse.get(id)!==d.part)reject('跨工序的同一物料须保持唯一映射。')
      mapping.set(d.part,id);reverse.set(id,d.part)
    }
  }
}
function bindRun(model,op,port,input,pools,place){
  const used=new Set(),pool=pools.get(port.machine)
  if(!pool)reject('缺少模板指定的设备能力组。')
  if(port.skill&&kind(model,input.skill)!=='skill')reject('请明确映射目标人员技能。')
  const ordered=port.inputs.map((p,i)=>{
    const d=op.doses.find(x=>x.part===input['port'+i])
    if(!d||used.has(d.part)||!acceptsInput(model,d,p))reject(`${p.part} 需要独立且单位、类别、用量和实耗时点一致的目标物料。`)
    used.add(d.part);return d
  })
  if(port.kit){
    const kit=op.kitStandards[0]
    if(kit.id!==port.kit.id||kit.exchange!==port.kit.exchange)reject('配送协议或换批权限不一致，请先核对目标标准。')
    if(!['instance','target'].includes(input.handover))reject('请选择配送交接点。')
    if(input.handover==='instance')kit.point=place(port.kit.point)
    const paths=model.assets.filter(a=>a.pool===pool).map(a=>{
      const ids=[]
      for(let p=model.places.find(p=>p.id===a.place);p;p=model.places.find(x=>x.id===p.parent))ids.push(p.id)
      return ids
    })
    if(!paths.length||paths.some(ids=>!ids.includes(kit.point)))reject('所选交接点未覆盖新设备，请核对目标产线。')
  }
  op.setup=integer(input.setup,0,2147483647);op.cycle=integer(input.cycle,1,2147483647);op.capacity=integer(input.capacity,1,1000000)
  requirements(model,op,'machine')[0].pool=pool
  if(port.skill)requirements(model,op,'skill')[0].pool=input.skill
  // Port order becomes the order of the native input declarations. The
  // actual target SKU stays local. No independent execution graph is saved.
  op.doses=ordered
}
