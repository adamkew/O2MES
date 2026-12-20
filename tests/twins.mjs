// End-to-end poses on one stock Studio. Only isolated software receipts.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const dir=await mkdtemp(join(tmpdir(),'o2mes-twin-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
const lines=createInterface({input:proc.stdout})
let browser,p
try{
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  const root='http://127.0.0.1:'+JSON.parse(line).port
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  p=await browser.newPage({viewport:{width:1500,height:950}})
  p.setDefaultTimeout(18000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.text().includes('Goeteia'))console.log(m.text())})
  const el=s=>p.locator(s),click=s=>el(s).first().click(),wait=s=>el(s).first().waitFor()
  const act=(a,arg)=>click('[data-act="'+a+'"]'+(arg===undefined?'':'[data-arg="'+arg+'"]')+':visible')
  const surface='.space-gpu canvas'
  const info=()=>el(surface).evaluate(c=>({...c.dataset}))
  // A playing preview can already show this event when seek schedules a new
  // WebGL draw. For in-cycle checks wait for the rendered working clock too.
  const exact=(seq,worked)=>wait(surface+'[data-seq="'+seq+'"]'+
    (worked===undefined?'':'[data-worked="'+worked+'"]'))
  const ready=(profile,asset)=>wait(surface+'[data-lod="2"][data-asset="ready"][data-profile="'+profile+'"][data-subject="'+asset+'"]')
  const level=n=>click('button[data-lod="'+n+'"]')
  const seek=ms=>el('#scrub').evaluate((s,t)=>{s.value=t;s.dispatchEvent(new Event('input'))},ms)
  const observe=async t=>{
    const watch=el('[data-act=watch]')
    assert.equal(await watch.getAttribute('data-arg'),String(t))
    await watch.click()
    await p.waitForFunction(start=>document.querySelector('#rate').value==='1'&&
      +document.querySelector('#scrub').value>start&&document.querySelector('.space-gpu canvas').dataset.active==='true',t)
  }
  const shot=name=>p.screenshot({path:'test-results/twin-'+name+'.png'})
  await mkdir('test-results',{recursive:true})
  for(const [id,device,line,first] of [['factory','CNC-1','精加工线','SAW-1'],['smt','PNP-1','贴片线','PRINT-1']]){
    if(process.argv[2]&&process.argv[2]!==id)continue
    const api=async(path,body)=>{
      const r=await p.request.fetch(root+'/api/projects/'+id+path,{method:body?'POST':'GET',data:body})
      const data=await r.json()
      assert.ok(data.ok,data.error)
      return data
    }
    const base=await api('/workspace')
    const machines=base.model.layouts[0].machines
    const twin=mid=>machines.find(o=>o.asset===mid).twins[0]
    const target=twin(device),period=target.motions[0].period
    const frameAt=t=>base.frames.findLast(f=>f.time_ms<=t)
    const drive=f=>f.scene.drives.find(x=>x.machine===device&&x.active)
    const start=base.frames.find(f=>drive(f)&&drive(frameAt(f.time_ms+period))?.token===drive(f).token)
    assert.ok(start)
    const sample=start.time_ms+Math.floor(period*.45),f=frameAt(sample)
    const worked=drive(f).working_ms+sample-f.time_ms
    const expected=(worked/period)%1
    const preview=root+'/?project='+id+'&view=scene&machine='+encodeURIComponent(device)
    await p.goto(preview)
    await ready(target.profile,device)
    await wait('.wide-scene')
    await wait(surface+'[data-active="true"]')
    assert.equal(await el('#rate').inputValue(),'1')
    assert.equal(await el('#lod-machine').inputValue(),device)
    assert.equal((await api('/runs')).runs.length,0)
    assert.equal((await api('/live',{query:'status'})).seq,0)
    console.log(id,'read-only deep link to first working interval OK')
    await p.goto(root+'/?project='+id+'&view=bom')
    await wait('.fac-graph .x6-node')
    await act('fac-page','layout')
    await click('#space-toggle');await level(2)
    await el('#lod-machine').selectOption(device)
    await ready(target.profile,device)
    await wait('#space-inspect h3:has-text("'+device+'")')
    await el('#lod-machine').selectOption(first)
    await wait('#space-inspect h3:has-text("'+first+'")')
    await click('#space-toggle')
    await click('#space-rig')
    await el('[name=period]').fill('4250')
    await click('#modal-form button[type=submit]')
    await wait('#space-inspect:has-text("4250 ms")')
    const variant=await api('/workspace')
    assert.equal(variant.model.layouts[0].machines[0].twins[0].motions[0].period,4250)
    assert.equal((await api('/active')).model.layouts[0].machines[0].twins[0].motions[0].period,twin(first).motions[0].period)
    assert.ok(JSON.stringify(variant.events)===JSON.stringify(base.events),'visual edits changed production events')
    await act('mode','sim');await wait('#studio.sim #factory-progress')
    await act('reset');await level(2);await el('#lod-machine').selectOption(first)
    await ready(twin(first).profile,first)
    const t=Number(await el('[data-act=watch]').getAttribute('data-arg'))+850
    await seek(t);await exact(frameAt(t).seq)
    await p.waitForFunction(()=>Math.abs(+document.querySelector('.space-gpu canvas').dataset.phase-.2)<1e-6)
    await act('mode','model');await wait('.fac-graph .x6-node')
    await act('fac-page','layout')
    await act('undo')
    await wait('#space-inspect:has-text("'+twin(first).motions[0].period+' ms")')
    assert.equal((await api('/workspace')).source,base.source)
    console.log(id,'binding edit, measured phase at 850 / 4250ms, release isolation and undo OK')
    await act('primary')
    await wait('#studio.sim #factory-progress')
    await wait('#status:has-text("仿真记录")')
    await act('reset')
    await seek(sample);await exact(f.seq)
    await el('#notice').waitFor({state:'hidden'})
    await level(0);await wait(surface+'[data-lod="0"]')
    const coarse=+(await info()).instances
    await shot(id+'-overview')
    await level(1);await wait(surface+'[data-lod="1"]')
    assert.ok(+(await info()).instances>coarse*2)
    await el('#lod-area').selectOption(line)
    await click('[data-view=wide]')
    await wait('.wide-scene')
    const names=await el('.space-tag').allInnerTexts()
    assert.ok(names.some(n=>n.includes(device))&&names.length<machines.length)
    await shot(id+'-line')
    await click('.space-tag:has-text("'+device+'")')
    await click('#inspect-tool')
    await ready(target.profile,device)
    const state=await info()
    assert.equal(state.token,String(drive(f).token))
    assert.equal(state.active,'true')
    assert.ok(Math.abs(+state.phase-expected)<1e-7,JSON.stringify({state,expected}))
    await shot(id+'-detail')
    const before=await el(surface).screenshot()
    const other=sample+Math.floor(period*.28)
    await seek(other)
    await p.waitForFunction(old=>document.querySelector('.space-gpu canvas').dataset.phase!==old,state.phase)
    assert.ok(!before.equals(await el(surface).screenshot()),'the working tool must move')
    await act('end');await exact(base.status.seq)
    assert.equal((await info()).active,'false')
    await seek(sample);await exact(f.seq,worked)
    assert.equal((await info()).phase,state.phase)
    assert.ok(before.equals(await el(surface).screenshot()),'seek must restore the identical image')
    await observe(start.time_ms)
    await seek(sample);await exact(f.seq,worked)
    for(const m of machines){
      await el('#lod-machine').selectOption(m.asset)
      await ready(m.twins[0].profile,m.asset)
      assert.equal(await el(surface).evaluate(c=>c.getContext('webgl2').getError()),0)
      const button=el('[data-act=watch]')
      if(await button.count()){
        const t=Number(await button.getAttribute('data-arg'))
        const frame=frameAt(t)
        const on=frame.scene.drives.find(d=>d.machine===m.asset&&d.active)
        assert.ok(on,'watch should seek to Execute for '+m.asset)
        await seek(t);await exact(frame.seq)
        await wait(surface+'[data-active="true"][data-token="'+on.token+'"]')
        if(['ASM-1','TEST-1'].includes(m.asset))await shot(id+'-'+m.asset)
      }
    }
    console.log(id,machines.length,'bindings, three LODs, in-cycle pixels, backward seek and 1x watch OK')
    await act('mode','history');await act('open-run');await wait('#studio.history')
    await act('reset');await seek(sample);await exact(f.seq)
    await level(2)
    await el('#lod-machine').selectOption(device)
    await ready(target.profile,device)
    assert.equal((await info()).phase,state.phase)
    await observe(start.time_ms)
    await act('mode','live');await wait('#studio.live');await exact(0)
    const issue=(key,...cmd)=>api('/live',{revision:1,id:key,command:cmd})
    const result=()=>api('/live',{query:'result'})
    if(id==='factory'){
      await issue('supply','receive','CU-02','TUBE',21)
      await issue('job','order','CHECK','TA-001',100,10,4102444800000)
    }else{
      await issue('plan','schedule-job','ERP','PILOT','CTRL-1','台',1,10,0,4102444800000,'BOX-A')
      await issue('job','release-job','PILOT')
    }
    const assigned=await result()
    const run=assigned.scene.drives.find(x=>x.machine===first)
    assert.ok(run)
    const n=run.token
    await exact(assigned.seq)
    await level(2);await el('#lod-machine').selectOption(first);await ready(twin(first).profile,first)
    if(!run.active){
      assert.equal((await info()).active,'false')
      const ack=await issue('accept','ack',n)
      await exact(ack.last);assert.equal((await info()).active,'false')
      await issue('start','begin-work',n)
    }
    await wait(surface+'[data-active="true"]')
    assert.equal(await el('[data-act=watch]').count(),0)
    const moving=await info()
    await p.waitForFunction(v=>document.querySelector('.space-gpu canvas').dataset.phase!==v,moving.phase)
    if(id==='factory'){
      // Drop only this viewer's live observations. No device command is sent.
      const url='**/api/projects/'+id+'/live'
      await p.route(url,r=>r.fulfill({status:503,json:{ok:false}}))
      await wait('.rig-status:has-text("姿态冻结")')
      const stale=await info()
      assert.equal(stale.active,'false')
      await p.waitForTimeout(300)
      assert.equal((await info()).phase,stale.phase)
      await p.unroute(url)
      await wait(surface+'[data-active="true"]')
      assert.equal((await info()).seq,stale.seq)
      console.log('Viewer timeout freezes presentation only, same-sequence reconnection OK')
    }
    const hold=await issue('hold','suspend',n)
    assert.ok((await issue('hold','suspend',n)).duplicate)
    await exact(hold.last)
    const frozen=await info()
    assert.equal(frozen.active,'false')
    await p.waitForTimeout(250)
    assert.equal((await info()).phase,frozen.phase)
    await shot(id+'-hold')
    const back=await issue('back','continue-work',n)
    await exact(back.last);await wait(surface+'[data-active="true"]')
    const lost=await issue('missing','lost',n)
    await exact(lost.last)
    const stopped=await info()
    assert.equal(stopped.active,'false')
    await wait('.rig-status:has-text("失联")')
    const live=await result()
    const archive=await api('/releases/1')
    assert.deepEqual(live.scene,archive.frames.at(-1).scene)
    const checkPose=(state,seq)=>{
      const d=archive.frames.find(f=>f.seq===seq).scene.drives.find(x=>x.machine===first)
      assert.equal(state.subject,first)
      assert.equal(+state.token,d.token)
      assert.equal(+state.worked,d.working_ms)
      assert.equal(+state.phase,(d.working_ms/twin(first).motions[0].period)%1)
    }
    checkPose(stopped,lost.last)
    checkPose(frozen,hold.last)
    await act('mode','history');await act('archive',1);await wait('#studio.history')
    await act('end');await exact(lost.last)
    await level(2)
    const peer=machines.find(m=>m.asset!==first&&m.twins[0].profile===twin(first).profile)
    if(peer){
      await el('#lod-machine').selectOption(peer.asset)
      await ready(twin(first).profile,peer.asset)
      assert.notEqual((await info()).token,stopped.token)
    }
    await el('#lod-machine').selectOption(first);await ready(twin(first).profile,first)
    checkPose(await info(),lost.last)
    assert.equal((await info()).phase,stopped.phase)
    await seek(hold.time_ms-archive.events[0].time_ms);await exact(hold.last)
    checkPose(await info(),hold.last)
    assert.equal((await info()).phase,frozen.phase)
    assert.deepEqual((await result()).events,live.events)
    console.log(id,'live token',n,'pause, duplicate, resume, lost, production replay OK')
    if(id==='smt'){
      const glb='**/'+target.profile+'-*.glb'
      await p.route(glb,r=>r.fulfill({body:'corrupted GLB'}))
      await p.goto(preview)
      await wait('#studio.sim #factory-progress')
      await act('reset');await seek(sample);await exact(f.seq,worked)
      await wait(surface+'[data-asset="failed"][data-lod="1"]')
      await wait('.rig-status:has-text("精细模型不可用")')
      assert.equal((await info()).phase,state.phase)
      assert.equal((await info()).active,'true')
      await p.unroute(glb)
      await click('[data-retry]')
      await ready(target.profile,device)
      assert.equal((await info()).phase,state.phase)
      assert.deepEqual((await result()).events,live.events)
      console.log('GLB failure and retry keep the station, phase and production history intact')
    }
  }
  assert.deepEqual(errors,[])
}catch(e){
  await p?.screenshot({path:'test-results/twin-error.png'}).catch(()=>{})
  throw e
}finally{
  await browser?.close()
  if(proc.exitCode===null){proc.kill();await once(proc,'exit')}
  await rm(dir,{recursive:true,force:true})
}
