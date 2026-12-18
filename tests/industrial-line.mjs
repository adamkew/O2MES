// Three open browser tabs, one local project, one real SQLite event stream.
// The test never accepts an existing site URL. --keep retains the isolated
// Studio directory, screenshots and audit data for an interactive walkthrough.
import {randomBytes,randomUUID} from 'node:crypto'
import {connectLine} from '../scripts/industrial/controller.mjs'
import {verifyLine} from './industrial-proof.mjs'
import {renderReport,serveReport} from '../scripts/industrial/report.mjs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'

const key=randomBytes(32).toString('hex')
const drawing='SGH-450-D'
const plc=process.argv.includes('--plc')
const serve=process.argv.includes('--serve')
const keep=process.argv.includes('--keep')||serve
const port=serve?Number(process.env.O2MES_DEMO_PORT||(plc?7387:7384)):0
assert.notEqual(process.env.O2MES_PRODUCTION,'1','Local rehearsals only')
assert.ok(!serve||Number.isInteger(port)&&port>1024&&port<65534)
await mkdir('test-results',{recursive:true})
const out=await mkdtemp(join(keep?resolve('test-results'):tmpdir(),'industrial-'))
console.log(out)
const db=join(out,'studio')
const quantities=[5,4,3]
const jobs=quantities.map((_,i)=>'WO-FLEX-00'+(i+1))
const total=quantities.reduce((n,x)=>n+x,0)
const job=jobs[0]
let line,playback
const errors=[],shots=[]
let studio,lines,origin,browser,page,id
async function boot(){
  studio=spawn('./bin/studio',[String(port),String(port?port+1:0),db],{stdio:['ignore','pipe','inherit'],env:{...process.env,O2MES_DEVICE_KEY:key}})
  lines=createInterface({input:studio.stdout})
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  origin='http://127.0.0.1:'+JSON.parse(line).port
}
async function stop(){
  lines?.close()
  if(studio?.exitCode===null&&!studio.signalCode){
    const exit=once(studio,'exit',{signal:AbortSignal.timeout(6000)})
    studio.kill()
    await exit
  }
}
const url=product=>origin+'/?project='+id+'&product='+product
const query=async(path,body,ok=true)=>{
  const r=await fetch(origin+'/api/projects/'+id+'/'+path,body?{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  const data=await r.json()
  assert.equal(r.ok&&data.ok,ok,data.error||path)
  return data
}
const live=()=>query('live',{query:'result'})
const act=k=>'[data-act="'+k+'"]'
const task=k=>'#desk-view [data-task="'+k+'"]'
const edit=k=>'dialog [data-edit="'+k+'"]'
const field=k=>'#modal-form [name="'+k+'"]'
const submitKey='#modal-form button[type=submit]'
const click=s=>page.locator(s).click()
const fill=(key,value)=>page.locator(field(key)).fill(String(value))
const select=(key,value)=>page.locator(field(key)).selectOption(value)
const wait=s=>page.locator(s).first().waitFor()
const submit=async()=>{
  await click(submitKey)
  await page.locator('dialog[open]').waitFor({state:'hidden'})
}
const identity=async(p,revision,digest,seq)=>{
  const line=p.locator('.desk-root[data-mode=live][data-revision="'+revision+'"][data-seq="'+seq+'"]')
  await line.waitFor()
  assert.equal(await line.getAttribute('data-digest'),digest)
}
async function shot(title,detail,p=page){
  const root=p.locator('.desk-root')
  const product=await root.getAttribute('data-product')
  console.log(product,title)
  if(!keep)return
  const image=String(shots.length+1).padStart(2,'0')+'.png'
  await p.screenshot({path:join(out,image),animations:'disabled'})
  shots.push({product,title,detail,image})
}
try{
  await boot()
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  const tab=async()=>{
    const p=await browser.newPage({viewport:{width:1440,height:980}})
    p.setDefaultTimeout(13000)
    p.on('pageerror',e=>errors.push(e.stack))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    return p
  }
  page=await tab()
  await page.goto(origin+'/?project=default&product=studio')
  await wait(task('schema'))
  await click(act('project'))
  await click('[data-project=import]')
  await fill('projectName','壳体柔性线 · 工厂联动')
  await page.locator(field('file')).setInputFiles('examples/factory/industrial-line.scm')
  await page.locator(field('script')).setInputFiles('examples/factory/industrial-trial.scm')
  await click(submitKey)
  await page.waitForURL(u=>u.searchParams.get('project')!=='default')
  id=new URL(page.url()).searchParams.get('project')
  assert.ok(id)
  await wait(task('schema'))
  const studioTab=page
  const baseline=await query('workspace')
  const prior=await query('active')
  assert.equal(baseline.status.serial,total)
  assert.equal(prior.revision,1)
  let runtime=await tab(),site=await tab()
  await runtime.goto(url('runtime'))
  await site.goto(url('operations'))
  await identity(runtime,1,prior.manifest.digest,0)
  await identity(site,1,prior.manifest.digest,0)
  await shot('导入柔性线','各投 5、4、3 件，共 12 件按单件拆批。')
  await click(task('schema'))
  await click(edit('add'))
  await fill('fieldLabel','图纸号')
  await fill('fieldKey','drawing')
  await fill('value1',drawing)
  await shot('添加图纸号','图纸 '+drawing+' 随物料和工艺一起编译、发布。')
  await submit()
  await click(task('behavior'))
  await page.locator('.eng-rules summary').first().click()
  assert.equal(await page.locator(field('origin0')).inputValue(),'raw')
  assert.equal(await page.locator(field('destination0')).inputValue(),'cnc_in')
  assert.equal(await page.locator(field('discrepancy0')).inputValue(),'onsite')
  await fill('cycle0',108)
  await shot('核对设备作业','确认取料和交付位置，将首段搬运的计划节拍调整为 108 秒。')
  await submit()
  await click(task('releases'))
  await click(act('bump'))
  await page.locator('dialog[open]').waitFor({state:'hidden'})
  const draft=await query('workspace')
  assert.equal(draft.status.serial,total)
  assert.equal(draft.model.version,2)
  assert.equal(draft.status.activity.deliveries,total*2)
  assert.equal((await live()).seq,0)
  await click(task('releases'))
  await click(act('confirm-publish'))
  await fill('author','工艺工程师（演练）')
  await fill('note','图纸 SGH-450-D，单件加工、搬运到站与库位确认')
  await click(submitKey)
  await wait('.gate-cases tr[data-pass=true]')
  await fill('reviewer','工艺复核员（演练）')
  await shot('发布前回归与复核','用同一套场景重新验收。申请和复核使用两个演练身份，当前线上仍为 R1。')
  await click(submitKey)
  await wait('.release-row:has-text("R2")')
  const active=await query('active')
  const catalog=await query('releases')
  const gate=catalog.releases[0].evidence.qualification
  assert.ok(gate.pass&&gate.results.length===1&&gate.author!==gate.reviewer)
  const digest=active.manifest.digest
  assert.equal(active.revision,2)
  assert.notEqual(digest,prior.manifest.digest)
  assert.equal(digest,draft.status.manifest.digest)
  assert.equal(digest,gate.manifest.digest)
  assert.equal(active.model.attributes[0].entries[0].value,drawing)
  assert.equal(active.ir[0].cycle,108000)
  assert.ok(active.ir.filter(o=>o.device).every(o=>o.device.reconnect==='verified'))
  assert.equal(active.manifest.metamodel,21)
  const snapshot=await live()
  assert.equal(snapshot.operations.jobs.length,0)
  await identity(runtime,2,digest,snapshot.seq)
  await identity(site,2,digest,snapshot.seq)
  await shot('发布 R2','后台一直打开的 Runtime 和 Operations 自动读取新版本，两处清单摘要与验收模型一致。')
  await click('dialog [data-act=desk][data-arg=runtime]')
  await identity(studioTab,2,digest,snapshot.seq)
  await shot('确认引擎加载新工艺','生产 R2 已生效。此时没有现场工单，仿真记录没有进入现场日志。')
  line=await connectLine({origin,id,key,out,plc,drill:true})
  await identity(runtime,2,digest,(await live()).seq)
  console.log('Connected',line.wire.info.session)
  await click(task('desk')+'[data-arg=floor]')
  await wait('#ops-role')
  await click('[data-ops-role=planner]')
  const ops=k=>task('ops-task')+'[data-arg="'+k+'"]'
  await click(ops('schedule-job'))
  await fill('job',job)
  await fill('qty',quantities[0])
  await shot('新建第一张工单',job+' · SGH-450 × 5 件')
  await submit()
  await click('[data-ops-role=leader]')
  await click(ops('release-job'))
  await select('job',job)
  await shot('班组长投放工单','投放触发工艺绑定、物料齐套检查、人员资质检查和第一次派工。')
  await submit()
  await click('[data-ops-role=operator]')
  const first=await live()
  assert.equal(first.operations.jobs.length,1)
  assert.equal(first.operations.jobs[0].id,job)
  assert.equal(first.runs[0].state,'dispatched')
  const taskButton=label=>page.locator(task('dispatch-info')).filter({hasText:label})
  const send=async (label,t)=>{
    const button=t?page.locator(task('dispatch-info')+'[data-arg="'+t+'"]'):taskButton(label)
    assert.ok((await button.innerText()).includes(label))
    await button.click()
    await submit()
  }
  const denied=[]
  const reject=async(command,reason,deviceKey)=>{
    const id=randomUUID()
    const {error}=await query('live',{revision:2,id,command,deviceKey},false)
    assert.match(error,reason)
    denied.push({command:command[0],error,id})
  }
  const action=command=>query('live',{revision:2,id:randomUUID(),command})
  assert.equal(first.wip.length,quantities[0])
  assert.equal(first.runs.length,3)
  assert.equal(first.events.filter(x=>x.event[0]==='split').length,quantities[0])
  const initial=await line.pump()
  const {token,machine,members}=initial.runs[0]
  assert.equal(initial.device_cycles[0].phase,'queued')
  await identity(page,2,digest,initial.seq)
  await reject(['resize-job',job,quantities[0]+1,'加量'],/已认领/)
  await send('接单',token)
  const forged=['device-frame-v2',token,machine,job,members[0],'start','FAKE',1,'Executing','测试','-',0,'-','FAKE','raw','cnc_in']
  await reject(forged,/适配器/,'unknown')
  await reject(forged,/开工/,key)
  await reject([...forged.slice(0,-1),'stock'],/位置/,key)
  await send('确认开工',token)
  await reject(['finish-work',token],/完工/)
  await reject(['release-resource',token,machine,'M-2'],/适配器/)
  for(const j of jobs.slice(1)){
    await action(['schedule-job','O2MES',j,'SGH-450','件',quantities[jobs.indexOf(j)],10,0,Date.now()+3600000,'壳体柔性线'])
    await action(['release-job',j])
  }
  let {wire}=line
  let peak=false,qc=false,priorSerial=0,recovery,moving,defect
  const faults=[],reviews=[]
  const marks=[{seq:1,mes:initial.seq,serial:0}]
  for(let n=0;n<520;n++){
    const s=await line.pump()
    const last=wire.records.at(-1)
    marks.push({seq:last.mqtt.seq,mes:s.seq,serial:s.serial})
    if(!peak&&last.opcua.spindles.filter(x=>x.state==='Executing'&&x.rpm>0&&x.load>0).length===6){
      peak=true
      await identity(runtime,2,digest,s.seq)
      await runtime.locator('.device-board').waitFor()
      assert.ok(await runtime.locator('.device-board [data-busy=true]').count()>=6)
      await shot('六台设备同时加工','来自同一仿真时刻的六张不同派工。',runtime)
    }
    if(n%25===0||priorSerial!==s.serial)console.log(n,last.mqtt.sim,s.seq,s.serial,s.runs.map(r=>r.machine).join(' '))
    priorSerial=s.serial
    if(s.serial===total)break
    // Interrupt a live transfer with completed stock AND upstream WIP.
    // Only use a scan boundary with physical receipt for every open token.
    if(!recovery&&s.serial>0&&s.activity.in_transit>0&&s.runs.length>=2&&
       s.runs.every(r=>r.state==='running'&&r.awaiting_release&&
         s.device_cycles.some(x=>x.token===r.token&&['sample','start'].includes(x.phase)))){
      console.log('Disconnect at',last.mqtt.sim,'s with',s.runs.length,'active, stored',s.serial)
      const proof=await wire.interrupt('destroy')
      const {retained}=proof
      {
        assert.equal(retained.length,s.runs.length)
        await line.markLost()
        const held=await live()
        assert.ok(held.runs.every(r=>r.state==='unknown'))
        assert.equal(held.activity.in_transit,s.activity.in_transit)
        assert.equal(held.activity.occupied,s.activity.occupied)
        for(const f of retained){
          const w=held.wip.find(x=>x.id===f.lot)
          assert.equal(w.device_piece,f.piece)
          assert.ok(w.device_tokens.includes(f.token))
          assert.equal(w.parent_lots.length,1)
        }
        await reject(['verify',s.runs[0].token,'running','PLAN-01','NO-PROOF'],/回执/)
        await reject(['finish-work',s.runs[0].token],/./)
        await identity(runtime,2,digest,held.seq)
        await shot('容器已销毁 · 保留在制','旧容器已移除，冻结未决任务。已完工 '+s.serial+' 件，在制 '+s.wip.length+' 件。',runtime)
        marks.push({seq:proof.seq,mes:held.seq,serial:s.serial})
        await Promise.all([page.close(),site.close(),runtime.close()])
        const oldPid=studio.pid
        await stop()
        await boot()
        const fresh=await live()
        assert.notEqual(oldPid,studio.pid)
        for(const k of ['events','runs','wip','stock','activity','device_cycles','serial'])
          assert.deepEqual(fresh[k],held[k],k)
        recovery={...proof,oldPid,newPid:studio.pid,seqBefore:held.seq,seqAfter:fresh.seq,retained,
          stored:s.serial,inTransit:s.activity.in_transit,wip:s.wip.length,occupied:s.activity.occupied}
        await writeFile(join(out,'interrupted.json'),JSON.stringify({recovery,events:held.events,runs:held.runs}))
      }
      // New adapters receive only the database, cold files and container identity.
      line=await connectLine({origin,id,key,out,plc,drill:true,rejoin:true})
      wire=line.wire
      runtime=await tab()
      page=await tab()
      site=await tab()
      await runtime.goto(url('runtime'))
      await page.goto(url('operations'))
      await site.goto(url('studio'))
      const witnessed=await line.status()
      await identity(runtime,2,digest,witnessed.seq)
      assert.notEqual(wire.info.container,proof.container)
      assert.notEqual(wire.pid,proof.pid)
      assert.ok(witnessed.runs.every(r=>r.state==='running'))
      assert.deepEqual(witnessed.runs.map(r=>r.token),s.runs.map(r=>r.token))
      recovery.resumeSeq=witnessed.seq
      recovery.newContainer=wire.info.container
      recovery.newClient=wire.pid
      marks.push({seq:wire.records.length,mes:witnessed.seq,serial:s.serial})
      await shot('新容器 · 自动接管','重新载入原设备状态，自动核实工件和访问记录。',runtime)
      console.log('Rebuilt',recovery.newContainer,witnessed.seq)
      // Drop the replacement client during the SAME visits. Device time
      // and completed receipts now diverge from the last MES checkpoint.
      moving=await wire.interrupt('moving')
      // The ordinary supervisor detects the loss, holds WIP and reconnects.
      // The test does not issue a lost, verify or start command here.
      const resumed=await line.pump()
      const lost=line.lastInterruption
      assert.ok(lost.runs.every(r=>r.state==='unknown'))
      marks.push({seq:moving.seq,mes:lost.seq,serial:s.serial})
      wire=line.wire
      const online=wire.records.at(-1)
      moving.newClient=wire.pid
      moving.until=online.mqtt.sim
      moving.completed=online.opcua.frames
      moving.active=online.opcua.retained
      moving.resumeSeq=resumed.seq
      moving.lostSeq=lost.seq
      assert.equal(wire.info.container,moving.container)
      assert.notEqual(moving.pid,wire.pid)
      assert.ok(moving.completed.length>0&&moving.active.length>0)
      assert.ok(resumed.runs.every(r=>r.state==='running'))
      assert.deepEqual(resumed.runs.map(r=>r.token),s.runs.map(r=>r.token))
      for(const r of resumed.runs){
        const done=moving.completed.some(x=>x.token===r.token)
        assert.equal(r.awaiting_release,!done)
        const c=resumed.device_cycles.find(x=>x.token===r.token)
        assert.equal(c.phase,done?'complete':'ready')
        if(done){
          const old=lost.runs.find(x=>x.token===r.token)
          const replay=['device-takeover',old.epoch,r.token,c.machine,c.job,c.lot,'complete',
            c.piece,c.elapsed_ms,'Idle',c.detail,c.metric,c.value,c.unit,'DUPLICATE-'+c.token,c.origin,c.destination]
          await reject(replay,/适配器/,'invalid')
          await reject(replay,/./,key)
        }
      }
      marks.push({seq:online.mqtt.seq,mes:resumed.seq,serial:s.serial})
      await identity(runtime,2,digest,resumed.seq)
      await shot('设备持续运行 · 补收完工','失联期间推进 '+(moving.until-moving.sim)+' 个仿真秒，补收 '+moving.completed.length+' 张完工回执，继续 '+moving.active.length+' 项。',runtime)
      console.log('Reconnected',moving.sim,moving.until,moving.completed.map(x=>x.machine),moving.active.length)
      if(plc){
        // The fault fixture cannot release the PLC. A human-facing task,
        // current sensor evidence and the original physical IDs are required.
        await page.locator('#ops-role').selectOption('planner')
        await page.locator('.ops-workspace[data-role=planner]').waitFor()
        for(const kind of ['corrupt','missing']){
          const prior=wire.records.at(-1)
          const damage=await wire.control.damage(kind)
          const held=await line.pump()
          const bad=wire.records.at(-1)
          const disputed=held.device_cycles.filter(c=>c.review)
          assert.equal(disputed.length,1)
          const c=disputed[0],t=c.token,why=kind==='corrupt'?'missing':'conflict'
          assert.equal(c.review,why)
          const run=held.runs.find(r=>r.token===t)
          assert.equal(run.state,'unknown')
          const serial=held.device_bindings.find(x=>x.machine===c.machine).serial
          const physical=prior.opcua.retained.find(x=>x.token===t)
          const ref='FIELD-'+kind+'-'+t
          const cmd=(actor,sn,piece,basis,epoch=run.epoch)=>['confirm-wip',t,epoch,actor,sn,piece,basis,ref]
          await reject(cmd('PLAN-01',serial,physical.piece,'NONE'),/独立设备实证/)
          await reject(['finish-work',t],/./)
          await reject(['verify',t,'running','PLAN-01','BYPASS-'+t],/回执/)
          await reject(['begin-work',t],/./)
          assert.equal((await live()).seq,held.seq)
          await identity(page,2,digest,held.seq)
          marks.push({seq:bad.mqtt.seq,mes:held.seq,serial:held.serial})
          await shot(kind==='corrupt'?'保持文件损坏 · 设备证据缺失':'保持文件丢失 · 工件号冲突',
            c.machine+' · '+c.piece+' · 联锁阻止开工与报工，等待独立复读。')
          const fresh=await line.pump()
          const reread=wire.records.at(-1)
          const field=wire.inventory()
          const scanned=field.slots.find(slot=>slot.machine===c.machine)
          assert.equal(scanned.piece,physical.piece)
          const witness=fresh.device_cycles.find(x=>x.token===t).survey_ref
          assert.ok(witness&&fresh.runs.some(r=>r.token===t&&r.state==='unknown'))
          assert.equal((await line.pump()).seq,fresh.seq)
          assert.equal(wire.records.at(-1),reread)
          await reject(cmd('OP',serial,c.piece,witness),/调度员/)
          await reject(cmd('PLAN-01','OTHER',c.piece,witness),/扫码/)
          await reject(cmd('PLAN-01',serial,'OTHER',witness),/扫码/)
          await reject(cmd('PLAN-01',serial,c.piece,witness,run.epoch-1),/独立设备实证/)
          assert.equal((await live()).seq,fresh.seq)
          marks.push({seq:reread.mqtt.seq,mes:fresh.seq,serial:fresh.serial})
          await identity(page,2,digest,fresh.seq)
          const button=page.locator(task('dispatch-info')+'[data-arg="'+t+'"]')
          await button.filter({hasText:'现场核实在制'}).click()
          await fill('serial',serial)
          await fill('piece',scanned.piece)
          await fill('ref',ref)
          await shot('计划员现场核实 · '+c.machine,'模拟扫码核实设备和工件，保留独立复读与签认记录。')
          await submit()
          await reject(cmd('PLAN-01',serial,c.piece,witness),/./)
          const accepted=await line.pump()
          const reset=wire.records.at(-1)
          assert.equal(wire.control.fault,null)
          assert.equal(reset.opcua.plc.action,'reset')
          assert.equal(accepted.activity.occupied,held.activity.occupied)
          assert.equal(accepted.serial,held.serial)
          assert.equal(accepted.runs.find(r=>r.token===t).state,'running')
          assert.deepEqual(reset.opcua.retained,prior.opcua.retained)
          marks.push({seq:reset.mqtt.seq,mes:accepted.seq,serial:accepted.serial})
          reviews.push({...damage,field,reason:why,token:t,serial,piece:physical.piece,job:c.job,lot:c.lot,
            machine:c.machine,epoch:run.epoch,observed:c.observed,ref,witness,alarm:c.review_ref,
            bad:bad.mqtt.seq,read:reread.mqtt.seq,reset:reset.mqtt.seq,starts:reset.mqtt.starts,
            held:held.seq,survey:fresh.seq,approved:accepted.seq})
          console.log('Field recovery',kind,t,c.machine,physical.piece,accepted.seq)
        }
        await page.locator('#ops-role').selectOption('operator')
      }
      continue
    }
    let progress=false
    for(const r of s.runs){
      const t=r.token,lot=r.members[0],c=s.device_cycles.find(x=>x.token===t)
      if(r.state==='unknown'&&c?.phase==='fault'){
        if(!faults.some(x=>x.token===t)){
          faults.push({token:t,machine:r.machine,piece:c.piece,lot,at:last.mqtt.sim,seq:last.mqtt.seq})
          if(c.action==='transfer')assert.ok(s.activity.in_transit>=1)
          await reject(['finish-work',t],/./)
          await reject(['restore',r.machine],/恢复凭据/)
          await reject(['verify',t,'running','PLAN-01','EARLY-'+t],/回执/)
          await identity(runtime,2,digest,(await line.status()).seq)
          await shot(r.machine+' 故障 · 工件保留',c.piece+' 仍由原设备持有，其他工单继续执行。',runtime)
          console.log('Fault',r.machine,lot,last.mqtt.sim)
        }
      }else if(r.state==='unknown'&&c?.phase==='ready'){
        const incident=faults.find(x=>x.token===t)
        assert.equal(incident.piece,c.piece)
        incident.until=last.mqtt.sim
        incident.readySeq=last.mqtt.seq
        await action(['restore',r.machine])
        await action(['verify',t,'running','PLAN-01','REPAIRED-'+t])
        progress=true
      }else if(r.state==='dispatched'&&c?.phase==='queued'){
        await action(['ack',t])
        await action(['begin-work',t])
        progress=true
      }else if(r.state==='running'&&c?.phase==='complete'){
        await action(['finish-work',t])
        progress=true
      }else if(r.machine==='QA-01'&&r.state==='dispatched'){
        const probe=s.device_cycles.findLast(x=>x.lot===lot&&x.metric==='缸孔直径')
        const spec=active.ir.find(x=>x.op===r.step).control.standard
        const failed=Number(probe.value<spec.lower||probe.value>spec.upper)
        const decision=failed?'rework':'accept'
        const reason=failed?'内控尺寸超差，原件回送复加工':'尺寸与内窥合格，准许转运'
        const ref='QC-'+probe.piece+'-'+t
        if(failed){
          assert.ok(!defect)
          defect={piece:probe.piece,job:probe.job,lot,token:t,value:probe.value,seq:last.mqtt.seq}
        }
        if(!qc||failed||defect?.piece===probe.piece){
          if(await page.locator('#ops-role').inputValue()!=='inspector')await page.locator('#ops-role').selectOption('inspector')
          await identity(page,2,digest,(await line.status()).seq)
          await send('接单')
          await send('确认开工')
          await send('报工')
          await reject(['reading',t,probe.metric,1,probe.value+1,'nm','QA-01','QC-01',0,'BAD','-'],/不一致/)
          await taskButton('实测与处置').click()
          const value=page.locator(field('value'))
          assert.equal(await value.inputValue(),(probe.value/1e6).toFixed(4))
          assert.equal(await value.getAttribute('readonly'),'')
          await fill('failed',failed)
          await fill('ref',ref)
          await shot('复核测头数据',probe.job+' · '+probe.piece+' · '+probe.detail)
          await submit()
          // Both pending states share one label. Wait for the measurement to
          // become visible in this tab before opening its disposition form.
          const inspected=await live()
          assert.ok(inspected.tasks.some(task=>task.ticket===t))
          await identity(page,2,digest,inspected.seq)
          if(failed)await reject(['signal',lot,t,'accept','QC-01','错误放行',ref],/./)
          await taskButton('实测与处置').click()
          await select('result',decision)
          await fill('reason',reason)
          await shot(failed?'质检判退 · 单件返工':'质检放行',probe.piece+' · '+reason)
          if(!failed&&defect?.piece===probe.piece){
            defect.recheck=probe.value
            defect.recheckSeq=last.mqtt.seq
          }
          await submit()
          qc=true
        }else{
          for(const name of ['ack','begin-work','finish-work'])await action([name,t])
          await action(['reading',t,probe.metric,1,probe.value,'nm','QA-01','QC-01',failed,ref,'-'])
          await action(['signal',lot,t,decision,'QC-01',reason,ref])
        }
        progress=true
      }
    }
    if(!progress&&marks.at(-2)?.seq===last.mqtt.seq)throw Error('No progress '+JSON.stringify([s.runs,s.wip]).slice(0,1800))
  }
  const result=await live()
  const {events,activity}=result
  console.log('Done',result.serial,events.length,wire.records.length,activity)
  const power=wire.audit()
  const evidence={power,reviews,moving,id,digest,gate,shots,denied,marks,result,faults,recovery,defect,model:active.source,manifest:active.manifest,info:wire.info}
  await writeFile(join(out,'evidence.json'),JSON.stringify(evidence))
  evidence.summary=verifyLine(wire,evidence)
  assert.ok(!JSON.stringify(evidence).includes(key))
  console.log('Protocol proof',evidence.summary)
  assert.ok(qc&&peak)
  assert.equal(result.serial,total)
  assert.equal(result.device_cycles.length,76)
  await identity(runtime,2,digest,result.seq)
  await shot('三张工单共十二件均已入库','在制与占用归零。',runtime)
  assert.deepEqual((await query('releases/2')).events,events)
  await Promise.all([runtime.close(),site.close(),page.close()])
  await stop()
  await boot()
  const restored=await live()
  assert.deepEqual(restored.events,events)
  assert.deepEqual(restored.device_cycles,result.device_cycles)
  assert.deepEqual(errors,[])
  console.log('Replay verified',id,digest)
  evidence.replayed=true
  await writeFile(join(out,'published.scm'),active.source+'\n')
  await writeFile(join(out,'evidence.json'),JSON.stringify(evidence))
  if(keep){
    const html=await renderReport(out,evidence,wire.records)
    const viewer=await tab()
    await viewer.goto(pathToFileURL(join(out,'replay.html')).href)
    await viewer.locator('#machines .busy').nth(5).waitFor()
    await viewer.screenshot({path:join(out,'parallel.png'),fullPage:true})
    await viewer.click('#first')
    await viewer.click('#play')
    await viewer.waitForFunction(()=>document.querySelector('#range').valueAsNumber>1)
    await viewer.click('#store')
    assert.equal(await viewer.locator('.slots .full').count(),1)
    await viewer.click('#last')
    assert.equal(await viewer.locator('.slots .full').count(),total)
    await viewer.click('[data-page=incidents]')
    assert.equal(await viewer.locator('#witness tbody .ok').count(),recovery.retained.length)
    assert.equal(await viewer.locator('#checks tbody tr').count(),power.cuts.length)
    await viewer.screenshot({path:join(out,'recovery.png'),fullPage:true})
    if(plc){
      await viewer.click('#plcNav')
      assert.equal(await viewer.locator('#plcBoots tbody tr').count(),4)
      assert.equal(await viewer.locator('#fieldRows tbody tr').count(),2)
      await viewer.screenshot({path:join(out,'plc.png'),fullPage:true})
      await viewer.locator('#fieldRows button').first().click()
      await viewer.locator('#caption').filter({hasText:'模拟扫码'}).waitFor()
      await viewer.click('[data-page=incidents]')
    }
    await viewer.click('[data-jump=rework-trace]')
    await viewer.locator('#order h3').filter({hasText:defect.piece}).waitFor()
    assert.equal(await viewer.locator('#orders tbody tr').count(),total)
    assert.equal(await viewer.locator('#order tbody tr').count(),12)
    await viewer.screenshot({path:join(out,'orders.png'),fullPage:true})
    await viewer.click('[data-job="2"]')
    assert.ok((await viewer.locator('#order h3').innerText()).includes(jobs[2]))
    await viewer.click('[data-piece="0"]')
    assert.equal(await viewer.locator('#order tbody tr').count(),7)
    await viewer.click('[data-page=photos]')
    await viewer.click('#after')
    await viewer.locator('#photo').evaluate(img=>img.decode())
    await viewer.setViewportSize({width:390,height:844})
    for(const name of ['incidents','jobs','plant']){
      await viewer.click('[data-page='+name+']')
      assert.ok(await viewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name)
    }
    await viewer.click('#cnc')
    assert.equal(await viewer.locator('.card.down').count(),1)
    await viewer.click('#agv')
    assert.equal(await viewer.locator('.cart.down').count(),1)
    await viewer.click('#peak')
    await viewer.close()
    assert.deepEqual(errors,[])
    await browser.close()
    browser=null
    if(serve){
      // Keep the very same plant and Swish connection. Roles are now manual.
      wire.seal()
      assert.equal((await line.status()).seq,result.seq)
      playback=await serveReport(html,port+2)
      let quitting=false
      const quit=()=>{quitting=true}
      process.once('SIGTERM',quit)
      process.once('SIGINT',quit)
      studio.once('exit',quit)
      console.log(JSON.stringify({pid:process.pid,runtime:url('runtime'),operations:url('operations'),
        report:'http://127.0.0.1:'+(port+2)+'/',container:wire.info.container}))
      while(!quitting){
        await delay(750)
        if(!quitting)await line.pump()
      }
    }
  }
}catch(e){
  if(page&&!page.isClosed())await page.screenshot({path:join(out,'failure.png')}).catch(()=>{})
  throw e
}finally{
  playback?.close()
  await line?.wire.close()
  await browser?.close()
  await stop()
  if(!keep)await rm(out,{recursive:true,force:true})
}
