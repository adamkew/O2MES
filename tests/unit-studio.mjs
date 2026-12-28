import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'o2mes-unit-ui-'))
const proc=spawn('./bin/studio',['0','0',dir],{stdio:['ignore','pipe','inherit']})
let browser,page
try{
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(25000)})
  const root=`http://127.0.0.1:${JSON.parse(line).port}`,url=root+'/?project=lydia&product=studio'
  async function api(path='workspace',data){
    const res=await fetch(root+'/api/projects/lydia/'+path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
    const r=await res.json();assert.ok(r.ok,r.error);return r
  }
  const base=await api(),reference=JSON.parse(execFileSync('./bin/mes',['factory-compose','examples/automotive/lydia.scm','examples/automotive/lydia-unit.inc.scm'],{maxBuffer:8*1024*1024}))
  const errors=[],drafts=[]
  browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
  page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(8000)
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.url().endsWith('/draft'))drafts.push(r.postDataJSON())})
  const el=s=>page.locator(s),click=s=>el(s).click(),nu=k=>el(`[data-nu="${k}"]`).first().click(),field=k=>el(`.nu [name="${k}"]`)
  const select=(k,value)=>field(k).selectOption(value),fill=(k,value)=>field(k).fill(value),save=el('.wb-unit [type=submit],#dialog[open] [type=submit]')
  const msg=()=>el('.nu [role=status]').innerText(),text=()=>el('.nu-main').innerText()
  const ready=()=>el('.nu[aria-busy=false]').waitFor(),closed=()=>el('.nu:visible').waitFor({state:'hidden'})
  const shot=async key=>{if(process.env.UNIT_SHOTS)await page.screenshot({path:join(process.env.UNIT_SHOTS,key+'.png')})}
  const pick=i=>click(`.nu-left [data-pick-step="${i}"]`)
  const play=async(at)=>{
    await fill('through',String(at));await nu('through');await ready()
    assert.match(await text(),new RegExp(`截至 ${at} ms`));assert.ok(await save.isDisabled())
    return text()
  }
  await page.goto(url);await el('[data-search]').fill('整车合装')
  await el('.wb-tree [data-object]').filter({hasText:'整车合装'}).click();await click('[data-task=unit-studio]')
  assert.equal(await field('recipe').inputValue(),'EV-R1');await pick(5)
  assert.equal(await el('.nu-edit-stage').count(),3);assert.ok(await save.isDisabled())
  for(const [k,value] of Object.entries({definition:'总装与灯光检验',output:'检后整车','stages.0':'合装','stages.1':'调灯','stages.2':'终检','ports.0':'动力包','ports.1':'配套件'}))await fill(k,value)
  assert.match(await text(),/不合格退回 调灯/);assert.match(await text(),/0–10 mm/)
  await el('.nu-gate').scrollIntoViewIfNeeded();await shot('definition')
  await fill('ports.1','动力包');await nu('deploy');assert.match(await msg(),/不能重复/);await fill('ports.1','配套件')
  await nu('deploy');await nu('apply');assert.match(await msg(),/实例编号/)
  await fill('instance','总装单元-A');await fill('call','整车总装段');await select('place','总装车间')
  for(const [k,value] of Object.entries({'assets.0':'GA-01','skills.0':'装配岗','assets.1':'ADJ-01','skills.1':'调整岗','assets.2':'EOL-01','skills.2':'质检岗','parts.0':'PACK','parts.1':'KIT'})){
    assert.equal(await field(k).inputValue(),'')
    if(k==='assets.2'){await nu('apply');assert.match(await msg(),/量具 EOL-01/)}
    if(k==='parts.1'){await nu('apply');assert.match(await msg(),/端口「配套件」/)}
    await select(k,value)
  }
  await field('assets.2').scrollIntoViewIfNeeded();await shot('binding');await nu('apply')
  assert.ok(await save.isDisabled());assert.equal(drafts.length,0);await shot('catalog')
  // A failed server validation must not clear local changes or enable saving.
  await page.route('**/lydia/compile',r=>r.fulfill({status:400,json:{ok:false,error:'验证拒绝：测试本地保留'}}),{times:1})
  await nu('preview');await ready();assert.match(await msg(),/验证拒绝/);assert.ok(await save.isDisabled());assert.match(await text(),/总装单元-A/)
  await nu('preview');await ready();assert.equal(await el('[data-proof]').count(),5);assert.ok(await save.isEnabled())
  await nu('undo');assert.equal(await el('[data-edit-call]').count(),0);assert.ok(await save.isDisabled())
  await nu('redo');assert.equal(await el('[data-edit-call]').count(),1);assert.ok(await save.isDisabled())
  await nu('preview');await ready();assert.match(await text(),/SEND-B → USE-B/);assert.match(await text(),/RE-AIM/)
  assert.match(await text(),/准入 #62\s+642 ms/);assert.match(await text(),/出站 #102\s+1050 ms/)
  await el('[data-proof="94"]').scrollIntoViewIfNeeded();await shot('history')
  assert.match(await play(641),/暂无单元执行记录/)
  assert.match(await play(642),/1 次关联派工/)
  const stopped=await play(943);assert.match(stopped,/待返工用料复核/);assert.match(stopped,/16 mm/)
  assert.doesNotMatch(stopped,/RE-AIM|FG-001|CLOSE-EV|已通过|已履约/);assert.doesNotMatch(await msg(),/已履约/)
  await shot('review');await nu('library');assert.ok(await save.isDisabled());await nu('history')
  assert.match(await text(),/截至 943 ms/);assert.ok(await save.isDisabled())
  await page.setViewportSize({width:390,height:844});await shot('mobile')
  assert.ok(await el('.wb-unit').evaluate(x=>x.scrollWidth===x.clientWidth));assert.ok(await el('.nu-main').evaluate(x=>x.scrollWidth===x.clientWidth))
  await page.setViewportSize({width:1280,height:800});assert.match(await play(950),/RE-AIM/);assert.match(await play(975),/4 次关联派工/)
  const exit=await play(1050);assert.match(exit,/4 mm，合格/);assert.doesNotMatch(exit,/FG-001|CLOSE-EV/)
  const stock=await play(1060);assert.match(stock,/FG-001/);assert.doesNotMatch(stock,/CLOSE-EV/)
  await nu('end');assert.match(await text(),/CLOSE-EV/);assert.ok(await save.isEnabled());await save.click();await closed()
  const stored=await api();assert.equal(drafts.length,1);assert.equal(drafts[0].expected,0);assert.equal(stored.project.generation,1)
  assert.deepEqual(stored.model,reference.model);assert.equal(stored.source,reference.source);assert.equal(stored.status.seq,108)
  assert.deepEqual(stored.model.recipes,base.model.recipes);assert.deepEqual(stored.model.assets,base.model.assets);assert.equal(stored.scenario,base.scenario)
  assert.equal(stored.status.ir.filter(x=>x.manufacturingUnit).length,3);assert.equal(stored.status.unit_executions.length,1)
  await click('[data-tab-name=history]');await click('[data-study-tab="2"]');await click('[data-task=unit-history]');assert.equal(await save.count(),0)
  assert.match(await text(),/项目草稿预演/);await click('.wb-unit [data-return]');await closed()
  await el('[data-pick=time]').selectOption('943');await el('.wb-report').getByText('单元内在制').waitFor()
  assert.equal(await el('[data-task=unit-history]').count(),0)
  await click('[data-tab-name=engineering]');await click('[data-task=unit-studio]');await click('[data-edit-call="0"]')
  assert.equal(await field('assets.2').inputValue(),'EOL-01');await fill('limit','2');await nu('apply');await nu('preview');await ready();assert.ok(await save.isEnabled())
  await nu('library');await click('[data-edit-call="0"]');await fill('limit','3');page.once('dialog',d=>d.accept());await nu('cancel')
  assert.ok(await save.isDisabled());page.once('dialog',d=>d.accept());await click('.wb-unit [data-return]');await closed()
  assert.equal((await api()).project.generation,1)
  // Close the desk without a navigation: undo belongs to this tab.
  await click('[data-task=locate-layout]');await click('[data-act=undo]');await el('[data-act=undo]:disabled').waitFor()
  assert.equal((await api()).source,base.source);await click('[data-act=redo]');await el('[data-act=redo]:disabled').waitFor()
  assert.equal((await api()).source,stored.source)
  console.log('Visual proposal = native CLI package; 641–1070 ms, 108 events, 5 assignments, rework, independent receipt and closure OK')
  const archive=await api('simulate',{source:stored.source,scenario:stored.scenario,selected:stored.selected})
  await page.goto(root+'/?project=lydia&view=bom');await click('[data-act=unit-studio]')
  await nu('new');await pick(0);await fill('definition','冲压段');await fill('output','成形件');await nu('define')
  assert.match(await text(),/冲压段 v1/);await nu('undo');await nu('reuseDef')
  assert.equal(await field('definitionChoice').inputValue(),'总装与灯光检验')
  await pick(0);assert.match(await msg(),/需要连续/);await nu('cancel');await click('[data-edit-call="0"]')
  await fill('limit','2');await nu('apply');await nu('preview');await ready();await save.click();await closed()
  assert.equal((await api()).model.unitInstances[0].wipLimit,2)
  await click('[data-act=undo]');await el('[data-act=undo]:disabled').waitFor();assert.equal((await api()).source,stored.source)
  await click('[data-act=unit-studio]');await click('[data-edit-call="0"]');await fill('limit','4');await nu('apply');await nu('preview');await ready()
  const latest=await api(),restore={expected:latest.project.generation,selected:latest.selected,source:base.source,scenario:base.scenario}
  const prepared=await api('draft/prepare',restore)
  assert.deepEqual(prepared.intent,restore)
  await api('draft',{...restore,confirmation:prepared.confirmation})
  await save.click();await el('#problem:not(:empty)').waitFor();await ready();assert.equal((await api()).source,base.source)
  assert.ok(await save.isDisabled());assert.ok(await el('[data-nu=preview]').isDisabled())
  await nu('library');assert.match(await text(),/在制上限 4/);page.once('dialog',d=>d.accept());await click('#dialog .tool');await closed()
  await page.reload();await el('[data-act=unit-studio]').waitFor();await click('[data-act=mode][data-arg=history]');await click(`[data-act=open-run][data-arg="${archive.id}"]`)
  await click('#studio.history [data-act=fac-page][data-arg=outcome]');await click('[data-act=unit-history]')
  assert.match(await text(),/仿真存档/);assert.ok((await text()).includes(archive.id));assert.equal(await el('[data-proof]').count(),5)
  assert.equal(await el('.nu [data-nu],#modal-form [type=submit]').count(),0);await shot('archive')
  assert.equal((await api('active')).revision,1);assert.deepEqual((await api('live',{query:'result'})).events,[]);assert.deepEqual(errors,[])
  console.log('Rebind + project undo; stale generation rejected; historical unit retained without current definition; R1 untouched')

  // A bare line has no operator skills, inspections or MOM ledger. Only two
  // blanks for three jobs, so saving must request separate confirmation.
  const source=`(factory "双工位" 7
    (place "车间" "shop" "@factory") (place "库" "bin" "车间") (shift "班" 1000 0 1000)
    (pool "上料" "machine") (pool "车" "machine") (pool "铣" "machine")
    (asset "P" "上料" "车间" "班") (asset "备用" "车" "车间" "班")
    (asset "M1" "车" "车间" "班") (asset "M2" "铣" "车间" "班")
    (part "R" "坯" "件" "buy" "库" 1) (part "F" "零件" "件" "finish" "库" 1 (need "R" 1))
    (stock "料" "R" 2)
    (recipe "工艺" "F" (op "备" "run" 0 1 1 "-" 0 (require "上料"))
      (op "车削" "run" 0 3 1 "-" 0 (require "车")) (op "铣削" "run" 0 5 1 "-" 0 (require "铣"))))`
  const scenario='(scenario (at 0 "one" (order "J1" "F" 1 1 200)) (at 1 "two" (order "J2" "F" 1 1 200)) (at 2 "three" (order "J3" "F" 1 1 200)))'
  const project=await (await fetch(root+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'单元容量对照',source,selected:'main',cases:[{id:'main',title:'两批料三笔订单',scenario}]})})).json()
  assert.ok(project.ok,project.error)
  await page.goto(root+'/?project='+project.id+'&panel=roles&through=2')
  // At 2 ms both lots have turning dispatches, even without a MOM ledger.
  for(const job of ['J1','J2'])await el(`[data-fx-row][data-fx-job="${job}"]`).filter({hasText:'车削'}).waitFor()
  assert.equal(await el('[data-fx-row][data-fx-job="J3"]').count(),0)
  await page.goto(root+'/?project='+project.id+'&view=bom');await click('[data-act=unit-studio]')
  await pick(0);assert.match(await msg(),/隐式投料/);await nu('clear');await pick(1);await pick(2)
  await fill('definition','机加');await fill('revision','3');await fill('output','交付');await nu('define')
  await nu('preview');await ready();assert.match(await text(),/暂无单元执行记录/)
  await nu('library');await nu('reuseDef');await pick(1);await pick(2);await nu('deploy')
  await fill('instance','L');await fill('call','机加工');await select('place','车间');await select('assets.0','M1');await select('assets.1','M2')
  await nu('apply');await nu('preview');await ready();assert.match(await text(),/2 次执行/)
  assert.match(await play(4),/等待批位：L \/ J2 \/ @B2/);await shot('capacity')
  await el('[data-filter=job]').selectOption('J2');assert.match(await text(),/未分配执行号/);assert.equal(await el('[data-proof]').count(),0)
  await nu('end');await el('[data-filter=job]').selectOption('J2');assert.match(await text(),/准入 #\d+\s+9 ms/);assert.match(await msg(),/J3 0\/1/)
  assert.doesNotMatch(await text(),/备用/);assert.match(await msg(),/未全部履约/)
  const writes=drafts.length;let warning='';page.once('dialog',d=>{warning=d.message();return d.dismiss()});await save.click()
  assert.match(warning,/未全部履约/);assert.equal(drafts.length,writes);assert.deepEqual(errors,[])
  console.log('Definition-only reuse; J2 waits for L at 4 ms, enters at 9 ms; incomplete scenario confirmation rejected without write')
} catch(error){
  if(page){console.error((await page.locator('body').innerText()).slice(-1300));if(process.env.UNIT_SHOTS)await page.screenshot({path:join(process.env.UNIT_SHOTS,'error.png')})}
  throw error
} finally{
  await browser?.close();proc.kill();if(proc.exitCode===null&&proc.signalCode===null)await once(proc,'exit');await rm(dir,{recursive:true,force:true})
}
