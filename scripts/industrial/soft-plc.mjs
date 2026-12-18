// The PLC has a separate private volume and key. It cannot read the plant
// checkpoint, the MES journal or the host-side authorization decisions.
import {createHmac,createHash,randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync,realpathSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

const sha=x=>createHash('sha256').update(x).digest('hex')
const program=()=>sha(readFileSync('scripts/industrial/permit.awl'))
const logLines=x=>x.trim().split('\n').filter(Boolean).map(JSON.parse)

export function softPlc({env,file,keyPath,previous,info,compose,docker,writeInfo}){
  const path=file('plc-state'),state=join(path,'retain.json')
  const session=info.session
  keyPath+='.plc'
  if(!previous){
    mkdirSync(path,{mode:0o700})
    writeFileSync(keyPath,randomBytes(32).toString('hex'),{flag:'wx',flush:true,mode:0o600})
    info.plc={boots:[],program:program()}
  }
  const key=readFileSync(keyPath,'utf8')
  env.PLC_KEY=key
  env.PLC_STATE_DIR=realpathSync(path)
  const sign=text=>createHmac('sha256',Buffer.from(key,'hex')).update(session+'/'+text).digest('hex')
  const meta=info.plc
  assert.equal(meta.program,program())
  if(!previous){
    // Only the brand new project is allowed to provision an empty image.
    const body=JSON.stringify({seq:0,starts:0,pending:false,digest:'',program:meta.program})
    writeFileSync(state,sign('retain/'+Buffer.from(body).toString('hex'))+'\n'+body,{flag:'wx',flush:true,mode:0o600})
  }
  const inspect=id=>JSON.parse(docker('inspect',id))[0]
  let fault
  async function start(){
    let id=compose('ps','-a','-q','plc')
    if(!id){
      compose('up','-d','--no-build','--pull','never','plc')
      id=compose('ps','-a','-q','plc')
    }
    let c=inspect(id),exitCode
    assert.equal(c.Config.Labels['com.docker.compose.project'],session)
    assert.equal(c.Config.Labels['com.docker.compose.service'],'plc')
    assert.ok(c.HostConfig.ReadonlyRootfs&&c.Mounts.every(m=>!m.RW||m.Type==='tmpfs'||
      (m.Destination==='/retain'&&m.Type==='bind'&&m.Source.endsWith('/'+realpathSync(path).split('/').slice(-2).join('/')))))
    if(!c.State.Running){
      exitCode=c.State.ExitCode
      docker('start',id)
      c=inspect(id)
    }
    if(meta.image)assert.equal(c.Image,meta.image)
    const started=c.State.StartedAt
    if(meta.boots.at(-1)?.started===started)return
    for(let n=0;n<60;n++){
      const ready=logLines(docker('logs','--since',started,id)).find(x=>x.ready===session)
      if(ready){
        assert.equal(ready.program,meta.program)
        meta.container=id
        meta.image=c.Image
        meta.boots.push({...ready,started,exitCode})
        fault=ready.health==='ok'?null:ready
        writeInfo()
        return
      }
      if(!inspect(id).State.Running)break
      await delay(180)
    }
    throw Error('PLC not ready')
  }
  async function damage(kind){
    assert.ok(info.drill&&!fault&&['corrupt','missing'].includes(kind))
    const id=meta.container
    const c=inspect(id)
    assert.ok(c.State.Running&&c.Config.Labels['com.docker.compose.project']===session&&
      c.Config.Labels['com.docker.compose.service']==='plc')
    const before=readFileSync(state),backup=file('pre-'+kind+'.retain')
    assert.ok(!existsSync(backup))
    docker('kill','--signal=KILL',id)
    assert.ok(!inspect(id).State.Running)
    assert.deepEqual(readFileSync(state),before)
    // Preserve the original for forensics, outside the container mount.
    renameSync(state,backup)
    if(kind==='corrupt'){
      const broken=Buffer.from(before)
      broken[broken.length-2]^=1
      writeFileSync(state,broken,{flag:'wx',mode:0o600,flush:true})
    }
    const proof={kind,before:sha(before),after:existsSync(state)?sha(readFileSync(state)):null}
    await start()
    assert.equal(fault.health,kind)
    console.log('PLC retain',kind,'fenced',fault.boot)
    return {...proof,boot:fault.boot}
  }
  function approve(packet,verified){
    const {opcua:u,mqtt}=packet
    assert.ok(fault&&u.plc.boot===fault.boot&&u.plc.action==='inspect'&&u.holder_digest)
    const hash=sha(JSON.stringify(verified.map(x=>Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:1))))
      .replace(/[\u0080-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')))
    assert.equal(hash,u.holder_digest)
    return sign('reset/'+fault.boot+'/'+(mqtt.seq+1)+'/'+mqtt.starts+'/'+hash)
  }
  function observe(row){
    const receipt=row.opcua.plc
    assert.equal(receipt.boot,meta.boots.at(-1).boot)
    assert.equal(receipt.seq,row.request.seq)
    if(receipt.action==='reset'){
      assert.ok(fault&&row.request.approval)
      fault=null
    }
    if(fault)assert.equal(receipt.action,'inspect')
    else assert.equal(receipt.starts,row.mqtt.starts)
  }
  function audit(){
    const logs=docker('logs',meta.container)
    writeFileSync(file('plc.jsonl'),logs+'\n')
    return logLines(logs)
  }
  return {start,observe,audit,damage,approve,get fault(){return fault}}
}
