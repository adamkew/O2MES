// Local, single-operator SimFactory cell. No controller endpoints, model writes,
// operator commands or autonomous reporting. A claim is durable BEFORE send.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {appendFileSync,existsSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const machines=['CNC1','DEB1','INS1']
const steps=['缸孔机加工','机器人去毛刺','内窥检测','终检复核']
const done=['machined','deburred','inspected']
const program={OP10:'粗铣端面',OP20:'粗镗缸孔',OP30:'钻油道孔×8',OP40:'精镗缸孔',OP50:'攻丝×6',OP60:'测头测量'}
const revision='8c93958251ee5e563a5163359ee5c22b892e8bc3'
const bin='/Applications/Docker.app/Contents/Resources/bin'
const env={...process.env,PLANT_GID:String(process.getgid()),PLANT_UID:String(process.getuid())}
if(existsSync(bin+'/docker'))env.PATH=bin+':'+env.PATH
const docker=(...args)=>execFileSync('docker',args,{env,encoding:'utf8'}).trim()

function describe(machine,t){
  if(machine==='CNC1'){
    const op=t['Production/ActiveProgram/Step'].split(' ')[0]
    return op?`${op} ${program[op]||''} · ${t['Tools/ActiveTool']||'测头'} · ${t['Monitoring/Spindle/ActualSpeed']} rpm · 负载 ${t['Monitoring/Spindle/Load']}% · 振动 ${t['Monitoring/Vibration/RMS']} mm/s`:'上下料'
  }
  if(machine==='DEB1')return `机器人关节 J1 ${t['Robot/J1']}° · 刷头磨损 ${t['Brush/Wear']}%`
  return `内窥探头 · 孔位 ${t['Probe/HoleIndex']} · 深度 ${t['Probe/Depth']} mm`
}

function outcome(i,msg,native){
  assert.equal(msg.state,'Idle')
  assert.equal(msg.event,done[i])
  assert.equal(native?.event,done[i])
  const t=msg.tags
  if(i===0){
    // Native probe is published with four decimal places in mm. Preserve
    // that precision as integer nanometres in the factory DSL.
    const mm=t['Quality/BoreDiameter']
    assert.ok(Number.isFinite(mm)&&mm>0)
    assert.equal(t['Production/LastCycleTime'],native.data.cycle)
    return [`测头 ${mm.toFixed(4)} mm · 切削循环 ${native.data.cycle} s`,'缸孔直径',Math.round(mm*1e6),'nm']
  }
  if(i===1){
    assert.ok(Number.isFinite(native.data.residual_max))
    return [`最大残余毛刺 ${native.data.residual_max} mm · 刷头磨损 ${t['Brush/Wear']}%`,'残余毛刺',Math.round(native.data.residual_max*1e6),'nm']
  }
  assert.equal(t['Result/LastPart'],msg.serial)
  assert.equal(t['Result/Last'],'OK')
  assert.equal(native.data.result,'OK')
  return [`内窥检测 ${native.data.result} · 末孔 ${t['Probe/HoleIndex']}`,'内窥合格',1,'bool']
}

export async function connectCell({origin,id,key,out}){
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  assert.match(id,/^[0-9a-f-]{36}$/)
  assert.ok(key?.length>=32)
  const run='cell-'+randomUUID()
  const source='.runtime/shadow-sources/machining'
  const git=(...args)=>execFileSync('git',['-C',source,...args],{encoding:'utf8'}).trim()
  assert.equal(git('rev-parse','HEAD'),revision,'Run bin/plants fetch machining')
  assert.equal(git('status','--porcelain','--','vfactory','plants'),'','SimFactory source changed')
  const base=origin+'/api/projects/'+id+'/'
  const request=async(path,body)=>{
    const res=await fetch(base+path,{signal:AbortSignal.timeout(10000),...(body?{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
    const data=await res.json()
    if(!res.ok||!data.ok)throw Error(data.error||path)
    return data
  }
  const active=await request('active')
  const {revision:release,manifest,ir}=active
  assert.deepEqual(ir.map(x=>x.op),steps)
  assert.ok(ir.slice(0,3).every(x=>x.visit==='unit'&&x.release==='signal'&&x.control.strategy.mode==='confirmed'))
  const bindings=machines.map(machine=>({machine,serial:'VF-'+machine}))
  const status=()=>request('live',{query:'status',revision:release})
  const initial=await status()
  assert.equal(initial.operations.site,'壳体加工单元')
  assert.ok(!initial.wip.length&&!initial.runs.length,'Unresolved WIP. Do not replay machine starts.')
  const command=async args=>{
    const r=await request('live',{revision:release,id:randomUUID(),deviceKey:key,command:args})
    assert.equal(r.duplicate,false)
    return r
  }
  const info={id,run,revision:release,digest:manifest.digest,source:revision}
  const raw=join(out,'simfactory.jsonl')
  const log=(dir,data)=>appendFileSync(raw,JSON.stringify({at:Date.now(),dir,data})+'\n')
  const child=spawn('docker',['compose','-f','compose.shadow.yaml','run','--rm','--no-deps','-T','--name',run,'machining-cell'],
    {env,stdio:['pipe','pipe','inherit']})
  const messages=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let closed=false,failure,waiting,loop
  child.on('error',e=>{failure=e})
  child.stdin.on('error',e=>{failure=e})
  const read=async()=>{
    let timer
    try{
      const r=await Promise.race([messages.next(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('SimFactory response timeout')),30000)
      })])
      if(r.done)throw Error('SimFactory exited before receipt')
      const m=JSON.parse(r.value)
      log('in',m)
      return m
    }finally{clearTimeout(timer)}
  }
  const send=data=>{
    if(failure||child.exitCode!==null)throw failure||Error('SimFactory offline')
    log('out',data)
    child.stdin.write(JSON.stringify(data)+'\n')
  }
  async function close(){
    closed=true
    await loop
    if(child.exitCode===null&&!child.signalCode){
      const ended=once(child,'exit',{signal:AbortSignal.timeout(6000)})
      child.stdin.end()
      try{await ended}catch{child.kill()}
    }
  }
  const frame=(d,phase,m,detail,metric='-',value=0,unit='-')=>{
    const ref=run+'-'+d.token+'-'+phase+'-'+(m.elapsed_ms||0)
    // This stationary cell has no transfer contract or observed endpoints.
    return command(['device-frame-v2',d.token,d.machine,d.job,d.lot,phase,m.serial||'-',
      m.elapsed_ms||0,m.state||'Waiting',detail,metric,value,unit,ref,'-','-'])
  }
  async function receive(d){
    const msg=await read()
    for(const [k,v] of Object.entries(d))assert.equal(msg[k],v,'Invalid device correlation '+k)
    return msg
  }
  async function execute(d){
    send({action:'start',...d})
    const i=machines.indexOf(d.machine)
    let native,started=false,piece
    for(;;){
      const m=await receive(d)
      if(!piece)piece=m.serial
      assert.ok(piece&&piece===m.serial)
      if(m.kind==='part'){native=m; continue}
      if(m.kind==='fault'){
        if(started)await frame(d,'fault',m,'设备异常 · '+m.reason)
        throw Error('SimFactory held '+piece+' '+m.reason)
      }
      if(m.kind==='complete'){
        assert.ok(started)
        await frame(d,'complete',m,...outcome(i,m,native))
        return
      }
      assert.equal(m.kind,'state')
      if(!started&&m.state!=='Executing')continue
      await frame(d,started?'sample':'start',m,describe(d.machine,m.tags))
      started=true
    }
  }
  async function poll(){
    while(!closed){
      if(failure||child.exitCode!==null)throw failure||Error('SimFactory exited')
      const s=await status()
      const r=s.runs.find(x=>x.device_controlled&&machines.includes(x.machine)&&x.awaiting_release)
      if(r&&['dispatched','accepted','running'].includes(r.state)){
        const w=s.wip.find(x=>x.id===r.members[0])
        assert.equal(r.step,steps[machines.indexOf(r.machine)])
        assert.equal(w.qty,1)
        assert.equal(w.sku,info.product)
        const d={job:w.order,lot:w.id,product:w.sku,qty:w.qty,orderQty:s.orders.find(o=>o.id===w.order).qty,
          token:r.token,machine:r.machine,step:r.step,revision:release,digest:info.digest}
        const cycle=s.device_cycles.find(x=>x.token===d.token)
        if(!cycle){
          assert.ok(!waiting,'Unresolved dispatch')
          await frame(d,'claim',{},'等待设备接收派工')
          send({action:'dispatch',...d})
          const q=await receive(d)
          assert.equal(q.kind,'queued')
          assert.equal(q.order,d.job)
          await frame(d,'queued',q,'已排队，等待现场开工')
          waiting=d
        }else if(r.state==='running'&&cycle.phase==='queued'){
          assert.deepEqual(waiting,d)
          await execute(d)
          waiting=null
        }
      }
      await delay(r?180:650)
    }
  }
  try{
    const ready=await read()
    assert.equal(ready.kind,'ready')
    assert.deepEqual(ready.machines,machines)
    const [container]=JSON.parse(docker('inspect',run))
    const {HostConfig:h}=container
    assert.equal(h.NetworkMode,'none')
    assert.ok(h.ReadonlyRootfs&&container.Mounts.every(x=>!x.RW||x.Type==='tmpfs'))
    Object.assign(info,{container:container.Id,image:container.Image,network:h.NetworkMode,readOnly:h.ReadonlyRootfs,
      product:ready.product,seed:ready.seed,machines})
    writeFileSync(join(out,'container.json'),JSON.stringify(info,null,2))
    const counter=new Set(initial.device_cycles.filter(x=>x.piece!=='-').map(x=>x.piece)).size
    send({action:'init',counter})
    assert.equal((await read()).counter,counter)
    if(!initial.device_bindings.length)await command(['bind-devices-v1',...bindings.flatMap(x=>[x.machine,x.serial])])
    assert.deepEqual((await status()).device_bindings,bindings)
    loop=poll().catch(e=>{failure=e; console.error('Cell stopped. No automatic retry.',e.message)})
    return {info,close,check(){if(failure)throw failure}}
  }catch(e){await close();throw e}
}
