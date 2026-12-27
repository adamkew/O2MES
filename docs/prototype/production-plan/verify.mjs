import {chromium} from 'playwright-core'
import {mkdtemp, readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const dir=await mkdtemp(join(tmpdir(),'o2-plan-'))
console.log(dir)
const url=new URL('index.html',import.meta.url)
const b=await chromium.launch({channel:'chrome'})
const issues=[]
async function page(width,height){
  const p=await b.newPage({viewport:{width,height},offline:true,reducedMotion:'reduce'})
  p.setDefaultTimeout(3500)
  p.on('request',r=>{if(r.url()!==url.href)issues.push(r.url())})
  p.on('pageerror',e=>issues.push(e.message))
  await p.goto(url.href)
  return p
}
const shot=async(p,name)=>{
  await p.evaluate(()=>document.fonts.ready)
  const wide=await p.evaluate(()=>[...document.querySelectorAll('body,header,.toolbar,main,article,aside,dialog[open],.spread,.axis')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+1).map(el=>el.tagName+el.className))
  assert.deepEqual(wide,[],name+': '+wide)
  await p.screenshot({path:join(dir,name+'.png')})
}
function drive(p){
  const by=(go,id)=>p.locator(`[data-go="${go}"]${id!=null?`[data-id="${id}"]`:''}`)
  const click=(go,id)=>by(go,id).first().click()
  const pick=(field,v)=>p.locator(`[data-field="${field}"]`).selectOption(v)
  const check=async(sel,text)=>assert.ok((await p.locator(sel).first().innerText()).includes(text),sel+': '+text)
  const save=()=>p.locator('form button.primary').click()
  return {by,click,pick,check,save}
}
try{
  const p=await page(1440,900),{by,click,pick,check,save}=drive(p)
  await shot(p,'demand-1440');await check('aside','最多齐套 4 台')
  await click('part','1');await check('aside','每套输出轴系用 2 套')
  await click('route');await check('dialog','未提供');await p.keyboard.press('Escape');assert.ok(await by('route').evaluate(e=>e===document.activeElement))
  await click('filter','risk');await click('resource','2');await click('related','D-F');await check('#hidden-note','保留原选 D-F');await check('aside','法兰减速机');await check('[data-go=resource][aria-pressed=true]','试车台')
  await click('deadline','D-H');assert.equal(await p.locator('[data-order]').count(),1)
  await p.fill('[data-field=term]','不存在');await check('#results','没有匹配');await click('reset')
  await by('new').focus();await p.keyboard.press('Enter');await shot(p,'edit')
  await p.fill('input[name=name]','  ');await save();await check('dialog','请填写')
  await p.fill('input[name=name]','首批方案');await p.fill('textarea','保留首批 <G2> & 复核')
  for(const box of await p.locator('[name=ids]').all())await box.uncheck()
  await save();await check('dialog','请至少');assert.equal(await p.inputValue('textarea'),'保留首批 <G2> & 复核')
  await p.check('[value="D-H"]');await save();await check('main','需求范围不同');await check('main','仍须核对资源争用')
  await click('group','resource');await check('.resource-table tr:nth-child(3) td:last-child','D-F');await shot(p,'subset')
  await click('edit');await p.check('[value="D-F"]');await p.keyboard.press('Escape');await check('main','需求范围不同')
  await click('edit');await p.check('[value="D-F"]');await save();await check('main','未提供双方完整履约记录')
  await click('review');await check('dialog','首批方案');await p.keyboard.press('Escape');assert.ok(await by('review').evaluate(el=>el===document.activeElement))
  await pick('snapshot','D2');await check('main','基准已变化');await check('main','最多齐套 4 台');await check('main','最多齐套 7 台');await shot(p,'changed')
  await click('evidence','D-H');await check('dialog','3 件在外');await p.keyboard.press('Escape')
  await click('new');await p.fill('input[name=name]','首批方案');await save();await check('dialog','不重复');await p.fill('input[name=name]','第二批方案');await save()
  await pick('candidate','1');await check('main','基准已变化')
  const ready=p.waitForEvent('download');await click('download');const file=await ready
  const proposal=JSON.parse(await readFile(await file.path(),'utf8'))
  assert.equal(proposal.status,'local-unverified');assert.equal(proposal.baseline.id,'D1');assert.equal(proposal.candidate.note,'保留首批 <G2> & 复核');assert.deepEqual(proposal.candidate.requests.map(o=>o.id),['D-H','D-F'])
  await click('return');await check('aside','最多齐套 7 台');await check('aside','仍隔离 1 件')
  console.log('D · constraint drill-down, filtered selection, rejected edits, cancellation, stale snapshot, original export')
  await pick('plant','A');await check('aside','1,080 粒');await click('deadline','A-L');await check('aside','同炉资格');await click('page','compare');await check('main','尚未建立候选')
  await pick('plant','B');await check('aside','P04');await pick('snapshot','B2');await check('aside','余 3 块')
  await pick('plant','C');await click('order','C-P');await click('resource','3');assert.equal(await p.locator('[data-go=related]').count(),1);await check('aside','换模后需要新首件')
  await click('new');await save();await click('group','resource');await check('.resource-table','支路夹具');await click('return');await check('aside','支路作业');assert.equal(await p.evaluate(()=>document.activeElement.dataset.go),'new')
  await pick('plant','E');await check('main','缺 2 颗');await check('article','未提供班次映射');assert.equal(await p.locator('.axis').count(),0)
  await pick('plant','D');await check('aside','最多齐套 7 台');await click('page','compare');await check('main','基准已变化');await check('main','保留首批 <G2> & 复核')
  await p.reload();await check('footer','候选 0 份');await p.close()
  console.log('A/B/D/C/E · independent inputs, referenced resources, unprovided shift data, isolated candidates')
  for(const [width,height] of [[1280,800],[390,844]]){
    const p=await page(width,height),{click,pick,check,save}=drive(p)
    assert.equal(await p.isVisible('[data-field=snapshot]'),true)
    await shot(p,'demand-'+width);await pick('snapshot','D2');await click('order','D-H');await check('aside','最多齐套 7 台');await shot(p,'detail-'+width)
    if(width===390){
      await click('back-detail');await p.locator('article').evaluate(e=>e.scrollTop=e.scrollHeight);const y=await p.locator('article').evaluate(e=>e.scrollTop)
      await click('part','3');await check('aside','不在成品层重复累计')
      await click('page','compare');await check('[data-go=return]','返回依据');await click('return');assert.ok(await p.isVisible('aside'));await check('aside','不在成品层重复累计')
      await click('back-detail');assert.equal(await p.locator('article').evaluate(e=>e.scrollTop),y)
      assert.equal(await p.evaluate(()=>document.activeElement.dataset.id),'3')
    }
    for(const id of ['A','B','D','C','E']){await pick('plant',id);await shot(p,id+'-'+width)}
    await pick('plant','C');await click('new');await shot(p,'form-'+width);await save();await shot(p,'compare-'+width)
    await click('review');await shot(p,'review-'+width);await p.keyboard.press('Escape');await click('group','resource');await shot(p,'resource-'+width)
    await p.close()
  }
  assert.deepEqual(issues,[])
  console.log('Chrome offline · keyboard, focus and scroll restoration, 1440 / 1280 / 390, no external requests')
}finally{await b.close()}
