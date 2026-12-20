// Drive the same history picker an operator uses. Verify the rendered
// evidence against the dispatched events, independently of status.verification.
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'

async function openArchive(page,origin,project,source,{id,scenario}){
  const resp=await page.request.post(origin+'/api/projects/'+project+'/simulate',
    {data:{source,scenario,selected:id}})
  const run=await resp.json()
  assert.ok(run.ok,run.error)
  await page.goto(origin+'/?project='+project+'&view=bom')
  await page.locator('#studio[data-family=factory] .fac-tabs').waitFor()
  await page.locator('[data-act=mode][data-arg=history]').click()
  await page.locator('.run[data-arg="'+run.id+'"]').click()
  await page.locator('#studio.history .fac-tabs').waitFor()
  return run
}

// Validate the archived UI against the original simulation, not the replay's
// own totals. Rebuild physical quantities independently from owner slices.
async function checkModules(page,id,run){
  const status=run.status,o=status.operations
  const mom=page.locator('#fac-view .mom')
  await page.locator('[data-act=fac-page][data-arg=operations]').click()
  const rows=async (area,title)=>{
    await mom.locator(`[data-act=mom-area][data-arg="${area}"]`).click()
    const table=mom.locator(`article:has(h3:has-text("${title}"))`)
    await table.waitFor()
    assert.equal(await mom.locator('[data-act=ops-task]').count(),0,id+' read-only history')
    return table.locator('tbody tr').evaluateAll(list=>list.map(row=>Array.from(row.cells,x=>x.textContent)))
  }
  const jobs=await rows('production','生产工单')
  assert.deepEqual(jobs.map(row=>[row[0],+row[4],+row[6]]),o.jobs.map(j=>[j.id,j.good,j.uncovered_qty]),id)
  const qa=await rows('quality','质量检验')
  assert.equal(qa.length,o.measurements.length,id)
  assert.equal(qa.filter(row=>row[7]==='超差').length,o.measurements.filter(m=>!m.pass).length,id)
  const contents=await rows('inventory','实物批库存')
  const totals=new Map()
  for(const b of status.stock)totals.set(b.lot,(totals.get(b.lot)||0)+b.qty)
  assert.equal(contents.length,totals.size,id)
  assert.deepEqual(new Map(contents.map(row=>[row[0],Number.parseInt(row[3],10)])),totals,id)
  const repairs=await rows('maintenance','设备维修')
  assert.deepEqual(repairs.map(row=>row[0]),o.repairs.map(t=>t.id),id)
  const resources=await rows('resources','资源能力')
  assert.equal(resources.length,o.capabilities.length,id)
  return {id,events:run.events.length,jobs:jobs.length,readings:qa.length,physicalLots:contents.length,
    repairs:repairs.length,resources:resources.length}
}


export async function checkHistory(page,origin,reference) {
  const {source,project:{cases}}=reference
  assert.deepEqual(cases.map(c=>c.id),[
    ...Array.from({length:20},(_,i)=>'S'+String(i+1).padStart(2,'0')),'P19','P20','P21','P22','O01'
  ])
  const reports=[]
  let checked=0
  for(const item of cases) {
    const {id}=item
    const run=await openArchive(page,origin,'factory',source,item)
    const drill=run.events.filter(({event:e})=>e[0]==='dispatched'&&e[10]==='法兰-A'&&e[3]==='钻孔')
    await page.locator('#studio.history [data-act=fac-page][data-arg=semantics]').click()
    await page.locator('#sem-evidence').waitFor()
    const rows=page.locator('#sem-evidence tbody tr')
    assert.equal(await rows.count(),drill.length,id)
    for(const [i,{seq,event:e}] of drill.entries()) {
      const cells=await rows.nth(i).locator('td').allTextContents()
      assert.deepEqual([cells[0],...cells.slice(2)],['#'+seq,e[1],e[4],e[7],String(e[2])],id)
      checked++
    }
    if(drill.length) {
      await rows.first().locator('button').click()
      await page.locator('#sem-evidence tbody tr.current').first().waitFor()
      assert.equal(+await page.locator('#scrub').inputValue(),drill[0].time_ms,id)
    }
    if(id==='S04') {
      await page.locator('[data-act=view-evidence]').click()
      await page.locator('#notice').waitFor({state:'hidden'})
      await page.screenshot({path:'test-results/factory-replay.png'})
    }
    reports.push(await checkModules(page,id,run))
  }
  console.log('Chrome: '+cases.length+' archived factory scenarios, '+checked+' drilling dispatches verified')
  const smt=await (await page.request.get(origin+'/api/projects/smt/workspace')).json()
  assert.deepEqual(smt.project.cases.map(c=>c.id),Array.from({length:13},(_,i)=>'E'+String(i+1).padStart(2,'0')))
  for(const item of smt.project.cases){
    const run=await openArchive(page,origin,'smt',smt.source,item)
    reports.push(await checkModules(page,item.id,run))
  }
  await writeFile('test-results/mom-replay.json',JSON.stringify(reports,null,2)+'\n')
  console.log('Chrome: '+reports.length+' archives verified across production, quality, inventory, maintenance and resources')
}
