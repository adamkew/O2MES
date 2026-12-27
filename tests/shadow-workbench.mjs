// Fresh site, real stdin collector, and an independent writer. Workbench
// interactions must not create an order, a simulation archive or a dispatch.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'o2mes-shadow-'))
const env={...process.env,O2MES_SHADOW_DIR:join(dir,'shadow')}
const site=spawn('./bin/studio',['0','0',join(dir,'studio')],{env,stdio:['ignore','pipe','inherit']})
const collector=spawn('./bin/shadow',['industrial','bench','-'],{env,stdio:['pipe','pipe','inherit']})
const lines=createInterface({input:site.stdout})
const point=n=>collector.stdin.write(JSON.stringify({schema_version:'point-v1',run_id:'fixture',
  event_sequence:n,event_id:'fixture:'+n,simulation_time_us:n*2000,
  event_type:n===2?'unmapped':'point_read',payload:{address:'<probe>',value:n,unit:'rpm'}})+'\n')
const errors=[]
let browser,p
try{
  point(1)
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  const base='http://127.0.0.1:'+JSON.parse(line).port
  const api=async(path,obj)=>{
    const r=await fetch(base+'/api/projects/factory/'+path,obj?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)}:{})
    const data=await r.json()
    assert.equal(data.ok,true,data.error)
    return data
  }
  const active=await api('active')
  const live=()=>api('live',{query:'status'})
  const before=await live()
  browser=await chromium.launch({executablePath:env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  p=await browser.newPage({viewport:{width:1450,height:940}})
  p.setDefaultTimeout(22000)
  p.on('pageerror',e=>errors.push(e.message))
  const el=s=>p.locator('#shadow-bench '+s).first(), wait=s=>el(s).waitFor()
  const action=k=>el('[data-v="'+k+'"]').click(),tab=k=>el('[data-panel="'+k+'"]').click()
  const src=v=>p.getByLabel('旁路会话').selectOption(v)
  const observed=n=>wait('.shadow-stats > div:first-child b:text-is("'+n+'")')
  const shot=name=>p.screenshot({path:'test-results/validation/'+name+'.png'})
  await mkdir('test-results/validation',{recursive:true})
  await p.goto(base+'/?project=factory&shadow=bench')
  await observed(1)
  point(2)
  await observed(2)
  await tab('issues')
  await wait('.sv-diagnoses [data-jump="2"]')
  await el('[data-jump="2"]').click()
  await wait('#sv-data details')
  assert.equal(await el('#sv-data details').evaluate(d=>d.open),false)
  await el('#sv-data summary').click()
  await wait('#sv-data pre:has-text("fixture:2")')
  assert.equal(await p.locator('#shadow-bench probe').count(),0)
  point(3)
  await action('audit')
  await wait('#sv-verified:has-text("已验证前 2")')
  assert.equal(await el('#sv-time').getAttribute('max'),'2')
  await action('back')
  await wait('#sv-data pre:has-text("fixture:1")')
  await action('play')
  await wait('#sv-data pre:has-text("fixture:2")')
  await tab('monitor')
  await observed(3)
  await tab('compare')
  await el('#sv-limit').fill('1')
  await action('threshold')
  await wait('#sv-limit-result [data-jump="3"]')
  await src('@live')
  await wait('.sv-empty')
  await action('preview')
  await wait('.sv-row')
  await tab('compare')
  await wait('#sv-token')
  const seq=await el('#sv-token').inputValue()
  await el('#sv-proofs [data-jump]').click()
  await wait('#sv-data .sv-related:has-text("派工")')
  await el('#sv-data summary').click()
  await wait('#sv-data pre:has-text("dispatched")')
  assert.equal(await el('#sv-position').inputValue(),seq)
  await el('#sv-case').selectOption('S02')
  await wait('.sv-row strong:has-text("物料短缺")')
  await tab('issues')
  await wait('.sv-diagnoses')
  await shot('shortage')
  await tab('trial')
  await el('#sv-trial-case').selectOption('S01')
  await el('#sv-cycle').fill('22000')
  await action('run')
  await wait('#sv-result .sv-branch')
  await shot('trial')
  await el('#sv-cycle').fill('23000')
  assert.equal(await el('#sv-result').isVisible(),false)
  await el('#sv-kind').selectOption('draft')
  await el('#sv-trial-case').selectOption('S02')
  await action('run')
  await wait('#sv-result:has-text("未同时履约")')
  await wait('#sv-result:has-text("事件首处分歧 · 一致")')
  await el('#sv-kind').selectOption('forecast')
  await el('#sv-trial-case').selectOption('S02')
  await wait('#sv-script-1')
  await action('run')
  await wait('#sv-result:has-text("现场截面 #0")')
  assert.deepEqual(await live(),before)
  assert.deepEqual(await api('active'),active)
  assert.deepEqual((await api('runs')).runs,[])
  // A concurrent save must invalidate this experiment. Explicit refresh
  // should pick up the saved generation without changing the live release.
  const {project:old}=await api('workspace')
  const updated=old.source.replace('"钻孔" "run" 10000 20000','"钻孔" "run" 10000 40000')
  assert.notEqual(updated,old.source)
  const draft={source:updated,scenario:old.cases.find(x=>x.id==='S01').scenario,selected:'S01',expected:old.generation}
  const prepared=await api('draft/prepare',draft)
  assert.deepEqual(prepared.intent,draft)
  const saved=await api('draft',{...draft,confirmation:prepared.confirmation})
  await el('#sv-kind').selectOption('draft')
  await action('run')
  await wait('#sv-result:has-text("草稿或发布已改变")')
  await action('refresh')
  await wait('.sv-meta:has-text("草稿第 '+saved.generation+' 代")')
  await tab('compare')
  await wait('.sv-label:has-text("1 道工序有变化")')
  await tab('trial')
  await el('#sv-kind').selectOption('draft')
  await el('#sv-trial-case').selectOption('S01')
  await action('run')
  await wait('#sv-result summary:has-text("钻孔")')
  assert.deepEqual(await api('active'),active)
  assert.deepEqual(await live(),before)
  await src('@live')
  await wait('.sv-empty')
  const receipt=await api('live',{id:'other-writer',revision:1,command:['receive','CU-02','TUBE',21]})
  await wait('.sv-row:has-text("other-writer")')
  await tab('compare')
  await wait('#sv-proofs:has-text("已核对 0 次派工")')
  await tab('replay')
  await wait('#sv-data')
  await action('audit')
  await wait('#sv-verified:has-text("重放一致")')
  assert.equal((await live()).seq,receipt.last)
  await p.locator('dialog [data-act=close]').click()
  assert.deepEqual(errors,[])
  console.log('Chrome · collector follow, fixed cursor, evidence, source threshold, live mirror, scenario, trial and replay isolation passed')
} catch(e){
  if(p){
    console.error((await p.locator('dialog').innerText({timeout:1500}).catch(()=>'' )).slice(0,850))
    await p.screenshot({path:'test-results/validation/browser-failure.png'}).catch(()=>{})
  }
  throw e
}finally{
  await browser?.close()
  lines.close()
  collector.stdin.end()
  for(const proc of [site,collector]){
    if(proc.exitCode===null&&!proc.signalCode){
      const exit=once(proc,'exit')
      if(proc===site)proc.kill()
      await exit
    }
  }
  await rm(dir,{recursive:true,force:true})
}
