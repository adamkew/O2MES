import assert from 'node:assert/strict'

// Invoke with the isolated Studio page from model-workbench.mjs. No sample
// plan is supplied by the UI and no request should reach the live writer.
export async function checkPlanning(page,root){
  const el=s=>page.locator(s),tab=k=>el(`[data-tab-name=${k}]`).click()
  const plan=k=>el(`[data-plan=${k}]`),field=k=>el(`.pl-editor [name=${k}]`)
  const ready=()=>el('.wb-plan[aria-busy=false]').waitFor()
  const writes=[]
  const observe=r=>{if(r.method()==='POST'&&/\/(live|release|draft|simulate)$/.test(r.url()))writes.push(r.url())}
  page.on('request',observe)
  await page.goto(root+'/?project=factory&panel=plan');await ready()
  assert.deepEqual(await el('.wb-tabs button').allTextContents(),['制造工程','生产计划','制造执行','制造分析','制造推演'])
  assert.equal(await el('[data-pick=time]').count(),0)
  await el('[data-title]').fill('独立接单试验');await plan('new').click()
  await field('id').fill('WB-01');await field('part').selectOption('TA-001')
  assert.equal(await field('recipe').inputValue(),'')
  await field('recipe').selectOption('总装-A');await field('qty').fill('8');await field('due').fill('86400000')
  await tab('roles');await tab('runtime');await tab('plan');await ready()
  assert.equal(await field('id').inputValue(),'WB-01')
  await el('.pl-editor button[type=submit]').click();await ready()
  await plan('trial').click();await el('[data-tab-name=plan-return]').waitFor()
  assert.match(await el('.wb-report').innerText(),/intake-0/)
  assert.equal(await el('[data-tab-name=trial]').getAttribute('aria-pressed'),'true')
  await tab('plan-return');await ready()
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.plan),'receipt')
  // The write committed, but the client did not receive the result.
  await page.route('**/plans/save',async route=>{await route.fetch();await route.abort()},{times:1})
  await plan('save').click();await ready();assert.ok(await plan('save').isDisabled())
  await plan('resolve').click();await ready()
  const ticket=await el('[data-archive]').inputValue();assert.ok(ticket)
  await page.reload();await ready();await el('[data-archive]').selectOption(ticket);await ready()
  assert.match(await el('.wb-plan').innerText(),/总装-A/)
  assert.equal(await plan('edit').count(),0)
  const job={id:'P-1',part:'TA-001',unit:'套',schedule:'ERP',recipe:'总装-A',qty:10,priority:1,earliest:0,due:35}
  const slot={id:'external',job:'P-1',recipe:'总装-A',step:'清洗',asset:'WASH-1',frozen:true,start:10,end:50}
  const input={project:'factory',generation:Number(await el('.wb-host').getAttribute('data-generation')),title:'外部安排',jobs:[job],windows:[slot]}
  await el('[data-file]').setInputFiles({name:'plan.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))})
  await ready();await plan('windows').click()
  assert.match(await el('.wb-plan').innerText(),/窗口晚于交期/)
  const bar=el('.chart [data-slot="0"]')
  assert.match(await bar.getAttribute('aria-label'),/清洗.*WASH-1.*10 – 50 ms.*冻结.*窗口晚于交期/)
  await el('[data-group="1"]').click();assert.equal(await el('.track>b').innerText(),'P-1')
  await el('[data-group="0"]').click();assert.equal(await el('.track>b').innerText(),'WASH-1')
  await bar.click();assert.equal(await bar.getAttribute('aria-pressed'),'true')
  assert.ok(await plan('trial').isDisabled());assert.equal(await plan('edit').count(),0)
  await plan('save').click();await ready();assert.match(await el('.wb-plan').innerText(),/已存方案/)
  await plan('jobs').click();await el('[data-compare]').selectOption(ticket);await ready()
  assert.match(await el('.pl-main').innerText(),/WB-01/)
  assert.match(await el('.pl-main').innerText(),/P-1/)
  assert.ok(await plan('trial').isDisabled())
  page.off('request',observe);assert.deepEqual(writes,[])
}
