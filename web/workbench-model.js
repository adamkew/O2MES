// Read-only design index. A pool match is not a dispatch, qualification or authorization.
export const objectKey=(type,id,owner='')=>JSON.stringify([type,id,owner])
export const placeNames={shop:'车间',line:'产线',station:'工位',store:'仓库',bin:'库位'}
export function engineeringIndex(model){
  const org=model.operations[0],nodes=new Map(),spaces=[],products=[],byPool=new Map()
  function add(type,obj,label,kind,parent,owner=''){
    const key=objectKey(type,obj.id,owner)
    const node={key,type,obj,label,kind,parent,children:[],links:new Set()}
    nodes.set(key,node)
    parent?.children.push(node)
    return node
  }
  const find=(type,id)=>nodes.get(objectKey(type,id))
  const site=add('factory',model,org?.id||model.name,'工厂')
  spaces.push(site)
  for(const p of model.places)add('place',p,p.id,placeNames[p.kind])
  for(const p of model.places){
    const node=find('place',p.id),parent=p.parent==='@factory'?site:find('place',p.parent)
    node.parent=parent
    parent.children.push(node)
    node.area=org?.areas.find(a=>a.root===p.id)?.id
  }
  const staff=new Map(org?.people.map(x=>[x.resource,x.id])),skills=new Map()
  for(const c of org?.certificates||[]){
    if(!skills.has(c.person))skills.set(c.person,new Set())
    skills.get(c.person).add(c.skill)
  }
  for(const a of model.assets){
    const n=add('asset',a,a.id,a.pool,find('place',a.place))
    const pools=new Set([a.pool,...(skills.get(staff.get(a.id))||[])])
    for(const pool of pools){
      if(!byPool.has(pool))byPool.set(pool,[])
      byPool.get(pool).push(n)
    }
  }
  for(const p of model.parts)products.push(add('part',p,p.label,p.id))
  for(const r of model.recipes){
    const route=add('recipe',r,r.id,'工艺版本',find('part',r.part))
    for(const step of r.steps){
      const op=add('op',step,step.id,'工序',route,r.id)
      for(const req of step.requires)for(const asset of byPool.get(req.pool)||[]){
        op.links.add(asset)
        for(let n=asset;n;n=n.parent)n.links.add(op)
      }
    }
  }
  const definitions=[]
  for(const d of model.unitDefinitions||[])definitions.push(add('definition',d,d.id,`定义 v${d.revision}`))
  for(const i of model.unitInstances||[])add('instance',i,i.id,'实例',find('definition',i.definition))
  for(const c of model.unitCalls||[]){
    const call=add('call',c,c.id,'调用',find('instance',c.instance))
    for(const l of c.links)call.links.add(nodes.get(objectKey('op',l.step,c.recipe)))
  }
  // Keep routable products visible before long lists of purchased components.
  products.sort((a,b)=>Number(!!b.children.length)-Number(!!a.children.length))
  return {nodes,spaces,products,definitions,initial:site}
}
export function ancestry(node){
  const path=[]
  for(let n=node;n;n=n.parent)path.unshift(n)
  return path
}
export function searchNodes(nodes,term){
  const q=term.trim().toLowerCase(),visible=new Set()
  if(!q)return null
  for(const n of nodes.values()){
    if([n.obj.id,n.label,n.kind,n.area].join(' ').toLowerCase().includes(q))
      for(const parent of ancestry(n))visible.add(parent.key)
  }
  return visible
}

// Work from the kernel's per-job arrays, never join different jobs by dispatch token.
export function evidence(status,id,lot){
  const jobs=status.operations?.jobs||[]
  const job=id==null?jobs.find(j=>j.phase==='running')||jobs[0]:jobs.find(j=>j.id===id)
  if(!job)return {jobs}
  const flow=job.fulfillment||{},proofs=job.proofs||[]
  const work=(status.wip||[]).filter(x=>x.order===job.id)
  // Batch intervals are shared; the process and lot belong to each member.
  const visits=job.resource_actuals.flatMap(x=>x.members?.length
    ?x.members.filter(m=>m.job===job.id).map(m=>({...x,lots:[m.lot],members:[m],step:m.step,recipe:m.recipe,qty:m.qty}))
    :[x])
  const lots=[...new Set([...work.map(w=>w.id),...visits.flatMap(x=>x.lots),
    ...job.measurements.map(x=>x.lot),...proofs.map(x=>x.lot),...job.material_actuals.map(x=>x.wip),
    ...(flow.receipts||[]).map(x=>x.source),...(flow.rework||[]).map(x=>x.wip)].filter(Boolean))]
  if(lot&&!lots.includes(lot))return {jobs,job,lots}
  const inLot=x=>!lot||x===lot
  // MOM measurement/disposition rows are keyed by spec and do not carry
  // execution-form references. Resolve only explicit lot + dispatch events.
  const quality=(type,x)=>{
    if(x.seq!=null)return x
    const row=status.events?.find(({event:a})=>a[0]===type&&a[1]===x.lot&&a[2]===x.token&&
      (type==='measured'?a[3]===x.spec:a[4]===x.action))
    return {...x,characteristic:x.spec,seq:row?.seq,time_ms:row?.time_ms??x.time,reference:row?'#'+row.seq:'—'}
  }
  return {jobs,job,lots,work:work.filter(w=>inLot(w.id)),
    visits:visits.filter(x=>!lot||x.lots.includes(lot)),
    readings:job.measurements.filter(x=>inLot(x.lot)).map(x=>x.spec&&!x.characteristic?quality('measured',x):x),
    decisions:job.decisions.filter(x=>inLot(x.lot)).map(x=>quality('disposition',x)),
    materials:job.material_actuals.filter(x=>x.action==='consumed'&&inLot(x.wip)),
    proofs:proofs.filter(x=>inLot(x.lot)),rework:(flow.rework||[]).filter(x=>inLot(x.wip)),
    receipts:(flow.receipts||[]).filter(x=>inLot(x.source)),closures:flow.reconciliations||[]}
}

// A shortened scenario can trigger later automatic callbacks. Reject rather than
// presenting those callbacks or the full run as facts at the requested time.
export function matchesPrefix(run,trial,at){
  if(!trial.ok||trial.source!==run.source||trial.status.time_ms>at)return false
  const expected=run.events.filter(e=>e.time_ms<=at)
  return trial.status.seq===(expected.at(-1)?.seq??0)&&JSON.stringify(trial.events)===JSON.stringify(expected)
}
