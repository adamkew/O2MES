// Labels are projections, never identifiers. Keep the whole ancestry even
// when the allowed choices are only leaves or the tree is being edited.
export function hierarchy(model){
  const locations=new Map(model.places.map(p=>[p.id,p])),assets=new Map(model.assets.map(a=>[a.id,a]))
  const parts=new Map(model.parts.map(p=>[p.id,p])),recipes=new Map(model.recipes.map(r=>[r.id,r]))
  const instances=new Map(model.unitInstances.map(i=>[i.id,i]))
  const site=model.operations[0]?.id||model.name
  const path=(...xs)=>xs.filter(Boolean).join(' / ')
  const place=id=>{
    if(id==='@factory')return site
    const seen=new Set(),labels=[]
    while(id&&id!=='@factory'){
      if(seen.has(id)){labels.unshift('循环引用');break}
      seen.add(id);labels.unshift(id)
      const p=locations.get(id)
      if(!p){labels.unshift('待核对');break}
      id=p.parent
    }
    return path(...labels)
  }
  const asset=id=>path(place(assets.get(id)?.place),id)
  const part=id=>parts.get(id)?.label&&parts.get(id).label!==id?`${parts.get(id).label} (${id})`:id
  const recipe=id=>path(part(recipes.get(id)?.part),id)
  const instance=id=>{const i=instances.get(id);return path(i&&`${i.definition} v${i.revision}`,id)}
  const trail={place,asset,part,recipe,'unit-instance':instance}
  // Source order within a sibling group; never sort sequence steps by name.
  const children=new Map(),rank=new Map()
  for(const p of locations.values()){
    if(!children.has(p.parent))children.set(p.parent,[])
    children.get(p.parent).push(p.id)
  }
  const visit=id=>{if(!rank.has(id)){rank.set(id,rank.size);for(const c of children.get(id)||[])visit(c)}}
  visit('@factory')
  const order=id=>rank.get(id)??Infinity
  const spaces=rows=>rows.map(p=>[p.id,place(p.id)]).sort(([a],[b])=>order(a)-order(b))
  const machines=rows=>rows.slice().sort((a,b)=>order(a.place)-order(b.place)).map(a=>[a.id,asset(a.id)])
  const routes=()=>model.recipes.map(r=>[r.id,recipe(r.id)])
  return {place,asset,part,recipe,instance,trail,spaces,machines,routes,order}
}
