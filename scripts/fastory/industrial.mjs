import assert from 'node:assert/strict'
import {spawn,spawnSync,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {appendFileSync,writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {localDocker} from './channel.mjs'

const node='ns=2;s=Line/Snapshot'
const lines=s=>s.trim().split('\n').filter(Boolean).map(JSON.parse)

// Reconstruct all 16 Modbus words independently from UA sensor positions,
// the MQTT event stream and the expected session. Fail closed on a torn scan.
export function decodeScan(row,request,stamp,counts){
  const {mqtt:m,opcua:u,registers,mid}=row
  const {session,seq}=request
  assert.ok(mid>0&&row.node===node&&stamp>0)
  for(const x of [m,u]){
    assert.deepEqual([x.session,x.seq,x.sim,x.stamp],[session.run,seq,u.snapshot.time,stamp])
  }
  assert.deepEqual(u.project,session)
  const t=u.snapshot
  const mask=prefix=>t.busy.filter(b=>b.startsWith(prefix)).reduce((n,b)=>n|1<<(+b.slice(1)-1),0)
  const slots=[0,0,0]
  for(const p of t.positions){
    assert.ok(p.ws>=1&&p.ws<=12&&p.z>=1&&p.z<=4)
    const i=(p.ws-1)*4+p.z-1
    assert.equal(slots[i>>4]&(1<<(i%16)),0)
    slots[i>>4]|=1<<(i%16)
  }
  for(const e of m.raw){
    if(e.topic!=='Event')continue
    const event=e.msg.Msg||e.msg.MSG
    if(event==='RobotStopDrawing')counts[2]++
    if(event==='ConveyorStopTransferring'){
      counts[0]++
      if(e.msg.To==='5')counts[1]++
    }
  }
  assert.deepEqual(registers,[seq,stamp,t.time&65535,t.time>>>16,t.stored,t.free,
    mask('C'),mask('R')|(t.loading?4096:0)|(t.unloading?8192:0),...slots,
    t.positions.length,t.positions.filter(p=>p.wait).length,...counts])
  assert.equal(t.free+t.positions.length,18)
  return {session:u.project,seq,time:t.time,frames:u.frames,raw:m.raw,ticks:[...m.history,t],retained:u.retained}
}

export async function openIndustrial(out,session,drill){
  const {name,env,docker,source}=localDocker()
  const file=f=>join(out,f)
  const {run}=session
  env.LINE_SESSION=run
  const compose=(...args)=>docker('compose','-p',name,'-f','compose.fastory.yaml',...args)
  const inspect=id=>JSON.parse(docker('inspect',id))[0]
  const swish=execFileSync('git',['-C','.runtime/adamkew-swish','rev-parse','HEAD'],{encoding:'utf8'}).trim()
  const info={session,source,swish,name,drill,transport:'industrial',boots:[]}
  const save=()=>writeFileSync(file('container.json'),JSON.stringify(info,null,2))
  const counts=[0,0,0]
  let client,reader,failure,seq=0,time=0,sealed=false,last
  async function read(){
    let timer
    try{
      const r=await Promise.race([reader.next(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Swish field exchange timeout')),15000)
      })])
      if(r.done)throw Error('No Swish reply at scan '+(seq+1))
      return JSON.parse(r.value)
    }finally{clearTimeout(timer)}
  }
  async function stopClient(){
    if(client&&client.exitCode===null&&!client.signalCode){
      const exit=once(client,'exit',{signal:AbortSignal.timeout(5000)})
      client.stdin.end()
      await exit
    }
  }
  function owned(c){
    assert.ok(c.State.Running&&c.HostConfig.ReadonlyRootfs&&c.Config.Labels['com.docker.compose.project']===name)
    assert.ok(c.Mounts.every(m=>!m.RW||m.Type==='tmpfs'))
  }
  async function connect(){
    const g=inspect(info.gateway),p=inspect(info.container)
    owned(g)
    owned(p)
    assert.equal(p.State.StartedAt,info.plantStarted)
    let ready
    for(let i=0;i<100&&!ready;i++){
      const log=docker('logs','--since',g.State.StartedAt,g.Id)
      ready=lines(log).find(x=>x.ready===run)
      if(!ready){
        if(!inspect(g.Id).State.Running)throw Error('Gateway stopped before handshake')
        await delay(200)
      }
    }
    assert.ok(ready,'Timed out starting gateway')
    assert.deepEqual([ready.run,ready.seq,ready.offline],[run,seq,!!seq])
    if(seq)assert.equal(ready.stamp,info.stamp)
    else{
      assert.equal(ready.available,18)
      Object.assign(info,{sha256:ready.sha256,stamp:ready.stamp,available:ready.available})
    }
    const ports=[1883,4840,5020].map(k=>{
      const bindings=g.NetworkSettings.Ports[k+'/tcp']
      assert.equal(bindings.length,1)
      assert.equal(bindings[0].HostIp,'127.0.0.1')
      return bindings[0].HostPort
    })
    failure=null
    client=spawn('bin/industrial-line',[...ports,run],{stdio:['pipe','pipe','inherit']})
    client.on('error',e=>{failure=e})
    client.stdin.on('error',e=>{failure=e})
    reader=createInterface({input:client.stdout})[Symbol.asyncIterator]()
    assert.equal((await read()).ready,run)
    info.boots.push({started:g.State.StartedAt,ports,client:client.pid,...ready})
    save()
  }
  async function transmit(rx){
    if(failure)throw failure
    client.stdin.write(JSON.stringify(rx)+'\n')
    return read()
  }
  async function exchange(dispatch,start,resume,inspectOnly=false){
    const request={seq:seq+1,session,dispatch,start,resume,drill,...(inspectOnly?{inspect:true}:{})}
    const rx={session:run,seq:request.seq,request}
    const row=await transmit(rx)
    const packet=decodeScan(row,request,info.stamp,counts)
    assert.ok(packet.time>=time)
    time=packet.time
    seq=packet.seq
    // Deliberately send a duplicate start over the real MQTT connection.
    if(start.length&&!info.echo){
      const again=await transmit(rx)
      assert.notEqual(again.mid,row.mid)
      assert.deepEqual({...again,mid:row.mid},row)
      info.echo={seq,mid:row.mid,repeat:again.mid}
      save()
    }
    const record={rx,...row}
    appendFileSync(file(sealed?'manual-industrial.jsonl':'industrial.jsonl'),JSON.stringify(record)+'\n')
    appendFileSync(file(sealed?'manual.jsonl':'rtu.jsonl'),JSON.stringify(request)+'\n'+JSON.stringify(packet)+'\n')
    last=packet
    return packet
  }
  function observe(){
    const [,,port]=info.boots.at(-1).ports
    return spawnSync('bin/observe',['modbus','witness','1','127.0.0.1',port,'41','0','16'],
      {encoding:'utf8',timeout:8000})
  }
  function history(){
    assert.ok(!sealed)
    const records=lines(readFileSync(file('industrial.jsonl'),'utf8'))
    assert.equal(records.length,seq)
    const totals=[0,0,0]
    const scans=records.map((row,i)=>{
      const {request}=row.rx
      assert.deepEqual(request.session,session)
      assert.equal(request.seq,i+1)
      return {...decodeScan(row,request,info.stamp,totals),request}
    })
    assert.equal(scans.at(-1).time,time)
    assert.deepEqual(totals,counts)
    return scans
  }
  async function interrupt(){
    assert.ok(drill&&seq&&info.boots.length===1)
    owned(inspect(info.gateway))
    const before=observe()
    assert.equal(before.status,0,before.stderr)
    assert.equal(JSON.parse(before.stdout).payload.value[0],seq)
    // Cut power only to this rehearsal's gateway. Do not stop the plant.
    docker('kill',info.gateway)
    const [broker,ua]=info.boots.at(-1).ports
    const failed=args=>{
      const r=spawnSync('bin/observe',args,{encoding:'utf8',timeout:9000})
      assert.ok(r.status>0&&!r.stdout&&!r.error,'Expected failed Swish read: '+args[0])
      return {status:r.status,error:r.stderr.slice(-400)}
    }
    const mqtt=failed(['mqtt','127.0.0.1',broker,'o2mes/'+run+'/receipt','1'])
    const opcua=failed(['opcua','witness','1',ua,node])
    const down=observe()
    assert.ok(down.status>0&&!down.stdout&&!down.error,'FC03 still accessible')
    assert.ok(!inspect(info.gateway).State.Running)
    assert.equal(inspect(info.container).State.StartedAt,info.plantStarted)
    await stopClient()
    last=undefined
    info.outage={seq,time,mqtt,opcua,before:JSON.parse(before.stdout).payload.value,
      exit:inspect(info.gateway).State.ExitCode,failedRead:down.status,reason:down.stderr.slice(-400)}
    save()
    return info.outage
  }
  async function reconnect(){
    assert.equal(info.outage.seq,seq)
    docker('start',info.gateway)
    await connect()
    const fresh=await exchange([],[],[],true)
    const after=observe()
    assert.equal(after.status,0,after.stderr)
    info.outage.after=JSON.parse(after.stdout).payload.value
    assert.equal(info.outage.after[0],seq)
    save()
    return fresh
  }
  function archive(){
    for(const k of ['gateway','container']){
      const log=docker('logs',info[k])
      writeFileSync(file(k==='gateway'?'gateway.jsonl':'plant.jsonl'),log+'\n')
    }
  }
  async function close(){
    try{await stopClient()}finally{compose('down','--timeout','1')}
  }
  try{
    compose('up','-d','--no-build','--pull','never')
    const p=inspect(compose('ps','-a','-q','plant'))
    const g=inspect(compose('ps','-a','-q','gateway'))
    assert.equal(Object.keys(p.NetworkSettings.Networks).length,1)
    assert.equal(Object.keys(p.NetworkSettings.Ports).length,0)
    const network=Object.keys(p.NetworkSettings.Networks)[0]
    assert.ok(JSON.parse(docker('network','inspect',network))[0].Internal)
    Object.assign(info,{network,container:p.Id,image:p.Config.Image,plantStarted:p.State.StartedAt,
      gateway:g.Id,gatewayImage:g.Image})
    await connect()
    return {info,exchange,close,interrupt,reconnect,archive,history,seal(){sealed=true},
      get time(){return time},get last(){return last}}
  }catch(e){
    if(info.gateway)console.error(spawnSync('docker',['logs','--tail','15',info.gateway],{env,encoding:'utf8'}).stderr)
    await close()
    throw e
  }
}
