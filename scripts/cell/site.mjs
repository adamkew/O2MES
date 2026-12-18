// Resume a completed *local* rehearsal for additional orders.
// The original report is immutable. Each attachment has a new session log.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {readFile,mkdtemp} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {connectCell} from './adapter.mjs'

const [directory,http='7375',tcp='7376',report='7377']=process.argv.slice(2)
assert.ok(directory,'Usage: node scripts/cell/site.mjs test-results/machining-XXXXXX [http tcp report]')
assert.notEqual(process.env.O2MES_PRODUCTION,'1','Only the local rehearsal is supported')
const dir=resolve(directory)
const {plant,id,job,revision,manifest}=JSON.parse(await readFile(join(dir,'evidence.json'),'utf8'))
assert.ok(plant&&id===plant.id&&revision===plant.revision&&manifest.digest===plant.digest)
const html=await readFile(join(dir,'walkthrough.html'))
const key=randomBytes(32).toString('hex')
const out=await mkdtemp(join(dir,'session-'))
const studio=spawn('./bin/studio',[http,tcp,join(dir,'studio')],{
  stdio:['ignore','pipe','inherit'],env:{...process.env,O2MES_DEVICE_KEY:key}})
const lines=createInterface({input:studio.stdout})
const playback=createServer((req,res)=>{
  if(req.url!=='/'||req.method!=='GET')return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'"})
  res.end(html)
})
let cell,check,stopped=false
async function stop(){
  if(stopped)return
  stopped=true
  clearInterval(check)
  if(playback.listening)playback.close()
  await cell?.close()
  lines.close()
  if(studio.exitCode===null&&!studio.signalCode)studio.kill()
}
try{
  const [first]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  const origin='http://127.0.0.1:'+JSON.parse(first).port
  const active=await (await fetch(origin+'/api/projects/'+id+'/active')).json()
  assert.equal(active.manifest.digest,manifest.digest,'Release changed. Verify the new model before attaching.')
  assert.equal(active.revision,revision)
  cell=await connectCell({origin,id,key,out})
  playback.listen(Number(report),'127.0.0.1')
  await once(playback,'listening')
  console.log(JSON.stringify({origin,id,job,session:out,container:cell.info.run,
    report:'http://127.0.0.1:'+playback.address().port+'/'}))
  check=setInterval(()=>{
    try{cell.check()}catch(e){console.error(e.message); process.exitCode=1; stop()}
  },2000)
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
  const [code]=await once(studio,'exit')
  if(!stopped)throw Error('Studio exited '+code)
}finally{await stop()}
