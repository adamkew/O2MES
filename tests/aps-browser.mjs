// Run after npm run build in an isolated checkout. Playwright intercepts
// every URL. The real compiled UI talks to the Scheme handler over stdin.
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createInterface} from 'node:readline'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const shots=await mkdtemp(join(tmpdir(),'o2mes-aps-'))
console.log('Screenshots:',shots)
const child=spawn('./scripts/swish',['tests/aps-browser.ss'],{stdio:['pipe','pipe','inherit']})
const lines=createInterface({input:child.stdout}),pending=[]
lines.on('line',line=>pending.shift().resolve(JSON.parse(line)))
child.on('exit',()=>pending.splice(0).forEach(p=>p.reject(new Error('Studio fixture exited'))))
const send=(path,method,body='')=>new Promise((resolve,reject)=>{
  pending.push({resolve,reject});child.stdin.write(JSON.stringify({method,path,body})+'\n')
})
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
const fixture=async name=>JSON.parse(await readFile(`cases/aps/v1/${name}.json`,'utf8'))
try{
  const {cases}=await fixture('baseline')
  assert.deepEqual(cases.map(c=>c.name),['bearing','bcm','harness','gearbox'])
  for(const {name:plant,recipe,step,sourceSha256,scenarioSha256} of cases){
    const sample=await fixture(plant),[{id}]=sample.jobs
    assert.equal(sample.jobs[0].recipe,recipe)
    const text=async(suffix,expected)=>{
      const path=`examples/industrial/${plant}${suffix}.scm`,bytes=await readFile(path)
      assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,path+' 与验收基线不同')
      return bytes.toString('utf8')
    }
    const created=await send('/api/projects','POST',JSON.stringify({name:plant,source:await text('',sourceSha256),selected:'native',cases:[{id:'native',title:'工艺试制',scenario:await text('-trial',scenarioSha256)}]}))
    assert.ok(created.ok,created.error)
    const project=created.id
    for(const width of [1440,1280,390]){
      const p=await browser.newPage({viewport:{width,height:width===390?844:900}})
      p.setDefaultTimeout(18000)
      const el=q=>p.locator(q),click=(k,v)=>el(`[data-${k}="${v}"]`).click(),plan=v=>click('plan',v)
      const ready=()=>el('.wb-plan[aria-busy=false]').waitFor(),shot=k=>p.screenshot({path:join(shots,`${plant}-${width}-${k}.png`)})
      const errors=[];p.on('pageerror',e=>errors.push(e.message))
      let lose=width===1440
      await p.route('**/*',async route=>{
        const r=route.request(),url=new URL(r.url()),path=url.pathname
        if(url.origin!=='http://localhost')return route.abort()
        if(!path.startsWith('/api/'))return route.fulfill({path:'web/dist'+(path==='/'?'/index.html':path)})
        if(r.method()==='POST'&&!path.startsWith('/api/projects/'+project+'/plans/'))errors.push(path)
        const reply=await send(path,r.method(),r.postData()||'')
        if(lose&&path.endsWith('/exercise')){lose=false;return route.abort()}
        return route.fulfill({json:reply})
      })
      try{
        await p.goto(`http://localhost/?project=${project}&panel=plan`);await ready()
        const input={...sample,project}
        await el('[data-file]').setInputFiles({name:'aps.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});await ready()
        await plan('save');await ready();await shot('receipt')
        assert.match(await el('.wb-plan').innerText(),width===1440?/已接收至计划库/:/未重复保存/)
        assert.equal(await el('[data-plan=edit]').count(),0)
        const ticket=await el('[data-archive]').inputValue()
        await el('[data-exercise-scene]').selectOption('native');await plan('exercise')
        if(width===1440){
          await ready();assert.equal(await el('[data-plan=exercise]').count(),0)
          const unknown=await el('.wb-plan .warn').filter({hasText:'结果未知'}).innerText()
          await plan('copy');await ready();p.once('dialog',d=>d.accept())
          await el('[data-archive]').selectOption(ticket);await ready()
          assert.equal(await el('.wb-plan .warn').filter({hasText:'结果未知'}).innerText(),unknown)
          assert.equal(await el('[data-plan=exercise]').count(),0)
          await plan('resolveFlow')
        }
        await el('[data-tab-name=plan-return]').waitFor()
        const report=await el('.wb-report').innerText()
        assert.match(report,/已对账关闭/)
        for(const key of [sample.aps.origin,sample.aps.plan,id,recipe,String(sample.jobs[0].due),'外部系统确认：未提供'])assert.ok(report.includes(key),key)
        assert.ok((await el('.wb-report').innerText()).includes(step));await shot('dispatch')
        for(const area of ['quality','stock','equipment','trace','receipts']){
          await click('evidence',area)
          if(area==='trace'){
            await el('[data-evidence-search] input').fill('WH-0');await el('[data-evidence-search] button').click()
            assert.match(await el('.wb-report').innerText(),/WH-0/)
          }
          assert.ok(await el('.wb-report tbody tr').count()>0,area)
          assert.ok(await el('.wb').evaluate(n=>n.scrollWidth<=n.clientWidth),area)
        }
        await shot('closed');assert.match(await el('.wb-report').innerText(),/CLOSE/)
        await click('tab-name','plan-return');await ready()
        assert.equal(await p.evaluate(()=>document.activeElement.dataset.plan),'evidence')
        const run=await el('[data-flow-run]').inputValue();assert.ok(run)
        await p.reload();await ready();await el('[data-archive]').selectOption(ticket);await ready()
        await el('[data-flow-run]').selectOption(run);await plan('evidence');await el('[data-tab-name=plan-return]').waitFor()
        assert.ok((await el('.wb-report').innerText()).includes(run))
        await click('tab-name','history');await el('[data-facts]').click();await el('[data-evidence-pick=job]').selectOption(id)
        await click('evidence','receipts');assert.match(await el('.wb-report').innerText(),/CLOSE/)
        await el('[data-facts]').click();await click('tab-name','roles');await el('[data-facts]').click();await el('[data-evidence-pick=job]').selectOption(id)
        await click('evidence','production');assert.ok((await el('.wb-report').innerText()).includes(step))
        await el('[data-facts]').click()
        const dispatch=el('[data-fx-row][aria-pressed=true]')
        const key=await dispatch.getAttribute('data-fx-row')
        const visit=el('.stations [aria-pressed=true]')
        const token=await visit.getAttribute('data-fx-token')
        const context=JSON.parse(await el('[data-dispatch-context]').getAttribute('data-dispatch-context'))
        assert.equal(context.job,id);assert.equal(context.token,Number(token))
        await click('area-open','quality')
        assert.equal(await el('[data-evidence-pick=lot]').inputValue(),context.lot)
        await el('[data-facts]').click();await el('[data-fx-trace]').click()
        assert.equal(await el('[data-pick=lot]').inputValue(),context.lot)
        await el('[data-fx-back]').click()
        assert.equal(await dispatch.getAttribute('data-fx-row'),key)
        assert.equal(await visit.getAttribute('data-fx-token'),token)
        assert.equal(await p.evaluate(()=>document.activeElement.dataset.fxRow),key)
        await el('[data-to-lab]').click();assert.ok((await el('.lab').innerText()).includes(context.lot))
        await el('[data-lab-back]').click();assert.equal(await dispatch.getAttribute('data-fx-row'),key)
        assert.deepEqual(errors,[]);console.log(plant,width,'OK')
      }catch(e){await shot('failure');console.error((await el('body').innerText()).slice(0,850));throw e}finally{await p.close()}
    }
  }
}finally{child.stdin.end();await browser.close()}
