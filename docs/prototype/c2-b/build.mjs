// Run from any directory. No HTTP server, Studio project or persisted database.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const root=fileURLToPath(new URL('../../../',import.meta.url)), here=fileURLToPath(new URL('.',import.meta.url))
const read=path=>readFileSync(path,'utf8')
const cli=(...args)=>JSON.parse(execFileSync('./bin/mes',args,{cwd:root,maxBuffer:16*1024*1024,encoding:'utf8'}))
const tmp=mkdtempSync(join(tmpdir(),'o2-c2b-'))
const catalog=JSON.parse(read(join(root,'examples/catalog.json'))).factories
const model=id=>'examples/'+catalog.find(f=>f.id===id).model
const data={}
function collect(id,title,source,test,expected){
  const {ok,fulfilled,model,ir,manifest,events,time_ms,operations,verification}=cli('factory',source,'examples/'+test+'.scm')
  assert(ok&&fulfilled&&manifest.metamodel===24)
  assert.equal(operations.jobs.length,1)
  const job=operations.jobs[0]
  assert.deepEqual([events.length,job.resource_actuals.length,job.measurements.length],expected)
  assert.equal(verification.checked,job.resource_actuals.length)
  assert(events.every((e,i)=>e.seq===i+1&&(!i||e.time_ms>=events[i-1].time_ms)))
  for(const a of job.resource_actuals){
    const ev=events[a.token-1]
    assert.equal(ev.event[0],'dispatched');assert.equal(ev.time_ms,a.dispatch_ms)
    assert.deepEqual([ev.event[2],ev.event[3],ev.event[4],ev.event[10]],[a.token,a.step,a.machine,a.recipe])
  }
  for(const m of job.measurements)assert.equal(events[m.seq-1].event[5],m.value)
  if(id==='s01'){
    assert.equal(job.good,100)
    assert.equal(job.material_actuals.filter(a=>a.action==='consumed'&&a.part==='BOLT').reduce((n,a)=>n+a.qty,0),800)
    assert.equal(model.recipes.flatMap(r=>r.steps).length,25)
  }
  if(id==='unit')assert.equal(events.filter(e=>e.event[0]==='unit-assigned').length,5)
  // Store the full engineering model. Restrict the replay dataset to native event and per-job records.
  data[id]={title,test,model,ir,manifest,events,end:time_ms,job}
  console.log(id,model.name,model.recipes.length,'routes /',events.length,'events')
}
try{
  const combo=join(tmp,'combo.scm')
  writeFileSync(combo,cli('factory-compose',model('lydia'),'examples/automotive/lydia-unit.inc.scm').source)
  collect('unit','总装单元组合版',combo,'automotive/lydia-trial',[108,8,2])
  collect('base','原始教学模型',model('lydia'),'automotive/lydia-trial',[101,8,2])
  collect('s01','S01 整单生产',model('factory'),'factory/S01',[1916,219,52])
  collect('p20','P20 孔径复测',model('factory'),'factory/P20',[48,7,3])
  assert.deepEqual(data.s01.model,data.p20.model)
  delete data.p20.model;delete data.p20.ir
  const code=buildSync({entryPoints:[join(here,'main.js')],bundle:true,format:'iife',minify:true,write:false,legalComments:'inline'}).outputFiles[0].text
  const license=read(join(root,'node_modules/lucide/LICENSE'))
  const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:"><title>O2MES · C 2.0-B 工业智能蓝橙</title><style>${read(join(here,'studio.css'))}</style></head><body>
  <div id="app">正在读取离线模型…</div><dialog id="help" aria-label="原型说明"></dialog>
  <script type="application/json" id="models">${JSON.stringify(data).replaceAll('<','\\u003c')}</script>
  <script>/* ${license.replaceAll('*/','* /')} */\n${code.replaceAll(/<\/script/gi,'<\\/script')}</script></body></html>`
  writeFileSync(process.argv[2]||join(here,'../o2mes-c2-b.html'),html)
}finally{rmSync(tmp,{recursive:true,force:true})}
