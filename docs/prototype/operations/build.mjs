// Offline display projections only. No Scheme evaluation or live adapters.
import {readFileSync as read, writeFileSync as write} from 'node:fs'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {readinessData} from './readiness-data.mjs'
const location=p=>new URL(p,import.meta.url), text=p=>read(location(p),'utf8')
const files={A:'industrial/bearing',B:'industrial/bcm',D:'industrial/gearbox',C:'industrial/harness',E:'smt/electronics'}
// Only the bundled examples' literal part/recipe forms; not a compiler or an applicability check.
function catalog(file){
  const source=file+'.scm', raw=text('../../../examples/'+source)
  const version=Number(raw.match(/\(factory "[^"]+" (\d+)/)[1])
  const forms=raw.replace(/^[ \t]*;;.*$/gm,'').split(/^  (?=\(\w)/m)
  const pools=new Map(Array.from(raw.matchAll(/\(pool "([^"]+)" "([^"]+)"/g),m=>[m[1],m[2]]))
  function step(form){
    const name=form.split('"')[0],control=form.match(/\(control "([^"]+)" "([^"]+)"/)
    const needs=[...form.matchAll(/\(require "([^"]+)"/g)].map(m=>{
      assert(pools.has(m[1]),`${source}: ${name} / ${m[1]}`)
      return {name:m[1],kind:pools.get(m[1])}
    })
    const feeds=[...form.matchAll(/\(feed "([^"]+)" "([^"]+)"(?: "([^"]+)")?\)/g)].map(([,part,position,recipe='-'])=>({part,position,recipe}))
    const checks=[control?.[2],...Array.from(form.matchAll(/\(check "([^"]+)"/g),m=>m[1])].filter(x=>x&&x!=='-')
    return {name,needs,feeds,checks,control:control?.[1],identify:form.match(/\(identify "([^"]+)"/)?.[1]}
  }
  const parts=forms.flatMap(form=>{
    const m=form.match(/^\(part "([^"]+)" "([^"]+)" "([^"]+)" "([^"]+)"/)
    if(!m)return []
    const [,id,label,unit,kind]=m
    return [{id,label,unit,kind,bom:[...form.matchAll(/\(need "([^"]+)" (\d+)\)/g)].map(([,code,q])=>[code,+q])}]
  })
  const products=parts.filter(p=>p.kind==='finish'),components=parts.filter(p=>p.kind==='make')
  const manufactured=[...products,...components]
  for(const p of manufactured){
    p.routes=forms.flatMap(form=>{
      const m=form.match(/^\(recipe "([^"]+)" "([^"]+)"/)
      if(!m||m[2]!==p.id)return []
      const steps=form.split('(op "').slice(1).map(step)
      assert(steps.length);return [{id:m[1],steps}]
    })
    assert(p.routes.length)
    p.bom=p.bom.map(([code,q])=>{const part=parts.find(x=>x.id===code);return [code,part.label,q,part.unit]})
  }
  const steps=manufactured.flatMap(p=>p.routes.flatMap(r=>r.steps))
  assert.equal(steps.length,raw.match(/\(op "/g).length)
  assert.equal(steps.flatMap(s=>s.needs).length,raw.match(/\(require "/g).length)
  assert.equal(steps.filter(s=>s.control).length,raw.match(/\(control "/g).length)
  assert.equal(steps.filter(s=>s.identify).length,raw.match(/\(identify "/g)?.length||0)
  assert.equal(manufactured.flatMap(p=>p.bom).length,raw.match(/\(need "/g).length)
  const feeds=steps.flatMap(s=>s.feeds)
  assert.equal(feeds.length,raw.match(/\(feed "/g)?.length||0)
  for(const f of feeds){
    assert(parts.some(p=>p.id===f.part))
    if(f.recipe!=='-')assert(components.find(p=>p.id===f.part)?.routes.some(r=>r.id===f.recipe),`${source}: ${f.part} / ${f.recipe}`)
  }
  assert(products.length);return {source,version,products,components,...readinessData(raw,parts,pools,products)}
}
const catalogs=Object.fromEntries(Object.entries(files).map(([id,file])=>[id,catalog(file)]))
const data=JSON.parse(text('../o2mes-c2-b.html').match(/id="models">([\s\S]*?)<\/script>/)[1])
// Only share geometry and labels with an archive of exactly the same artifact.
const {layouts,recipes,parts}=data.s01.model
const {machines,racks,width,depth}=layouts[0]
const {assets,pools,places,operations,executions}=data.s01.model
const {physicalAssets,services,preventivePlans,calibrationPlans}=operations[0]
const assetsById=Object.fromEntries(assets.filter(x=>pools.some(p=>p.kind==='machine'&&p.id===x.pool)).map(x=>{
  const physical=physicalAssets.find(p=>p.equipment===x.id)
  assert(physical&&machines.some(m=>m.asset===x.id))
  const path=[]
  for(let p=places.find(p=>p.id===x.place);p;p=places.find(y=>y.id===p.parent))path.unshift(p.id)
  return [x.id,{id:x.id,pool:x.pool,place:x.place,shift:x.shift,path,physical:physical.id,serial:physical.serial}]
}))
assert.equal(machines.length,Object.keys(assetsById).length)
const equipment={width,depth,places:places.filter(p=>Object.values(assetsById).some(a=>a.path.includes(p.id))),assetsById,services,preventivePlans,calibrationPlans,standards:executions[0].standards}
// Requested actions from separate training cases. No execution, inferred outcomes or asset joins.
function inputs(file,pattern){
  const raw=text('../../../examples/'+file+'.scm')
  return [...raw.matchAll(pattern)].map(m=>[m[1],...Array.from(m[2].matchAll(/"([^"]+)"|(\d+)/g),v=>v[1]??Number(v[2]))])
}
const serviceExamples={
  repair:inputs('factory/P22',/\((fault|open-repair|start-repair|finish-repair|verify-repair)\s+([^()]+)\)/g),
  plans:inputs('business/assurance',/\((service-plan|preventive-plan|calibration-plan|calibration-point)\s+([^()]+)/g),
  calibration:inputs('business/assurance-trial',/\((open-calibration|record-calibration|review-calibration)\s+([^()]+)\)/g)
}
assert.deepEqual(serviceExamples.repair.map(x=>x[0]),['fault','open-repair','start-repair','finish-repair','verify-repair'])
assert.deepEqual(serviceExamples.plans.map(x=>x[0]),['service-plan','preventive-plan','calibration-plan','calibration-point'])
assert.deepEqual(serviceExamples.calibration.map(x=>x[0]),['open-calibration','record-calibration','review-calibration'])
const materials=Object.fromEntries(parts.map(({id,label,kind,unit})=>[id,{label,kind,unit}]))
// Keep the independent delivery exercise as literal scenario inputs, never an event log.
const kitModel=text('../../../examples/business/kitting.scm')
const kitUnits=new Map(Array.from(kitModel.matchAll(/\(part "([^"]+)" "[^"]+" "([^"]+)"/g),m=>[m[1],m[2]]))
const sourceUnits=new Map(Array.from(kitModel.matchAll(/\(stock "([^"]+)" "([^"]+)"/g),m=>[m[1],kitUnits.get(m[2])]))
const exercise=text('../../../examples/business/kitting-trial.scm').split('\n').flatMap(line=>{
  const m=line.match(/^\s*\(at (\d+) "[^"]+" \((prepare-kit|deliver-input|exchange-input|return-input) (.+)$/)
  if(!m)return []
  const args=Array.from(m[3].matchAll(/"([^"]+)"|(\d+)/g),x=>x[1]??Number(x[2]))
  const [lot,step,,ref,prior,source,qty,target,reason]=args
  const unit=sourceUnits.get(source)
  if(source)assert(unit)
  return [{time:+m[1],verb:m[2],lot,step,ref,prior,source,qty,unit,target,reason}]
})
assert(exercise.length&&exercise.every(x=>x.ref&&x.lot&&x.step))
const units=Object.fromEntries(recipes.map(r=>[r.id,parts.find(p=>p.id===r.part).unit]))
const products=Object.fromEntries(recipes.map(r=>[r.id,parts.find(p=>p.id===r.part).label]))
const archives=['p20','s01'].map(k=>{
  const {test,job,events,end}=data[k]
  const requestsSeen=new Set()
  for(const [i,x] of events.entries()){
    assert(x.request_id&&x.time_ms<=end&&(!i||x.time_ms>=events[i-1].time_ms))
    if(!i||x.request_id!==events[i-1].request_id){
      assert(!requestsSeen.has(x.request_id));requestsSeen.add(x.request_id)
    }
  }
  for(const r of job.resource_actuals){
    const e=events[r.token-1].event
    assert.deepEqual([e[0],e[2],e[3],e[4],e[6],e[10]],['dispatched',r.token,r.step,r.machine,r.qty,r.recipe])
  }
  // This desk accepts only archives with unambiguous inspection visits and direct references.
  const requests=events.filter(x=>x.event[0]==='inspection-required')
  assert.equal(requests.length,new Set(job.measurements.map(x=>x.token)).size)
  for(const x of job.measurements){
    const visit=job.resource_actuals.find(r=>r.token===x.token)
    assert(visit&&visit.lots.length===1&&visit.lots[0]===x.lot&&visit.recipe===x.recipe&&visit.step===x.step&&x.job===job.id)
    assert(requests.some(({event:e})=>e[1]===x.token&&e[2]===x.spec))
    assert.deepEqual(events[x.seq-1].event,['reading',x.lot,x.token,x.spec,x.revision,x.value,x.unit,x.gauge,x.inspector,x.failed,x.reference,x.supersedes])
    if(x.supersedes!=='-')assert.equal(job.measurements.filter(m=>m.token===x.token&&m.reference===x.supersedes&&m.seq<x.seq&&m.spec===x.spec&&m.revision===x.revision&&m.unit===x.unit).length,1)
  }
  for(const d of job.decisions){
    assert.deepEqual(events[d.seq-1].event,['quality-decision',d.lot,d.token,d.actor,d.action,d.reason,d.reference])
    assert.equal(job.measurements.filter(x=>x.token===d.token&&x.job===d.job&&x.lot===d.lot&&x.reference===d.reference&&x.seq<d.seq).length,1)
  }
  const manifest=data[k].manifest
  assert.equal(manifest.digest,data.s01.manifest.digest)
  for(const r of job.resource_actuals){
    const asset=assetsById[r.machine]
    assert(asset&&asset.physical===r.physical&&asset.serial===r.serial&&asset.place===r.place)
    assert.equal(events[r.token-1].event[4],r.machine)
  }
  for(const x of job.measurements){
    assert(job.resource_actuals.some(v=>v.token===x.token&&v.machine===x.gauge))
    assert(equipment.standards.some(y=>y.gauge===x.gauge&&y.id===x.spec&&y.revision===x.revision&&y.unit===x.unit))
  }
  // Issuance identifies the work batch, not a storage bin, dispatch or delivery.
  const lots=new Set(events.filter(x=>x.event[0]==='lot'&&x.event[2]===job.id).map(x=>x.event[1]))
  for(const r of job.resource_actuals){
    assert.deepEqual(r.path,assetsById[r.machine].path)
    assert(r.lots.length&&r.lots.every(id=>lots.has(id)))
    assert(Number.isFinite(r.start_ms)&&r.start_ms>=0&&r.end_ms>r.start_ms&&r.end_ms<=end)
    if(r.lots.length>1){
      const loads=events.filter(({event:e})=>e[0]==='loaded'&&e[1]===r.token)
      assert.deepEqual(loads.map(x=>x.event[2]).sort(),[...r.lots].sort())
      assert.equal(loads.reduce((n,x)=>n+x.event[3],0),r.qty)
    }
  }
  for(const {event:e,seq} of events){
    assert.equal(events[seq-1].seq,seq)
    if(e[0]==='serialized'&&e[3]===job.id){
      assert(lots.has(e[2]))
      assert.equal(job.material_actuals.filter(x=>x.action==='received'&&x.lot===e[2]&&x.seq<seq).length,1)
    }
  }
  for(const x of job.corrections)assert.equal(events[x.seq-1].event[1],job.id)
  const issues=events.filter(x=>x.event[0]==='issued'&&lots.has(x.event[1])).map(({event,seq,time_ms})=>{
    const [action,wip,lot,part,qty]=event
    return {seq,time_ms,action,wip,lot,part,qty,unit:materials[part].unit}
  })
  for(const x of job.material_actuals){
    assert.equal(x.unit,materials[x.part].unit)
    assert(racks.some(r=>r.bin===x.bin))
    const e=events[x.seq-1].event
    if(x.action==='consumed'){
      assert.deepEqual(e,['consumed',x.wip,x.lot,x.part,x.qty])
      assert(job.resource_actuals.some(r=>r.token===x.token&&r.lots.includes(x.wip)))
    }else assert.deepEqual(e,['received',x.lot,x.part,x.qty,x.bin,job.id])
  }
  return {test,job,events,end,manifest,issues}
})
const css=text('../c2-b/studio.css').match(/^:root\s*\{[^}]+\}/)[0]+'\n'+text('operations.css')+'\n'+text('workbench.css')+'\n'+text('production.css')+'\n'+text('quality.css')+'\n'+text('stock.css')+'\n'+text('equipment.css')+'\n'+text('workspace.css')+'\n'+text('monitor.css')+'\n'+text('analysis.css')+'\n'+text('scenarios.css')+'\n'+text('plan.css')+'\n'+text('readiness.css')+'\n'+text('comparison.css')+'\n'+text('replay-views.css')+'\n'+text('scenario-input.css')+'\n'+text('plan-options.css')
// Keep the standalone IDE intact. Its original header is represented by the outer navigation.
const ide=text('../planning/index.html').replace('</style>',`\n${text('embedded.css')}</style>`)
assert(ide.includes('id="engineering"'))
const js=buildSync({entryPoints:[fileURLToPath(location('app.js'))],bundle:true,write:false,charset:'utf8',minify:true,target:'es2022',format:'iife'}).outputFiles[0].text
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>O2MES · 运营工作区</title><style>${css}</style></head><body><div id="app"></div><dialog aria-labelledby="caption"></dialog><script type="application/json" id="sources">${JSON.stringify({catalogs,archives,products,units,machines,racks,materials,exercise,equipment,serviceExamples,ide}).replaceAll('<','\\u003c')}</script><script>${js.replaceAll('</script','<\\/script')}</script></body></html>`
write(location('index.html'),html);if(process.argv[2]){
  write(process.argv[2],css)
  write(process.argv[2]+'.ide.css',ide.match(/<style>([\s\S]*?)<\/style>/)[1])
}
console.log('Catalogs',Object.values(catalogs).map(c=>c.products.length),'archived visits',archives.map(a=>a.job.resource_actuals.length))
