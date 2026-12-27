import assert from 'node:assert/strict'

// Literal links in the five review models. Neither a net-requirements calculation
// nor a substitute for resolving default recipes or checking asset eligibility.
export function readinessData(raw,parts,pools,products){
  const shifts=new Map(Array.from(raw.matchAll(/\(shift "([^"]+)" (\d+) (\d+) (\d+)\)/g),([,name,period,offset,duration])=>
    [name,{name,period:+period,offset:+offset,duration:+duration}]))
  const assets=Array.from(raw.matchAll(/\(asset "([^"]+)" "([^"]+)" "([^"]+)" "([^"]+)"/g),([,id,pool,place,shift])=>{
    assert(pools.has(pool)&&shifts.has(shift),id)
    return {id,pool,place,shift:shifts.get(shift)}
  })
  const opening=Array.from(raw.matchAll(/\(stock "([^"]+)" "([^"]+)" (\d+)\)/g),([,lot,id,q])=>{
    assert(parts.some(p=>p.id===id&&p.kind==='buy'),lot)
    return {lot,id,qty:+q}
  })
  for(const [tag,count] of [['asset',assets.length],['shift',shifts.size],['stock',opening.length]]){
    assert.equal(count,raw.match(new RegExp(`\\(${tag} "`,'g'))?.length||0,tag)
  }
  assert.equal(new Set(assets.map(a=>a.id)).size,assets.length)
  assert.equal(new Set(opening.map(a=>a.lot)).size,opening.length)
  const index=new Map(parts.map(p=>[p.id,p]))
  assert.equal(index.size,parts.length)
  for(const product of products)for(const root of product.routes){
    const materials=[],operations=[]
    function walk(parent,route,path,factor){
      if(route)for(const step of route.steps){
        operations.push({path,recipe:route.id,step:step.name,needs:step.needs})
      }
      for(const [id,label,amount,unit] of parent.bom){
        const part=index.get(id),per=factor*amount
        assert(!path.includes(id)&&per>0&&Number.isSafeInteger(per*1000000),id)
        const sources=new Set(route?.steps.flatMap(s=>s.feeds.filter(f=>f.part===id&&f.recipe!=='-').map(f=>f.recipe)))
        const child=sources.size===1?part.routes?.find(r=>sources.has(r.id)):undefined
        materials.push({id,label,unit,kind:part.kind,path,per,source:child?.id})
        // Even when the source is unresolved the MBOM still gives nominal rates.
        // Keep the path but don't collect operations from an arbitrary candidate.
        if(part.kind==='make')walk(part,child,[...path,id],per)
      }
    }
    walk(product,root,[product.id],1)
    root.requirements={materials,operations}
  }
  return {assets,opening}
}
