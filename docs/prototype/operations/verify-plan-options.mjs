import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

export async function verifyPlanOptions({p,click,pick,by,check,close,fill,submit,tab,shot}){
  const select=(field,v)=>p.selectOption(`[name=${field}]`,v)
  const field=k=>p.locator(`dialog [name=${k}]`)
  const get=async el=>{
    const event=p.waitForEvent('download');await el.click()
    return JSON.parse(await readFile(await (await event).path(),'utf8'))
  }
  const confirm=p.locator('dialog .plan-choice button.primary')
  const original=await get(by('export'))
  await click('locateOp',10);await click('validate');await click('clone');await select('assumption','设备停机');await select('asset','M43')
  await fill('start','14:30');await fill('end','15:15');await submit();await click('respond');await select('skill','试车');await fill('count','1');await fill('start','2026-06-03T16:00');await fill('end','2026-06-03T18:00');await submit()
  const pair=await get(by('exportScene'));assert.equal(pair.stop.asset,'M43');assert.equal(pair.response.condition.skill,'试车');assert.equal(pair.plan.jobs.length,3)
  await tab(2);await check('.sim-diff','加班应对');await check('.report-jobs','30 分钟');await shot('jointRisk')
  await click('reportOrder',1);await pick('reportScope','');await click('reportWindow',9);await click('page','engineering');await click('page','simulate');assert.equal(await by('windowBar',9).getAttribute('aria-pressed'),'true');await click('reportBack');assert.equal(await p.evaluate(()=>document.activeElement.dataset.id),'9')
  await click('takeMeasure');await check('dialog','M43');assert.ok(!(await field('measure').inputValue()).includes('M43'));await fill('optionName','原安排');await submit();await check('dialog [role=alert]','不重复');await fill('optionName','延长试车班次');await fill('requires','待批准班次与设备使用时间');await shot('takeMeasure');await submit()
  assert.equal(await by('op',10).getAttribute('aria-pressed'),'true');await check('.option-bar','试车');await tab(0);await click('optionCompare');await check('.option-diff','M43');await shot('optionCompare');await close()
  const candidate=await get(by('export'));assert.deepEqual(candidate.jobs,original.jobs);assert.deepEqual(candidate.windows,original.windows);assert.equal(candidate.proposal.origin.scene.riskInput.stop.asset,'M43');assert.equal(candidate.proposal.origin.scene.validation,'not-run')
  await click('optionScope');assert.ok(await confirm.isDisabled());await field('orders').nth(1).focus();await p.keyboard.press('Space');await check('.scope-check','范围内原冲突');await check('.scope-check','M43');await submit();assert.equal(await p.evaluate(()=>document.activeElement.name),'reason');await fill('reason','仅提请核查紧急单与共享资源');await shot('optionScope');await submit();await click('optionDrafts')
  const result=await get(confirm);assert.deepEqual(result.scope.selected,['WO-062']);assert.equal(result.scope.windows.length,4);assert.equal(result.scope.windows.filter(w=>w.frozen).length,1);assert.ok(result.scope.sharedMaterials.includes('G2'));assert.equal(result.submitted,false);assert.equal(result.referencePlan.proposal.name,'延长试车班次');await close()
  await pick('planOption','0');assert.deepEqual(await get(by('export')),original);await click('optionNew');await fill('optionName','申请配套班次');await fill('measure','同时延长设备开放');await fill('requires','设备和人员到位');await submit();await click('optionCompare');await select('right','1');await submit();assert.equal(await p.inputValue('[data-field=planOption]'),'1');await shot('planChoice')
  await click('copy');await fill('id','LOCAL-NEW');await submit();await click('optionDrafts');await check('dialog','旧修订');assert.ok(await confirm.isDisabled());await close();await click('optionCompare');await select('right','1');assert.ok(await confirm.isDisabled());await select('right','3');await check('dialog','LOCAL-NEW');await close()
  await click('page','simulate');await tab(2);await check('main','不能带回旧措施');assert.equal(await by('takeMeasure').count(),0)
  await click('page','plan');await pick('plant','E');assert.equal(await by('optionNew').count(),0);await click('from','CTRL-1');await select('recipe','BOX-C');await fill('id','T-A');await fill('qty','6');await fill('start','2026-06-03T08:00');await fill('end','2026-06-03T18:00');await submit();await click('validate');await click('back');await click('edit');await fill('end','2026-06-03T15:00');await submit();await click('validate');await tab(2);await pick('baseline','3');await check('.option-diff','18:00');await check('.option-diff','15:00');assert.equal(await by('reportTopic').count(),0);await shot('revisionChanges')
  await click('back');const base=await get(by('export'))
  await click('optionNew');await fill('optionName','对照装配工艺');await select('method0','BOX-A');await fill('measure','改用 BOX-A');await fill('requires','确认板件来源与适用性');await shot('optionMethod');await submit()
  await check('aside','BOX-A');await click('optionCompare');await check('.option-result','T-A　主工艺');await close()
  const alt=await get(by('export'));assert.equal(alt.revision,base.revision);assert.equal(alt.jobs[0].recipe,'BOX-A');assert.equal(base.jobs[0].recipe,'BOX-C')
  await click('edit');assert.equal(await field('recipe').inputValue(),'BOX-C');await close();await click('validate');await check('.setup','BOX-A');await click('back')
  await pick('planOption',await p.locator('[data-field=planOption] option').first().getAttribute('value'));assert.deepEqual(await get(by('export')),base)
  await p.reload();await pick('plant','D')
}
