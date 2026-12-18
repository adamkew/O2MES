// Local acceptance session. Only this test plays the production roles.
// The device adapter never schedules, releases, reports or approves work.
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {connectFastory} from '../scripts/fastory/adapter.mjs'
import {renderFastory} from '../scripts/fastory/report.mjs'
import {serveReport} from '../scripts/industrial/report.mjs'
import {readRun,verifyFastory,compareRuns,checkCorruptions} from './fastory-proof.mjs'
import {checkFastoryView} from './fastory-view.mjs'

assert.notEqual(process.env.O2MES_PRODUCTION,'1')
const key=randomBytes(32).toString('hex')
const serve=process.argv.includes('--serve')
const port=serve?Number(process.env.O2MES_DEMO_PORT||7393):0
assert.ok(!serve||Number.isInteger(port)&&port>1024&&port<65534)
const jobs=[['A',2],['B',3],['C',4]]
const total=jobs.reduce((n,[,qty])=>n+qty,0)
await mkdir('test-results',{recursive:true})
const root=await mkdtemp(resolve('test-results','fastory-industrial-'))
let out,drill
const file=name=>join(out,name)
console.log(root)
let studio,origin,lines,id,line
const url=product=>origin+'/?project='+id+'&product='+product
const rejected=[]
async function boot(){
  const http=drill?port:0
  studio=spawn('./bin/studio',[String(http),String(http?http+1:0),file('studio')],{stdio:['ignore','pipe','inherit'],
    env:{...process.env,O2MES_DEVICE_KEY:key}})
  lines=createInterface({input:studio.stdout})
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(45000)})
  origin='http://127.0.0.1:'+JSON.parse(ready).port
}
async function stop(){
  lines?.close()
  if(studio?.exitCode===null&&!studio.signalCode){
    const exited=once(studio,'exit',{signal:AbortSignal.timeout(10000)})
    studio.kill()
    await exited
  }
}
async function request(path,body,reason){
  const r=await fetch(origin+'/api/projects'+(id?'/'+id+'/':'')+path,{signal:AbortSignal.timeout(30000),
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
  const data=await r.json()
  if(reason){
    assert.ok(!data.ok)
    assert.match(data.error,reason)
    rejected.push({command:body.command[0],error:data.error})
  }else assert.ok(r.ok&&data.ok,(body?.command?.[0]||path)+' '+data.error)
  return data
}
const live=()=>request('live',{query:'result'})
const act=(command,reason,deviceKey)=>request('live',{revision:1,command,id:randomUUID(),deviceKey},reason)
function underLoad(t){
  const count=phase=>t.positions.filter(p=>p.phase===phase).length
  return t.positions.length===total&&count('Draw')===3&&count('TransZone')>=2&&count('blocked')>=2
}
async function loseGateway(before){
  console.log('Disconnecting gateway',line.time)
  const {outage,held}=await line.disconnect()
  await writeFile(file('held.json'),JSON.stringify(held))
  const frozen=held.runs.filter(r=>r.state==='unknown')
  assert.ok(frozen.length&&frozen.every(r=>r.cause==='lost'&&r.previous==='running'))
  assert.equal(frozen.length,before.runs.filter(r=>r.awaiting_release).length)
  assert.deepEqual(held.device_cycles,before.device_cycles)
  assert.deepEqual(held.wip,before.wip)
  for(const k of ['opened','closed','claims','releases','visiting','occupied','in_transit'])
    assert.equal(held.activity[k],before.activity[k])
  assert.equal((await line.pump()).seq,held.seq)
  const interrupted=await live()
  const r=frozen[0],c=held.device_cycles.find(c=>c.token===r.token)
  await act(['finish-work',r.token],/./)
  await act(['verify',r.token,'running','PLAN','GUESS'],/回执/)
  const take=(epoch,piece)=>['device-takeover',epoch,r.token,r.machine,c.job,c.lot,'ready',piece,c.elapsed_ms,
    'Executing','test','-',0,'-','MISMATCH',c.origin,c.destination]
  await act(take(r.epoch,'WRONG'),/不匹配/,key)
  await act(take(r.epoch+1,c.piece),/中断序号/,key)
  assert.equal((await line.status()).seq,held.seq)
  // Reopen the very same project while all three field endpoints are down.
  await stop()
  await boot()
  const reopened=await live()
  for(const k of ['events','runs','wip','device_cycles','activity','stock'])
    assert.deepEqual(reopened[k],interrupted[k],k)
  const restored=await line.reconnect(origin)
  const visits=frozen.map(({token,machine,epoch,visits})=>{
    const prior=held.device_cycles.find(x=>x.token===token)
    const next=restored.device_cycles.find(x=>x.token===token)
    const run=restored.runs.find(x=>x.token===token)
    assert.equal(visits.length,1)
    const visit=visits[0].id
    assert.ok(visit&&before.runs.find(x=>x.token===token).visits[0].id===visit)
    assert.deepEqual([run.visits[0].id,run.epoch,run.state],[visit,epoch+1,'running'])
    assert.deepEqual([prior.piece,prior.job,prior.lot],[next.piece,next.job,next.lot])
    assert.ok(['ready','complete'].includes(next.phase))
    return {token,machine,epoch,visit,piece:next.piece,job:next.job,lot:next.lot,phase:next.phase}
  })
  console.log('Reconnected',line.time,visits.map(x=>x.machine+'/'+x.phase))
  return {outage,at:outage.time,until:line.time,from:before.seq,held:held.seq,restored:restored.seq,visits,
    restarted:true,continued:visits.filter(v=>v.phase==='ready').length,completed:visits.filter(v=>v.phase==='complete').length}
}
async function exercise(){
  const source=await readFile('examples/factory/fastory.scm','utf8')
  const scenario=await readFile('examples/factory/fastory-trial.scm','utf8')
  id=(await request('',{name:'机器人柔性装配环线',source,selected:'main',cases:[{id:'main',title:'三款混线',scenario}]})).id
  const active=await request('active')
  assert.equal(active.revision,1)
  assert.equal((await request('workspace')).status.serial,total)
  assert.equal((await live()).seq,0)
  line=await connectFastory({origin,id,key,out,drill})
  console.log('Docker',line.info.container)
  for(const [suffix,n] of jobs){
    const job='WO-FT-'+suffix
    await act(['schedule-job','O2MES',job,'KIT-'+suffix,'件',n,10,0,Date.now()+3600000,'ASSY-'+suffix])
    await act(['release-job',job])
  }
  const submitted=await live()
  assert.equal(submitted.wip.length,total)
  assert.equal(submitted.events.filter(x=>x.event[0]==='split').length,total)
  let fault,link,probe=false
  for(let i=0;i<600;i++){
    let s=await line.pump()
    if(drill&&!link&&fault?.verified&&underLoad(line.snapshot)){
      link=await loseGateway(s)
      s=await line.status()
    }
    if(i%50===0)console.log('Scan',i,line.time,s.seq,s.serial,s.runs.map(r=>r.machine).join(' '))
    if(s.serial===total)break
    for(const r of s.runs){
      const {machine,token:t,members:[lot]}=r
      const c=s.device_cycles.find(x=>x.token===t)
      if(r.state==='unknown'&&c?.phase==='fault'){
        if(!fault){
          fault={token:t,piece:c.piece,lot,at:line.time,mes:s.seq}
          console.log('Fault',fault)
          const held=(await line.status()).seq
          await act(['restore',machine],/恢复凭据/)
          await act(['verify',t,'running','PLAN','EARLY'],/回执/)
          await act(['finish-work',t],/./)
          await act(['device-frame-v2',t,machine,c.job,lot,'ready','WRONG',c.elapsed_ms+1,'Executing',
            '错误工件','-',0,'-','WRONG-ITEM',c.origin,c.destination],/恢复凭据/,key)
          assert.equal((await line.status()).seq,held)
        }
      }else if(r.state==='unknown'&&c?.phase==='ready'){
        assert.deepEqual([t,lot,c.piece],[fault.token,fault.lot,fault.piece])
        fault.until=line.time
        await act(['restore',machine])
        await act(['verify',t,'running','PLAN','REPAIR-'+t])
        const resumed=await line.status()
        assert.equal(resumed.runs.find(x=>x.token===t).state,'running')
        fault.verified=resumed.seq
        console.log('Resumed',fault)
      }else if(r.state==='dispatched'&&c?.phase==='queued'){
        await act(['ack',t])
        await act(['begin-work',t])
        if(!probe){
          probe=true
          const before=(await line.status()).seq
          await act(['finish-work',t],/完工/)
          await act(['device-frame-v2',t,machine,c.job,lot,'start','FAKE',1,'Executing','test',
            '-',0,'-','BAD',c.origin,c.destination],/适配器/,'invalid')
          assert.equal((await line.status()).seq,before)
        }
      }else if(r.state==='running'&&c?.phase==='complete'){
        await act(['finish-work',t])
      }else if(r.state==='dispatched'&&machine==='CAM'){
        const reading=s.device_cycles.find(x=>x.lot===lot&&x.metric==='特征数'&&x.phase==='complete')
        const spec=active.ir.find(x=>x.op===r.step&&x.recipe===s.wip.find(w=>w.id===lot).recipe).control.standard
        assert.ok(reading&&reading.value===spec.upper&&reading.value===spec.lower)
        const ref='QC-'+reading.piece
        await act(['ack',t])
        await act(['begin-work',t])
        await act(['finish-work',t])
        const measure=value=>['reading',t,reading.metric,1,value,reading.unit,machine,'QC',0,ref,'-']
        await act(measure(reading.value-1),/不一致/)
        await act(measure(reading.value))
        await act(['signal',lot,t,'accept','QC','程序与三项特征已核对',ref])
      }
    }
  }
  const result=await live()
  assert.equal(result.serial,total)
  assert.ok(result.fulfilled)
  assert.equal(!!fault,drill)
  assert.equal(!!link,drill)
  assert.deepEqual((await request('releases/1')).events,result.events)
  await stop()
  await boot()
  const restored=await live()
  for(const k of ['events','device_cycles','operations','trace','stock','wip','serial','activity'])
    assert.deepEqual(restored[k],result[k],k)
  line.archive()
  const evidence={info:line.info,result,fault,link,rejected,replayed:true,source:active.source,manifest:active.manifest}
  assert.ok(!JSON.stringify(evidence).includes(key))
  await writeFile(file('evidence.json'),JSON.stringify(evidence))
  console.log('Replay verified',result.serial,result.seq,result.activity)
  return evidence
}
async function run(inject,baseline){
  drill=inject
  out=drill?root:join(root,'normal')
  await mkdir(out,{recursive:true})
  id=line=undefined
  rejected.length=0
  let server
  try{
    await boot()
    const evidence=await exercise()
    const records=readRun(out)
    const proof=verifyFastory(records)
    await writeFile(file('summary.json'),JSON.stringify(proof.summary,null,2))
    if(!drill)return proof
    checkCorruptions(records)
    const comparison=compareRuns(baseline,proof)
    await writeFile(file('comparison.json'),JSON.stringify(comparison,null,2))
    const html=await renderFastory(out,proof,evidence,comparison)
    console.log('Compared',comparison)
    await checkFastoryView(out,url)
    console.log('Browser checks passed',file('replay.html'))
    if(!serve)return
    server=await serveReport(html,port+2)
    console.log(JSON.stringify({pid:process.pid,container:line.info.container,studio:url('studio'),
      runtime:url('runtime'),operations:url('operations'),report:'http://127.0.0.1:'+(port+2)+'/'}))
    let quit=false
    const stopLoop=()=>{quit=true}
    process.once('SIGTERM',stopLoop)
    process.once('SIGINT',stopLoop)
    studio.once('exit',stopLoop)
    // Keep new manual actions separate from the audited run.
    line.seal()
    while(!quit){
      await delay(900)
      if(!quit)await line.pump()
    }
  }finally{
    server?.close()
    await line?.close()
    await stop()
  }
}
await run(true,await run(false))
