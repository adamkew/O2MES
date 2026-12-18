// One private, single-writer plant per rehearsal. All business traffic goes
// through Swish. Docker manages lifecycle and supplies a separate audit log.
import {softPlc} from './soft-plc.mjs'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {randomBytes,randomUUID} from 'node:crypto'
import {appendFileSync,existsSync,readFileSync,writeFileSync,renameSync,mkdirSync,realpathSync,openSync,closeSync,fsyncSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'

const prefix='/Applications/Docker.app/Contents/Resources/bin'
const root='.runtime/shadow-sources/machining'
const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim()
const source='8c93958251ee5e563a5163359ee5c22b892e8bc3'
const swish=()=>execFileSync('git',['-C','.runtime/adamkew-swish','rev-parse','HEAD'],{encoding:'utf8'}).trim()
const parse=path=>JSON.parse(readFileSync(path,'utf8'))
const lines=raw=>raw.trim().split('\n').filter(Boolean).map(JSON.parse)
export function save(path,value){
  writeFileSync(path+'.tmp',JSON.stringify(value),{mode:0o600,flush:true})
  renameSync(path+'.tmp',path)
  const dir=openSync(dirname(path),'r')
  try{fsyncSync(dir)}finally{closeSync(dir)}
}

export async function openWire(out,{drill=false,rejoin=false,plc=false}={}){
  assert.equal(git('rev-parse','HEAD'),source)
  assert.equal(git('status','--porcelain','--','vfactory','plants'),'')
  const file=name=>join(out,name)
  let sealed=rejoin&&existsSync(file('manual.jsonl'))
  const infoPath=()=>file(sealed?'manual-container.json':'container.json')
  const previous=rejoin&&parse(infoPath())
  const session=previous?previous.session:'line-'+randomUUID()
  assert.match(session,/^line-[0-9a-f-]{36}$/)
  const state=file('plant-state')
  const keys='.runtime/industrial-keys'
  const keyPath=join(keys,session)
  if(!previous){
    mkdirSync(state,{mode:0o700})
    mkdirSync(keys,{recursive:true,mode:0o700})
    writeFileSync(keyPath,randomBytes(32).toString('hex'),{flag:'wx',flush:true,mode:0o600})
  }
  const env={...process.env,LINE_SESSION:session,LINE_DRILL:drill?'1':'0',LINE_STATE_DIR:realpathSync(state),
    LINE_STATE_KEY:readFileSync(keyPath,'utf8'),LINE_RESTORE:rejoin?'1':'0',
    PLANT_GID:String(process.getgid()),PLANT_UID:String(process.getuid())}
  if(existsSync(prefix+'/docker'))env.PATH=prefix+':'+env.PATH
  const docker=(...args)=>execFileSync('docker',args,{env,encoding:'utf8',maxBuffer:24e6,
    stdio:['ignore','pipe','pipe'],timeout:45000}).trim()
  const compose=(...args)=>docker('compose','-f','compose.industrial.yaml',...(plc?['-f','compose.plc.yaml']:[]),'-p',session,...args)
  const records=rejoin?lines(readFileSync(file('industrial.jsonl'),'utf8')):[]
  if(sealed)records.push(...lines(readFileSync(file('manual.jsonl'),'utf8')))
  const info=previous||{session,source,swish:swish(),drill,boots:[]}
  assert.deepEqual([info.drill,info.source,info.swish],[drill,source,swish()])
  for(const [i,r] of records.entries()){
    assert.equal(r.request.session,session)
    assert.equal(r.request.seq,i+1)
    assert.equal(r.registers[1],info.stamp)
  }
  let child,reader,container,seq=records.length,failure
  const logs=()=>docker('logs',container)
  const inspect=()=>JSON.parse(docker('inspect',container))[0]
  const exists=()=>compose('ps','-a','-q','line')
  const up=()=>compose('up','-d','--no-build','--pull','never','line')
  const writeInfo=()=>save(infoPath(),info)
  if(previous)assert.equal(!!info.plc,plc)
  const control=plc?softPlc({env,file,keyPath,previous,info,compose,docker,writeInfo}):null
  const pendingPath=file('wire-intent.json')
  const archive=file('plant-before.jsonl')
  async function read(){
    let timer
    try{
      const r=await Promise.race([reader.next(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Swish response timeout')),15000)
      })])
      if(r.done)throw Error('Swish disconnected before receipt')
      return JSON.parse(r.value)
    }finally{clearTimeout(timer)}
  }
  async function stopClient(){
    if(child&&child.exitCode===null&&!child.signalCode){
      const end=once(child,'exit',{signal:AbortSignal.timeout(5000)})
      child.kill('SIGKILL')
      await end
    }
  }
  async function openClient(reason){
    await stopClient()
    await control?.start()
    const id=exists()
    if(!id){
      if(info.container)assert.ok(existsSync(join(state,'line.state')),'Missing device state')
      env.LINE_RESTORE=info.container?'1':'0'
      up()
    }else if(info.container)assert.equal(id,info.container)
    container=exists()
    let c=inspect(),exitCode
    if(!c.State.Running){
      assert.equal(c.Id,info.container)
      assert.ok(existsSync(join(state,'line.state')),'Missing device state')
      exitCode=c.State.ExitCode
      docker('start',container)
      c=inspect()
    }
    const started=c.State.StartedAt
    const logSince=()=>docker('logs','--since',started,container)
    let ready
    for(let n=0;!ready;n++){
      if(n>100||!inspect().State.Running)throw Error('Plant failed to restore: '+logSince().slice(-650))
      ready=lines(logSince()).find(x=>x.ready===session)
      if(!ready)await delay(240)
    }
    c=inspect()
    assert.ok(c.HostConfig.ReadonlyRootfs&&c.Mounts.every(m=>!m.RW||m.Type==='tmpfs'||
      (m.Destination==='/state'&&m.Type==='bind'&&m.Source.endsWith('/'+sessionDir()+'/plant-state'))))
    function sessionDir(){return realpathSync(out).split('/').at(-1)}
    const ports=[1883,4840,5020].map(port=>{
      const mapping=c.NetworkSettings.Ports[port+'/tcp']
      assert.ok(mapping.length===1&&mapping[0].HostIp==='127.0.0.1')
      return mapping[0].HostPort
    })
    const newBoot=info.boots.at(-1)?.started!==started
    if(info.container){
      assert.equal(info.image,c.Image)
      assert.equal(info.stamp,ready.stamp)
      if(newBoot){
        assert.ok(ready.restored,'Blank plant cannot take over')
        assert.ok(ready.seq===seq||ready.seq===seq+1,'Plant checkpoint out of sequence')
        if(ready.pending)assert.equal(ready.pending,seq+1)
      }
    }else assert.ok(!ready.restored&&ready.seq===0)
    Object.assign(info,{container:c.Id,image:c.Image,ports,stamp:ready.stamp})
    if(newBoot)info.boots.push({container:c.Id,started,reason,exitCode,...ready})
    writeInfo()
    failure=null
    child=spawn('bin/industrial-line',[...ports,session],{stdio:['pipe','pipe','inherit']})
    child.on('error',e=>{failure=e})
    child.stdin.on('error',e=>{failure=e})
    reader=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    assert.equal((await read()).ready,session)
  }
  async function transmit(request){
    if(failure||child.exitCode!==null||child.signalCode)throw failure||Error('Swish disconnected')
    child.stdin.write(JSON.stringify(request)+'\n')
    return read()
  }
  async function exchange(dispatch=[],start=[],inspectOnly=false,approval){
    const request={session,seq:seq+1,dispatch,start,...(inspectOnly?{inspect:true}:{}),...(approval?{approval}:{})}
    // A timeout leaves exactly one unresolved request. Reuse its original
    // session, sequence and body. Never allocate another physical start.
    if(existsSync(pendingPath)){
      const pending=parse(pendingPath)
      if(pending.seq>seq)assert.deepEqual(pending,request,'Unresolved command differs')
    }
    save(pendingPath,request)
    let response
    try{response=await transmit(request)}
    catch(error){
      const oldPid=child.pid
      const oldBoot=info.boots.length
      await openClient('in-flight')
      assert.deepEqual(parse(pendingPath),request)
      response=await transmit(parse(pendingPath))
      const proof={seq:request.seq,oldPid,newPid:child.pid,reason:error.message,oldBoot,newBoot:info.boots.length}
      appendFileSync(file('retries.jsonl'),JSON.stringify(proof)+'\n',{flush:true})
      console.log('Recovered wire request',proof)
    }
    const {mqtt,opcua,registers}=response
    assert.deepEqual(mqtt.queued,dispatch)
    assert.equal(mqtt.seq,request.seq)
    assert.equal(opcua.seq,request.seq)
    assert.equal(registers[0],request.seq)
    assert.equal(registers[6],mqtt.sim%65536)
    assert.equal(registers[1],info.stamp)
    assert.equal(mqtt.starts,(records.at(-1)?.mqtt.starts||0)+start.length,'Physical start count')
    const row={request,...response}
    control?.observe(row)
    appendFileSync(file(sealed?'manual.jsonl':'industrial.jsonl'),JSON.stringify(row)+'\n',{flush:true})
    records.push(row)
    seq=request.seq
    return response
  }
  function audit(){
    assert.ok(!sealed)
    const raw=(existsSync(archive)?readFileSync(archive,'utf8'):'')+logs()+'\n'
    writeFileSync(file('plant-boots.jsonl'),raw)
    const all=lines(raw)
    const actual=all.filter(x=>x.rx)
    assert.equal(actual.length,records.length)
    for(const [i,r] of records.entries()){
      assert.deepEqual(actual[i],{rx:r.request,tx:r.mqtt,ua:r.opcua,hr:r.registers})
    }
    writeFileSync(file('plant.jsonl'),[all[0],...actual].map(x=>JSON.stringify(x)).join('\n')+'\n')
    return {...(plc?{scans:control.audit()}:{}),cuts:all.filter(x=>x.power_loss),retries:lines(readFileSync(file('retries.jsonl'),'utf8'))}
  }
  // The fault injector owns only this private Docker Compose project.
  async function interrupt(kind){
    assert.ok(drill&&!sealed&&['destroy','moving'].includes(kind))
    const packet=await exchange([],[],true)
    const proof={kind,pid:child.pid,seq,container,sim:packet.mqtt.sim,retained:packet.opcua.retained}
    if(kind==='destroy'){
      assert.equal(container,info.container)
      assert.equal(inspect().Config.Labels['com.docker.compose.project'],session)
      appendFileSync(archive,logs()+'\n',{flush:true})
      docker('rm','--force',container)
      await stopClient()
      assert.equal(exists(),'')
      proof.removed=true
    }else{
      await stopClient()
      // Passive, independent FC03 witness. The MES client is dead, the
      // simulator still owns the clock. No step request is sent.
      const sample=()=>JSON.parse(execFileSync('bin/observe',
        ['modbus','observer','1','127.0.0.1',info.ports[2],'41','0','16'],
        {encoding:'utf8',timeout:5000})).payload.value
      proof.observations=[sample()]
      for(let n=0;n<28;n++){
        await delay(230)
        const h=sample()
        assert.deepEqual(h.slice(0,2),packet.registers.slice(0,2))
        proof.observations.push(h)
        if(h[6]-proof.sim>=14&&h[4]>packet.registers[4])break
      }
      assert.ok(proof.observations.at(-1)[6]>proof.observations[0][6])
    }
    save(file(kind+'.json'),proof)
    return proof
  }
  async function close(){
    await stopClient()
    if(container&&exists()===container){
      if(sealed)writeFileSync(file('plant-session.jsonl'),logs()+'\n')
      compose('down','--timeout','2')
    }
  }
  try{
    await openClient(rejoin?'rejoin':'initial')
    function inventory(){
      assert.ok(control?.fault)
      const read=execFileSync('bin/observe',['opcua','onsite',String(seq),info.ports[1],'ns=2;s=Line/Onsite'],
        {encoding:'utf8',timeout:8000})
      const evidence=JSON.parse(JSON.parse(read).payload.value.Body)
      appendFileSync(file('onsite.jsonl'),JSON.stringify(evidence)+'\n',{flush:true})
      return evidence
    }
    return {exchange,records,info,close,interrupt,audit,control,inventory,seal(){
      sealed=true
      writeInfo()
      writeFileSync(file('manual.jsonl'),'',{flag:'a',flush:true})
    },get pid(){return child.pid},
      get disconnected(){return !!(failure||child.exitCode!==null||child.signalCode)}}
  }catch(e){
    if(!rejoin)await close()
    else await stopClient()
    throw e
  }
}
