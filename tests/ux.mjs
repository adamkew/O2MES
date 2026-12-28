// Browser and Swish always share a new site. No endpoint or credentials from the user.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
const stages=process.argv.slice(2).map(Number)
const out='test-results/ux'
await mkdir(out,{recursive:true})
for(const n of stages.length?stages:[0,1,2,3,4,5,6,7,8,9])await stage(n)
async function stage(n){
  const site=await mkdtemp(join(tmpdir(),'o2mes-ux-'))
  const server=spawn('./bin/studio',['0','0',site],{stdio:['ignore','pipe','inherit']})
  const lines=createInterface({input:server.stdout})
  let browser,p
  const trace=[],errors=[]
  try{
    const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(60000)})
    const url='http://127.0.0.1:'+JSON.parse(ready).port
    browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      args:['--no-proxy-server','--enable-unsafe-swiftshader','--disable-background-networking']})
    p=await browser.newPage({viewport:{width:1366,height:768},locale:'zh-CN'})
    p.setDefaultTimeout(15000)
    p.on('pageerror',e=>errors.push(e.message))
    const el=s=>p.locator(s),wait=s=>el(s).first().waitFor(),click=s=>el(s).first().click()
    const button=(key,v,arg)=>'[data-'+key+'="'+v+'"]'+(arg===undefined?'':'[data-arg="'+arg+'"]')+':visible'
    const task=(v,a)=>click('#desk-view '+button('task',v,a)),act=(v,a)=>click(button('act',v,a))
    const area=a=>click('[data-domain="'+a+'"]'),role=a=>el('#ops-role').selectOption(a)
    const action=a=>task('ops-task',a),field=a=>el('#modal-form [name="'+a+'"]')
    const send=async(data={})=>{
      for(const [k,v] of Object.entries(data))await field(k).fill(v)
      await click('#modal-form button[type=submit]')
      await el('#modal-form').waitFor({state:'hidden'})
    }
    const go=async(id,product='studio',more='')=>{
      await p.goto(url+'/?project='+id+(product?'&product='+product:'&view=bom')+more)
      await wait(product?'.desk-root[data-product='+product+']':'#factory .fac-tabs')
    }
    const {openDesk}=await import('./workspace-navigation.mjs')
    const product=async id=>{await openDesk(p,id);await wait('.desk-root[data-product='+id+']')}
    const api=async(path,data)=>{
      const response=await p.request.fetch(url+'/api/projects'+path,{method:data?'POST':'GET',data})
      const r=await response.json()
      assert.ok(response.ok()&&r.ok,r.error)
      return r
    }
    const state=async(id,query='status')=>{
      const a=await api('/'+id+'/active')
      const s=await api('/'+id+'/live',{query,revision:a.revision})
      trace.push({id,revision:a.revision,digest:a.manifest.digest,seq:s.seq,jobs:s.operations?.jobs.map(x=>[x.id,x.phase]),wip:s.wip.length})
      return s
    }
    const capture=async name=>{
      await p.screenshot({path:out+'/ux'+n+'-'+name+'.png'})
    }
    const plan=async(id,job='UX-'+id)=>{
      await role('planner');await action('schedule-job')
      await field('recipe').selectOption(id==='factory'?'法兰-A':'SMT-A')
      await send({job,qty:'10'})
      await wait('tr:has-text("待投放")')
      await role('leader');await action('release-job')
    }
    const release=async()=>{
      await send()
      await el('#desk-view [data-task=ops-task][data-arg=release-job]').waitFor({state:'detached'})
    }
    const factories=['factory','smt']
    if(n===0){
      const inventory=[]
      for(const id of factories){
        const before=await state(id)
        const scan=async scope=>inventory.push({id,scope,buttons:await p.evaluate(()=>
          [...document.querySelectorAll('button,select,a,summary')].filter(e=>e.getClientRects().length&&!e.closest('[inert]'))
            .map(e=>({text:e.innerText.trim().slice(0,54)||e.title||e.id,...e.dataset})))})
        await go(id);await scan('Studio')
        await task('back');await scan('model')
        await product('runtime');await scan('Runtime')
        await product('operations')
        for(const r of await el('#ops-role option').evaluateAll(xs=>xs.map(x=>x.value))){
          await role(r);await wait('.ops-workspace[data-role='+r+']');await scan(r)
        }
        await capture(id)
        assert.equal((await state(id)).seq,before.seq)
        assert.equal((await api('/'+id+'/runs')).runs.length,0)
      }
      assert.equal(inventory.length,22)
      await writeFile(out+'/inventory.json',JSON.stringify(inventory,null,2))
    }
    if(n===1){
      for(const id of factories){
        await go(id,'operations');await act('drill')
        await Promise.all([p.waitForURL(u=>u.searchParams.get('project')!==id),send({name:'演练 '+id})])
        await wait('.drill-back')
        const copy=new URL(p.url()).searchParams.get('project')
        await plan(id);await release()
        const s=await state(copy)
        assert.ok(s.seq>0)
        assert.match(await el('#notice').textContent(),new RegExp('工单已投放.*UX-'+id+'.*#'+s.seq))
        await role('operator')
        await p.setViewportSize({width:1024,height:720})
        await p.route('**/api/**',r=>r.abort())
        await wait('#connection-warning')
        assert.ok(await el('#desk-view [data-task=dispatch-info]').first().isDisabled())
        await capture(id+'-offline')
        await p.unroute('**/api/**')
        await el('#connection-warning').waitFor({state:'hidden'})
        await click('.drill-back');await wait('.ops-workspace')
        assert.equal((await state(id)).seq,0)
        await go(id);await task('mode','sim');await wait('#studio.sim')
        await act('reset');await product('runtime')
        const before=await el('.desk-root').getAttribute('data-seq')
        assert.ok(Number(before)>0)
        await p.reload();await wait('.desk-root[data-mode=sim]')
        assert.equal(await el('.desk-root').getAttribute('data-seq'),before)
        await capture(id);assert.equal((await state(id)).seq,0)
      }
    }
    if(n===2){
      for(const id of factories){
        await go(id)
        assert.equal(await el('#mode-strip [data-arg=live]:visible').count(),0)
        await product('operations');await role('planner')
        await area('quality');await wait('[data-area=quality]')
        await p.goBack()
        await wait('[data-role=planner][data-area=production]')
        assert.equal(await el('[data-task=mode][data-arg=live]:visible').count(),1)
        await capture(id)
        await task('mode','live');await wait('#studio.live:not(:has(.desk-root))')
        await p.waitForURL(/source=live/)
        await p.reload();await wait('#studio.live')
        await product('runtime');await wait('.desk-root[data-seq="0"]')
        assert.equal((await state(id)).seq,0)
      }
    }
    if(n===3){
      const model=JSON.parse(await readFile('adapters/operations.json'))
      for(const role of Object.values(model.roles))for(const key of role.commands)assert.ok(model.actions[key]?.receipt,key)
      for(const id of factories){
        await go(id,'operations');await plan(id)
        assert.equal(await el('[data-command=release-job]:visible').first().getAttribute('data-tone'),'primary')
        await release()
        const s=await state(id)
        await wait('.desk-root[data-seq="'+s.seq+'"]')
        assert.ok((await el('.receipt').innerText()).includes('工单已投放 · UX-'+id))
        await role('inspector');await area('quality')
        await wait('[data-command=recall][data-tone=danger]:visible')
        await task('recall')
        await wait('.modal-actions [data-tone=danger]')
        await capture(id)
        await p.keyboard.press('Escape')
        assert.equal((await state(id)).seq,s.seq)
      }
    }
    if(n===4){
      for(const id of factories){
        await go(id);await wait('.readiness[data-match=true]')
        const before=await api('/'+id+'/active')
        await task('schema')
        const cycle=field('obj-cycle'),pick=field('objectIndex')
        const changed=String(Number(await cycle.inputValue())+2500)
        await cycle.fill(changed)
        await pick.selectOption('1')
        const second=String(Number(await cycle.inputValue())+1000)
        await cycle.fill(second)
        await pick.selectOption('0')
        assert.equal(await cycle.inputValue(),changed)
        p.once('dialog',d=>d.dismiss())
        await p.keyboard.press('Escape')
        assert.equal(await cycle.inputValue(),changed)
        await capture(id+'-edited')
        await send()
        await wait('.readiness[data-match=false]')
        await p.reload();await wait('.readiness[data-match=false]')
        await capture(id)
        await task('schema')
        assert.equal(await cycle.inputValue(),changed)
        await pick.selectOption('1')
        assert.equal(await cycle.inputValue(),second)
        await cycle.fill('-1')
        await pick.selectOption('0')
        assert.equal(await pick.inputValue(),'1')
        p.once('dialog',d=>d.accept())
        await p.keyboard.press('Escape')
        assert.equal(await el('.desk-root [data-task=releases]').count(),1)
        await task('releases');await wait('#baseline-operation:has-text("生产 R1")')
        assert.match(await el('#baseline-operation').innerText(),/节拍.*→.*秒/)
        await p.keyboard.press('Escape')
        assert.equal((await api('/'+id+'/active')).manifest.digest,before.manifest.digest)
        assert.equal((await state(id)).seq,0)
      }
    }
    if(n===5){
      for(const id of factories){
        await go(id,'operations');await plan(id)
        const text=await el('.ops-confirm').innerText()
        assert.match(text,id==='factory'?/钢板下料.*[\s\S]*自动开工/:/锡膏印刷.*[\s\S]*待接单/)
        await capture(id);await release()
        const s=await state(id)
        assert.equal(s.runs[0].state,id==='factory'?'running':'dispatched')
        await role('maintenance')
        await click('.ops-resources summary')
        assert.equal(await el('[data-task=outage]:visible').count(),0)
        await el('#resource-pick').selectOption({index:1})
        await wait('[data-task=outage]:visible')
        assert.equal((await state(id)).seq,s.seq)
      }
      const fixture=name=>readFile('tests/fixtures/operations/'+name+'.scm','utf8')
      const {id}=await api('',{name:'岗位交接',source:await fixture('cell'),selected:'shift',
        cases:[{id:'shift',title:'试验',scenario:await fixture('shift')}]})
      await go(id,'operations','&area=inventory')
      await action('count-stock');await send({qty:'11'});await action('reconcile')
      assert.match(await el('.ops-confirm').innerText(),/账面 12 → 实盘 11.*差异 -1/)
      await send({reason:'复点短少一件'})
      await area('maintenance');await action('open-repair')
      await send({order:'R-UI',reason:'检查'});await action('start-repair');await send()
      await action('finish-repair');await send({proof:'完修单-123'})
      await wait('tr:has-text("待验收")');await role('inspector');await action('verify-repair')
      assert.match(await el('.ops-confirm').innerText(),/完修单-123/)
      assert.equal(await field('result').inputValue(),'')
      await field('result').selectOption('pass');await send({reason:'合格'})
      await wait('tr:has-text("验收通过")')
      await area('production');await role('leader');await action('release-job')
      for(const job of ['J2','J1']){
        await field('job').selectOption(job)
        assert.match(await el('.ops-confirm').innerText(),new RegExp(job))
      }
      await send();await role('operator');await task('dispatch-info');await send()
      await area('quality');await role('inspector')
      await wait('[data-task=dispatch-info]:has-text("登记实测")')
      await task('dispatch-info');await send({reading:'10001'})
      await wait('[data-task=dispatch-info]:has-text("提交处置")')
      await task('dispatch-info');await send({reason:'尺寸合格'})
      await wait('td:has-text("放行")')
      const s=await state(id)
      assert.equal(s.operations.repairs[0].phase,'closed')
      assert.equal(s.operations.counts[0].phase,'adjusted')
      assert.equal(s.operations.jobs.find(x=>x.id==='J1').phase,'completed')
      await product('runtime');await wait('.job-history[data-job=J1]:has-text("10001")')
      const hist=await el('.job-history').innerText()
      assert.ok(hist.includes(s.operations.measurements[0].spec)&&hist.includes('E2')&&!hist.includes('undefined'))
      await capture('quality')
    }
    if(n===6){
      for(const id of factories){
        await go(id,'operations');await plan(id);await release()
        await role('operator')
        const s=await state(id),token=s.runs[0].token
        await task('dispatch-info',token)
        if(id==='factory'){
          await capture(id)
          await p.keyboard.press('Escape')
          assert.equal((await state(id)).seq,s.seq)
          continue
        }
        await wait('#problem:has-text("已到期")')
        assert.equal(await el('#modal-form [type=submit]').isDisabled(),true)
        await p.keyboard.press('Escape')
        assert.equal(await el('[data-task=dispatch-info][data-arg="'+token+'"]').count(),0)
        assert.equal((await state(id)).seq,s.seq)
        await capture(id+'-expired')
        await task('clock',token);await send()
        await click('[data-ops-role=planner][data-focus-token="'+token+'"]')
        await wait('[data-task=dispatch-info][data-arg="'+token+'"]')
        const now=await state(id)
        assert.ok(now.seq>s.seq)
        assert.equal(now.runs.find(x=>x.token===token).state,'unknown')
        await task('dispatch-info',token)
        await wait('#modal-form:has-text("核实")')
        await capture(id)
        assert.equal((await state(id)).seq,now.seq)
      }
    }
    if(n===7){
      for(const id of factories){
        const base=await api('/'+id+'/workspace')
        const runs=async()=>(await api('/'+id+'/runs')).runs
        await go(id);await task('mode','sim');await wait('#studio.sim #factory-progress')
        await act('reset')
        const pos=async()=>Number(await el('#scrub').inputValue())
        const assertFrame=async()=>{
          const t=await pos(),f=base.frames.filter(x=>x.time_ms<=t).at(-1)
          await wait('.space-gpu canvas[data-seq="'+(f?.seq||0)+'"]')
          assert.ok((await el('#frame-info').textContent()).includes('#'+(f?.seq||0)))
          return f?.seq||0
        }
        assert.equal(await pos(),0);await assertFrame()
        await act('fac-page','operations');await wait('.period-note')
        assert.match(await el('.period-note').innerText(),new RegExp('期末 .*#'+base.status.seq))
        await capture(id+'-period')
        await act('fac-page','board')
        assert.equal(await pos(),0)
        await click('#sim-marks button:has-text("首件入库")')
        const first=await assertFrame()
        assert.ok(first>0&&first<base.status.seq)
        await act('tab','orders');await wait('#table:has-text("回放时点实收")')
        await act('fold')
        await act('end');assert.equal(await assertFrame(),base.status.seq)
        await act('compare-scenes');await wait('#experiment-verdict')
        await wait('#experiment-input');await wait('#experiment-difference')
        await p.keyboard.press('Escape')
        assert.equal((await runs()).length,0)
        await act('reset');await click('button[data-lod="2"]')
        const machine=id==='factory'?'SAW-1':'PRINT-1'
        await el('#lod-machine').selectOption(machine)
        await wait('.space-gpu canvas[data-subject="'+machine+'"][data-asset=ready]')
        for(const width of [1366,1024]){
          await p.setViewportSize({width,height:768})
          await click('[data-view=wide]');await wait('.wide-scene')
          await p.waitForFunction(()=>{const b=document.querySelector('.space-gpu canvas').getBoundingClientRect()
            return b.width*b.height>innerWidth*innerHeight/2})
          await act('watch')
          await p.waitForFunction(()=>document.querySelector('#rate').value==='1'&&document.querySelector('.space-gpu canvas').dataset.active==='true')
          await act('play')
          const paused=await pos()
          await act('previous');assert.ok(await pos()<=paused)
          await capture(id+'-'+width)
          await click('[data-view=wide]')
          assert.equal(await el('#lod-machine').inputValue(),machine)
        }
        await p.setViewportSize({width:1366,height:768})
        await act('primary');await wait('#status:has-text("仿真记录")')
        await act('end')
        const saved=await runs()
        assert.equal(saved.length,1)
        await p.waitForURL(u=>u.searchParams.get('record')===saved[0].id&&Number(u.searchParams.get('at'))===base.status.time_ms)
        await p.reload()
        await wait('#studio.history #factory-progress')
        await p.waitForFunction(t=>Number(document.querySelector('#scrub').value)===t,base.status.time_ms)
        assert.equal(await assertFrame(),base.status.seq)
        assert.equal((await runs()).length,1)
        assert.equal((await state(id)).seq,0)
      }
    }
    if(n===8){
      for(const id of factories){
        await go(id,'operations','&role=manager')
        await wait('.delivery:has-text("暂无有效原单")')
        await plan(id);await p.keyboard.press('Escape')
        await role('manager')
        const s=await state(id)
        assert.equal(s.operations.delivery.waiting,1)
        assert.equal(s.operations.delivery.commitments,1)
        assert.equal(s.operations.delivery.covered,0)
        await wait('.delivery:has-text("待投放工单")')
        assert.equal(await el('.desk-root table,.desk-root [data-task=ops-task],.read-job').count(),0)
        assert.ok(!(await el('.ops-content').innerText()).includes('UX-'+id))
        const model=JSON.parse(await readFile('adapters/operations.json'))
        const metrics=Object.entries(model.areas).flatMap(([key,area])=>Object.keys(area.indicators).map(i=>s.operations.indicators[key][i]))
        assert.deepEqual((await el('.desk-stats b').allTextContents()).map(Number),metrics)
        await capture(id)
        await role('supervisor')
        await click('.read-job')
        await wait('.job-history[data-job="UX-'+id+'"]')
        assert.equal((await state(id)).seq,s.seq)
      }
    }
    if(n===9){
      for(const id of factories){
        const idPath='/'+id
        const original=await state(id)
        const width=id==='factory'?1366:1024
        await p.setViewportSize({width,height:768})
        await go(id,'operations')
        await role('planner');await action('schedule-job')
        await field('recipe').selectOption(id==='factory'?'法兰-A':'SMT-A')
        let lost=false
        const commands=[]
        await p.route('**/api/projects/*/live',async route=>{
          const body=route.request().postDataJSON()
          if(body.command?.[0]==='schedule-job'){
            commands.push(body.id)
            if(!lost){
              lost=true
              const response=await route.fetch()
              assert.equal((await response.json()).ok,true)
              return route.abort('connectionreset')
            }
          }
          await route.continue()
        })
        await field('job').fill('RETRY-'+id)
        await click('#modal-form button[type=submit]')
        await wait('#clear-intent')
        const written=await state(id)
        assert.ok(written.seq>original.seq)
        await send();await wait('.receipt:has-text("原请求回执")')
        assert.equal(commands.length,2);assert.equal(commands[0],commands[1])
        await p.unroute('**/api/projects/*/live')
        const s=await state(id)
        assert.equal(s.seq,written.seq);assert.equal(s.operations.jobs.length,1)
        await product('runtime')
        await task('mode','history');await act('archive',1)
        await wait('#studio.history')
        await product('runtime')
        await wait('.desk-root[data-mode=history]')
        const copy=p.url()
        assert.equal(new URL(copy).searchParams.get('source'),'archive')
        await p.reload();await wait('.desk-root[data-mode=history]')
        assert.equal(Number(await el('.desk-root').getAttribute('data-seq')),s.seq)
        await capture(id+'-archive')
        await go(id);await task('mode','sim')
        await wait('#studio.sim #factory-progress');await act('end')
        await product('runtime');await wait('#trace-job')
        const endSeq=Number(await el('.desk-root').getAttribute('data-seq'))
        assert.ok(endSeq>s.seq)
        await click('#trace-job')
        await wait('#fac-query');await wait('[data-batch="0"]')
        const filter=await el('#fac-query').inputValue()
        assert.ok(filter.length)
        await el('[data-batch]').last().click()
        const batch=await el('[data-batch].selected').textContent()
        await act('assembly');await p.goBack();await wait('#fac-query')
        assert.equal(await el('#fac-query').inputValue(),filter)
        assert.equal(await el('[data-batch].selected').textContent(),batch)
        await capture(id+'-trace')
        assert.equal((await state(id)).seq,s.seq)
        assert.equal((await api(idPath+'/runs')).runs.length,0)
      }
    }
    // UX-STAGES
    assert.deepEqual(errors,[])
    await writeFile(out+'/ux'+n+'.json',JSON.stringify({stage:n,passed:true,trace},null,2))
    console.log('UX'+n+' passed',trace.map(t=>t.id.slice(0,7)+'#'+t.seq).join(' '))
  } catch(e){
    if(p&&!p.isClosed()){
      console.error((await p.locator('body').innerText()).slice(-530))
      await p.screenshot({path:out+'/ux'+n+'-failure.png'})
    }
    throw e
  } finally{
    await browser?.close()
    lines.close()
    if(server.exitCode===null&&server.signalCode===null){
      const done=once(server,'exit')
      server.kill()
      const fallback=setTimeout(()=>server.kill('SIGKILL'),2500)
      await done
      clearTimeout(fallback)
    }
    await rm(site,{recursive:true,force:true})
  }
}
