import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

export async function verifyScenarioInput({p,url,width,click,by,tab,fill,check,submit,close,shot}){
  const select=(name,value)=>p.selectOption(`dialog [name=${name}]`,value)
  const value=name=>p.inputValue(`dialog [name=${name}]`)
  const download=async()=>{
    const file=p.waitForEvent('download');await click('exportScene')
    return JSON.parse(await readFile(await (await file).path(),'utf8'))
  }
  const snap=async name=>{
    await shot(name)
    const overflow=await p.evaluate(()=>[...document.querySelectorAll('dialog[open],#scenarioForm,.setup-check,.setup-list,.setup-fields,.setup-submit,.setup-issue')].filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.className))
    assert.deepEqual(overflow,[],`${width} ${name}`)
  }
  await p.goto('about:blank');await p.goto(url+'#simulate');await click('fromBase','plan');await fill('name','按原计划');await submit()
  await check('.setup-check','现场截面未连接');await check('.setup-check','2 个冻结');await check('.setup-issues','晚于交期 13:00');await snap('scenarioBaseline')
  await by('setupWindow',10).focus();await p.keyboard.press('Enter');await check('aside','WO-062');assert.equal(await by('windowBar',10).getAttribute('aria-pressed'),'true');await tab(0)
  await click('clone');assert.equal(await p.locator('[name=base]').count(),0);await select('assumption','缺料');await select('material','G2');await fill('qty','2');await select('material','BR3');assert.equal(await value('qty'),'');await check('[data-quantity]','套');await select('material','G2');assert.equal(await value('qty'),'2');await fill('start','2026-06-03T08:00');await fill('end','2026-06-03T07:30');await submit();await check('dialog [role=alert]','晚于');assert.equal(await value('qty'),'2');await fill('end','2026-06-03T11:00');await fill('details','仅假设短缺，不扣库存');await snap('scenarioShortage');await submit()
  await check('.setup-links','WO-061、WO-062');assert.ok(!(await p.innerText('.setup-links')).includes('WO-063'));await snap('scenarioMaterial')
  const shortage=await download();assert.deepEqual(shortage.condition,{material:'G2',qty:2,unit:'件',start:'2026-06-03T08:00',end:'2026-06-03T11:00'})
  await tab(2);await check('.sim-diff','G2');await check('.sim-diff','预计补料');await tab(0)
  await click('clone');assert.equal(await value('material'),'G2');await select('assumption','人员缺勤');assert.equal(await value('details'),'');await select('skill','质检');await fill('count','1');await fill('start','2026-06-03T08:15');await fill('end','2026-06-03T16:15')
  await select('assumption','缺料');assert.equal(await value('material'),'G2');assert.equal(await value('details'),'仅假设短缺，不扣库存');await select('assumption','人员缺勤');assert.equal(await value('skill'),'质检');await submit()
  await check('.setup-check','质检');await check('.setup-links','原计划技能要求');const absence=await download();assert.equal(absence.condition.count,1);assert.ok(!absence.condition.material);assert.deepEqual(absence.plan,shortage.plan)
  await click('newScenario');await select('assumption','加班');await select('skill','装配');await fill('count','2');await fill('start','2026-06-03T22:30');await fill('end','2026-06-04T01:00');await fill('details','非批准日历')
  await select('base','0');assert.equal(await value('assumption'),'保持原条件');assert.equal(await value('details'),'');await fill('anchor','49');await submit();await check('[role=alert]','本档案');await fill('anchor','#42')
  await select('base','plan');assert.equal(await value('count'),'2');assert.equal(await value('details'),'非批准日历');await select('base','0');assert.equal(await value('anchor'),'#42');await submit();await check('.setup-check','存档模型 v3');await click('runTab');await check('.frame-label','#42 – #42');await check('.request-log','10008');await tab(0)
  const archive=await download();assert.equal(archive.boundary,48);assert.equal(archive.condition,null);assert.ok(!archive.plan&&!archive.anchor&&!archive.frame&&!archive.details)
  await click('newScenario');await select('assumption','加班');await select('skill','装配');await fill('count','2');await fill('start','2026-06-03T22:30');await fill('end','2026-06-04T01:00');await submit();await check('.setup-check','2026-06-04 01:00')
  await click('clone');await select('assumption','到货延期');await select('material','BR3');await fill('qty','5');await fill('start','2026-06-03T10:00');await fill('end','2026-06-03T12:00');await submit();await check('.setup-check','5 套');await check('.setup-check','推迟至')
  await click('newScenario');const source=async text=>select('base',await p.locator('select[name=base] option').filter({hasText:text}).first().getAttribute('value'))
  await source('精密滚动轴承厂');await check('.setup-preview','教学模型 v2');await check('.setup-preview','0 张工单')
  await source('电子控制器厂');await select('assumption','插单');await select('sku','CTRL-1');await fill('qty','4');await select('priority','紧急');await fill('start','2026-06-03T08:00');await fill('end','2026-06-03T15:00');await submit();await check('[role=alert]','主工艺');await select('recipe','BOX-C');await snap('scenarioInsert');await submit()
  await check('.setup-check','BOX-C');await check('article','没有工单输入');await check('.setup-links','新增需求');assert.ok(!(await p.innerText('article')).includes('原计划已变化'))
  const insert=await download();assert.equal(insert.condition.recipe,'BOX-C');assert.equal(insert.condition.unit,'台');assert.equal(insert.condition.qty,4);assert.deepEqual(insert.plan.jobs,[]);assert.deepEqual(insert.plan.windows,[]);assert.equal(insert.plan.source,'smt/electronics.scm')
  await click('clone');assert.equal(await value('recipe'),'BOX-C');await close();await tab(2);await check('.sim-diff','BOX-C');await check('article','插单需求另列');await tab(0)
  await click('newScenario');await select('assumption','设备停机');await fill('day','2026-06-04');await fill('details','停机核对');await submit();await check('[role=alert]','对象');await select('asset','M43');assert.equal(await value('day'),'2026-06-04');await fill('start','09:00');await fill('end','10:00');await submit();await click('runTab');await check('main','未提供该设备当天的排程窗口');await tab(0)
  await click('scene',0);await check('.setup-check','12 个窗口');const initial=await download();assert.equal(initial.assumption,'保持原条件');assert.deepEqual(initial.plan,shortage.plan)
  await click('page','plan');await check('article','WO-062');assert.equal(await p.inputValue('[data-field=plant]'),'D')
}
