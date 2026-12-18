// Closed-loop cell, one isolated Docker process per session. The driver
// executes one accepted dispatch at a time per resource. It has no jobs,
// manufacturing calendar, release rules or automatic route progression.
import assert from 'node:assert/strict'
import {createInterface} from 'node:readline'
import {createServer} from 'node:net'
import {randomInt} from 'node:crypto'
import {openSimulator} from './rtu.mjs'
import {taskFor,drawing} from './site.mjs'

const raw=[],frames=[],ticks=[],locks=new Set(),tasks=new Map(),parts=new Map(),seen=new Set()
let moves=0,handoffs=0,draws=0
const rtu=openSimulator('/sim/Simulator.js',e=>{
  raw.push(e)
  if(e.topic!=='Event')return
  const type=e.msg.MSG||e.msg.Msg
  if(type==='RobotStopDrawing')draws++
  if(type==='ConveyorStopTransferring'){
    moves++
    if(e.msg.To==='5')handoffs++
  }
})
const sim=rtu.state
const at=(ws,z)=>sim.PalletState[ws-1][z-1]
const present=(ws,z)=>sim.ZonesPresence[ws-1][z-1]===1
const key=(ws,z)=>ws+'.'+z
const name=msg=>msg.MSG||msg.Msg
const has=(s,type)=>s.events.find(e=>name(e)===type)
const inks=['','Red','Green','Blue']
let session,sequence=0,drill=false,tripped=false,created=0,stored=0
const send=data=>process.stdout.write(JSON.stringify(data)+'\n')
const hello={sha256:rtu.sha256,available:sim.BufferPallets.numAvailablePallets}

function checkPart(p){
  const a=at(p.ws,p.zone)
  assert.ok(present(p.ws,p.zone)&&a[0]===1&&a[5]===p.pallet,'Pallet sensor / identity mismatch')
  return a.slice(1,5)
}
function record(t,phase,state,detail,value){
  const {token,job,lot,machine}=t.d
  // A station can already be full at acceptance. Combine simultaneous
  // observations instead of advancing the device clock to fit a sample.
  if(phase==='sample'&&rtu.now===t.start){
    const start=frames.find(f=>f.token===token&&f.phase==='start')
    assert.ok(start)
    start.detail+=' · '+detail
    return
  }
  frames.push({time:rtu.now,token,job,lot,machine,phase,state,detail,value,
    piece:t.part?.piece,pallet:t.part?.pallet,elapsed:t.part?Math.max(1,rtu.now-t.start):0,
    station:t.part?.ws,zone:t.part?.zone,features:t.part&&!t.part.stored?
      at(t.part.ws,t.part.zone).slice(1,5):t.part?.features,service:t.service?.id})
}
function accept(d){
  assert.ok(!seen.has(d.token)&&!Array.from(tasks.values()).some(t=>
    t.d.lot===d.lot||t.d.machine===d.machine),'Duplicate dispatch')
  assert.equal(d.qty,1)
  const task=taskFor(d)
  const p=parts.get(d.lot)
  if(task==='feed'){
    assert.ok(!p&&d.piece==='-')
  }else{
    assert.ok(p&&!p.stored&&p.job===d.job&&p.program===d.program&&p.piece===d.piece&&p.location===d.from)
    assert.deepEqual(checkPart(p),p.features)
  }
  const t={d,task,program:drawing(d.program)}
  seen.add(d.token)
  tasks.set(d.token,t)
  record(t,'queued','Waiting','环线已接收')
}
function begin(t){
  assert.ok(!t.enabled)
  t.enabled=true
  if(t.task!=='feed'){
    t.part=parts.get(t.d.lot)
    t.start=rtu.now
    record(t,'start','Executing','取件核实')
  }
}
function deliver(t,value){
  const p=t.part
  p.location=t.d.to
  record(t,'complete','Idle',t.d.metric+' '+value+' '+t.d.unit,value)
  tasks.delete(t.d.token)
}
function lock(t,...resources){
  if(resources.some(x=>locks.has(x)))return false
  t.locks=resources
  for(const id of resources)locks.add(id)
  return true
}
function release(t){
  for(const id of t.locks)assert.ok(locks.delete(id))
  t.locks=[]
}
function feed(t){
  if(present(7,3)||!sim.BufferPallets.numAvailablePallets||!lock(t,'R7','7.3'))return
  const s=rtu.call(t.d.token,{WS:'7',Process:'LoadPallet'})
  assert.ok(s.finished)
  const pallet=has(s,'PalletLoaded').PalletID
  assert.ok(!Array.from(parts.values()).some(p=>!p.stored&&p.pallet===pallet))
  const p={job:t.d.job,lot:t.d.lot,piece:'FT-'+String(++created).padStart(4,'0'),
    program:t.d.program,pallet,ws:7,zone:3,features:[0,0,0,0]}
  assert.deepEqual(checkPart(p),p.features)
  parts.set(p.lot,p)
  t.part=p
  t.start=rtu.now
  t.service=s
  record(t,'start','Executing','原生托盘已出库')
  release(t)
  t.service=null
}
// Z5 is a shared sensor: it is the next station's Z1. Keep source and
// destination reserved through the delayed StopTransferring callback.
function move(t,to){
  const p=t.part,{ws,zone}=p
  const target=to===5?[ws%12+1,1]:[ws,to]
  const dst=key(...target)
  if(present(...target)){
    const owner=at(...target)[5]
    assert.notEqual(owner,p.pallet)
    if(!t.wait){
      t.wait={since:rtu.now,at:dst,owner}
      record(t,'sample','Blocked','目标 '+dst+' 被托盘 '+owner+' 占用')
    }
    return
  }
  if(!lock(t,'C'+ws,key(ws,zone),dst))return
  assert.equal(sim.WS_State[ws-1][0],0)
  if(t.wait){
    if(rtu.now>t.wait.since)record(t,'sample','Moving','解除阻塞 '+(rtu.now-t.wait.since)+' ms')
    t.wait=null
  }
  t.target=target
  t.service=rtu.call(t.d.token,{WS:String(ws),Process:'TransZone',FromZone:String(zone),ToZone:String(to)})
  assert.equal(has(t.service,'ConveyorStartTransferring').PalletID,p.pallet)
}
function robot(t,process,feature){
  const p=t.part,{ws}=p
  assert.equal(p.zone,3)
  if(!lock(t,'R'+ws,key(ws,3),...(process==='UnloadPaper'?['1.4']:[])))return
  const args={WS:String(ws),PalletID:p.pallet,Process:process}
  if(process==='LoadPaper')assert.deepEqual(p.features,[0,0,0,0])
  if(process==='UnloadPaper'){
    assert.deepEqual(p.features,[1,...t.program.map(op=>op.Color)])
    t.measured=p.features.slice(1).filter(Boolean).length
  }
  if(process==='UnloadPallet')assert.deepEqual(p.features,[0,0,0,0])
  if(process==='Draw'){
    assert.ok(p.features[0]===1&&!p.features[feature])
    const {ink,...params}=t.program[feature-1]
    Object.assign(args,params)
    if(sim.PenColor[ws-1]!==ink){
      const pen=rtu.call(t.d.token,{WS:args.WS,Process:'ChangePen'+ink,Color:ink})
      assert.ok(pen.finished&&has(pen,'PenChanged').Color===ink)
    }
    // Exercise the original Simulator.js maintenance branch once. Do not
    // manufacture an alarm, write a feature or synthesize a completion.
    if(drill&&!tripped&&t.task==='screen'){
      tripped=true
      rtu.element('WS'+ws+'_'+inks[params.Color]+'Ink').setAttribute('height',0)
    }
  }
  t.service=rtu.call(t.d.token,args)
  if(process==='Draw'){
    assert.equal(has(t.service,'RobotStartDrawing').PalletID,p.pallet)
    record(t,'sample','Executing','绘制 '+args.Recipe+' · '+sim.PenColor[ws-1])
  }
}
function schedule(t){
  if(!t.enabled||t.service)return
  if(!t.part)feed(t)
  if(!t.part)return
  const p=t.part,{ws,zone}=p
  assert.deepEqual(checkPart(p),p.features)
  const dest={feed:1,load:1,cover:2,screen:3,keys:4,loop:1,unload:1,output:7}[t.task]
  if(zone===1)return move(t,ws===dest?2:4)
  if(zone===4)return move(t,5)
  if(zone===2)return move(t,3)
  if(ws!==dest)return move(t,5)
  if(t.task==='load')return robot(t,'LoadPaper')
  if(t.task==='unload')return robot(t,'UnloadPaper')
  if(t.task==='output')return robot(t,'UnloadPallet')
  return robot(t,'Draw',ws-1)
}
function alarm(t,alert){
  const p=t.part,s=t.service,{WS,Color}=s.args
  assert.equal(alert.Color,sim.PenColor[p.ws-1])
  const id='WS'+WS+'_'+inks[Color]+'Ink'
  assert.equal(+rtu.element(id).getAttribute('height'),0)
  // The upstream script marks the feature before reporting empty ink.
  // Retain that item and the outstanding native stop timer until verified.
  t.resume=rtu.suspend(s)
  const held=checkPart(p)
  assert.equal(held[s.args.OP],Color)
  record(t,'fault','Stopped','原生缺墨报警 · '+alert.Color)
  rtu.later(18000,()=>{
    assert.equal(t.service,s)
    assert.deepEqual(checkPart(p),held)
    assert.equal(sim.WS_State[p.ws-1][1],1)
    sim.Refill(id)
    const height=+rtu.element(id).getAttribute('height')
    assert.equal(height,44)
    assert.equal(rtu.element('WS'+WS+'_RedAlarm').getAttribute('visibility'),'hidden')
    t.ready=true
    record(t,'ready','Executing','原位补墨 · 墨位 '+height+' · 等待复核')
  })
}
function settled(t){
  const s=t.service
  if(!s)return
  if(!s.finished){
    const alert=has(s,'OutOfInk')
    if(alert&&!t.resume&&!t.repaired)alarm(t,alert)
    return
  }
  const p=t.part
  const op=s.args.Process
  const witness={TransZone:'ConveyorStopTransferring',LoadPaper:'PaperLoaded',
    UnloadPaper:'PaperUnloaded',UnloadPallet:'PalletUnloaded',Draw:'RobotStopDrawing'}[op]
  const end=has(s,witness)
  assert.equal(end?.PalletID,p.pallet)
  assert.equal(end.ServiceID,s.id)
  release(t)
  if(op==='TransZone'){
    assert.ok(!present(p.ws,p.zone))
    p.ws=t.target[0]
    p.zone=t.target[1]
    assert.deepEqual(checkPart(p),p.features)
    if(p.zone===1)assert.ok(present((p.ws+10)%12+1,5))
    if(p.zone===2&&p.ws===1&&['feed','loop'].includes(t.task))deliver(t,1)
  }else if(op==='UnloadPallet'){
    // Native FASTory emits PalletUnloaded twice. One physical return
    // is committed only after the matching service completion.
    assert.ok(!present(7,3)&&sim.BufferPallets.availablePallets[sim.BufferPallets.palletsIDs.indexOf(p.pallet)]===1)
    p.stored=true
    stored++
    deliver(t,1)
  }else{
    const expected=p.features.slice()
    let value
    if(op==='Draw'){
      assert.equal(end.Recipe,s.args.Recipe)
      value=expected[s.args.OP]=s.args.Color
    }else if(op==='LoadPaper')value=expected[0]=1
    else {expected.fill(0);value=t.measured}
    p.features=checkPart(p)
    assert.deepEqual(p.features,expected)
    deliver(t,value)
  }
  t.service=null
}
function capture(){
  const positions=[]
  for(const p of parts.values()){
    if(p.stored)continue
    const t=Array.from(tasks.values()).find(x=>x.part===p)
    const s=t?.service
    const moved=s?.args.Process==='TransZone'&&present(...t.target)
    const [ws,z]=moved?t.target:[p.ws,p.zone]
    const a=at(ws,z)
    assert.equal(a[5],p.pallet)
    const phase=t?.ready?'ready':t?.resume?'fault':t?.wait?'blocked':s?.args.Process||'hold'
    positions.push({piece:p.piece,pallet:p.pallet,ws,z,phase,features:a.slice(1,5),
      token:t?.d.token,service:s?.id,to:s?.args.Process==='TransZone'?t.target:undefined,wait:t?.wait||undefined})
  }
  assert.equal(new Set(positions.map(p=>key(p.ws,p.z))).size,positions.length)
  assert.equal(positions.length+sim.BufferPallets.numAvailablePallets,18)
  const busy=sim.WS_State.flatMap(([belt,robot],i)=>[...(belt?['C'+(i+1)]:[]),...(robot?['R'+(i+1)]:[])])
  ticks.push({time:rtu.now,positions,busy,stored,free:sim.BufferPallets.numAvailablePallets,
    loading:!!sim.WS_State[0][2],unloading:!!sim.WS_State[0][3]})
}
function scan(request){
  assert.equal(request.seq,++sequence)
  if(sequence===1){
    session=request.session
    assert.ok(session?.digest&&session.revision&&session.id)
    drill=!!request.drill
  }
  assert.deepEqual(request.session,session)
  if(request.inspect){
    assert.ok(offline&&ticks.length&&!request.dispatch.length&&!request.start.length&&!request.resume.length)
    offline=false
    return drain()
  }
  assert.ok(!offline,'Read outstanding evidence before issuing more work')
  for(const d of request.dispatch)accept(d)
  for(const token of request.start)begin(tasks.get(token))
  for(const token of request.resume){
    const t=tasks.get(token)
    assert.ok(t.ready&&t.resume)
    t.resume()
    t.repaired=true
    t.ready=false
    t.resume=null
  }
  advance()
  return drain()
}
function advance(){
  for(let step=0;step<2000;step++){
    for(const t of tasks.values())settled(t)
    for(const t of tasks.values())schedule(t)
    for(const t of tasks.values())if(t.service?.finished)settled(t)
    capture()
    if(frames.length||!tasks.size)break
    // With manual approvals all remaining work may be waiting for the
    // operator to release a station. Poll again without advancing time.
    if(!rtu.pending)break
    rtu.advance()
  }
}
function drain(){
  return {session,seq:sequence,time:rtu.now,frames:frames.splice(0),raw:raw.splice(0),ticks:ticks.splice(0)}
}
// Map the native controller's actual busy bits and pallet slots to holding
// registers. Z5 aliases the next station's Z1. In transit, the slot follows
// PalletState until the original timer changes the destination ownership.
const stamp=randomInt(1,65536)
function registers(){
  const busy=i=>sim.WS_State.reduce((mask,row,k)=>mask|(row[i]?1<<k:0),0)
  const slots=[0,0,0]
  for(const [i,row] of sim.PalletState.entries()){
    for(let z=0;z<4;z++)if(row[z][0])slots[i>>2]|=1<<((i%4)*4+z)
  }
  return [sequence,stamp,rtu.now&65535,rtu.now>>>16,stored,sim.BufferPallets.numAvailablePallets,
    busy(0),busy(1)|(sim.WS_State[0][2]<<12)|(sim.WS_State[0][3]<<13),...slots,
    created-stored,Array.from(tasks.values()).filter(t=>t.wait).length,
    moves,handoffs,draws]
}
function holders(snapshot){
  return snapshot.positions.filter(p=>p.token).map(p=>{
    const t=tasks.get(p.token)
    const {job,lot,machine,from,to}=t.d
    const a=at(p.ws,p.z)
    assert.ok(t.enabled&&a[0]===1&&a[5]===t.part.pallet)
    return {job,lot,machine,from,to,token:p.token,piece:t.part.piece,pallet:a[5],station:p.ws,zone:p.z,
      elapsed:Math.max(1,rtu.now-t.start),phase:p.phase,service:p.service,features:a.slice(1,5)}
  })
}
let offline=false,attached=false
const run=process.env.LINE_SESSION
assert.ok(run)
createServer(socket=>{
  if(attached)return socket.destroy()
  attached=true
  const write=o=>socket.write(JSON.stringify(o)+'\n')
  write({...hello,run,stamp,seq:sequence,offline,time:rtu.now})
  const input=createInterface({input:socket})
  const disconnect=e=>{if(e.code!=='ECONNRESET')throw e}
  input.on('error',disconnect)
  socket.on('error',disconnect)
  input.on('line',line=>{
    const request=JSON.parse(line)
    assert.equal(request.session.run,run)
    const packet=scan(request)
    const retained=holders(packet.ticks.at(-1))
    write({...packet,retained,registers:registers()})
    send({seq:sequence,time:rtu.now,start:request.start,inspect:!!request.inspect})
  })
  socket.on('close',()=>{
    attached=false
    if(offline||!session)return
    // Stay powered when the gateway disappears. Run already authorized
    // operations to the next feedback boundary, then latch the evidence.
    const from=rtu.now
    offline=true
    advance()
    send({offline:true,seq:sequence,from,time:rtu.now,frames,registers:registers()})
  })
}).listen(6300,'0.0.0.0')
