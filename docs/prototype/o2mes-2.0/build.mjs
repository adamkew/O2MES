// Copy existing kernel-generated evidence; do not start a service or rerun a factory.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read=(name)=>readFileSync(new URL(name,import.meta.url),'utf8')
const raw=read('../o2mes-c2-b.html').match(/<script type="application\/json" id="models">([\s\S]*?)<\/script>/)
assert(raw,'Missing archived kernel evidence')
const records=JSON.parse(raw[1])
const select=(id,model,times,title)=>{
  const {job,manifest,test,events,end}=records[id]
  for(const m of job.measurements){assert.equal(events[m.seq-1].event[5],m.value);assert.equal(events[m.seq-1].time_ms,m.time_ms)}
  for(const t of times)assert(t<=end)
  return {title,test,end,times,version:model.version,runtime:manifest.runtime,
    routes:model.recipes.map(r=>({id:r.id,part:r.part,steps:r.steps.map(s=>s.id)})),
    job:job.id,route:job.recipe,qty:job.qty,unit:job.unit,events,visits:job.resource_actuals.map(a=>({token:a.token,step:a.step,recipe:a.recipe,machine:a.machine,lots:a.lots,time:a.dispatch_ms})),
    readings:job.measurements}
}
const data={unit:select('unit',records.unit.model,[944,949,950,1000,1050,1060,1070],'里达 · 三槽组合试制'),p20:select('p20',records.s01.model,[193000,334000,348000,349000,350000],'精密传动 · P20 复检')}
assert.deepEqual(data.unit.events.slice(82,89).filter(e=>[83,84,88,89].includes(e.seq)).map(e=>[e.seq,e.event[0]]),[[83,'reading'],[84,'quality-decision'],[88,'waiting'],[89,'rework-authorized']])
assert.equal(data.p20.readings.at(-1).supersedes,data.p20.readings.at(-2).reference)
const html=read('shell.html').replace('/*__STYLE__*/',()=>read('prototype.css')).replace('/*__DATA__*/',()=>JSON.stringify(data).replaceAll('<','\\u003c')).replace('/*__APP__*/',()=>read('prototype.js'))
writeFileSync(new URL('index.html',import.meta.url),html)
