import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

// Exercise the original counterexamples through compile → simulation → Studio.
export async function checkMom(page,origin){
  const load=file=>readFile(file,'utf8')
  const el=s=>page.locator(s)
  const act=(key,arg)=>el(`[data-act="${key}"][data-arg="${arg}"]`).click()
  const tab=id=>act('fac-page',id)
  async function create(name,source,scenario){
    const reply=await page.request.post(origin+'/api/projects',{data:{
      name,source,cases:[{id:'one',title:name,scenario}],selected:'one'
    }})
    const project=await reply.json()
    assert.equal(project.ok,true,project.error)
    await page.goto(origin+'/?project='+project.id+'&view=bom')
    await el('.fac-graph .x6-node').first().waitFor()
    return (await (await page.request.get(origin+'/api/projects/'+project.id+'/workspace')).json()).status
  }
  const source=(await load('examples/factory/precision.scm')).replace(
    '(feature "钻孔" "independent")','$& (inspection-plan "all" 1 "pool")')
  const batch=await create('法兰逐件验收',source,`(scenario
    (at 0 "lab" (samples "HoleDiameter" 10000 "um"))
    (at 0 "off" (feedback "FLANGE" "法兰终检" "rework" 1 10021))
    (at 0 "order" (order "CHECK-10" "FLANGE" 10 10 86400000)))`)
  assert.equal(batch.reworked,1)
  const first=batch.execution.decisions.find(d=>d.action==='rework')
  assert.deepEqual(first.rejected,[1])
  await tab('operations')
  await act('mom-area','quality')
  const rows=el('#fac-view article:has(h3:has-text("质量检验")) tbody tr')
  const actual=await rows.evaluateAll(list=>list.map(tr=>Array.from(tr.cells,x=>x.textContent)))
  const original=actual.filter(row=>+row[1]===first.token)
  assert.equal(original.length,10)
  assert.deepEqual(original.filter(row=>row.at(-1)==='返工').map(row=>row[2]),['1'])
  assert.equal(original.filter(row=>row.at(-1)==='放行').length,9)
  await page.screenshot({path:'test-results/mom-quality.png'})
  await tab('execution')
  await el('[data-ex-page=quality]').click()
  assert.equal(await el('#fac-view tbody').first().locator('tr:has-text("返工")').count(),1)

  const smt=(await load('examples/smt/electronics.scm')).replace('(stock "PCB-A" "PCB" 20)','')
  const closed=await create('短结余量',smt,`(scenario
    (at 0 "plan" (schedule-job "ERP" "SH-1" "CTRL-1" "台" 3 10 0 3600000 "BOX-A"))
    (at 1 "release" (release-job "SH-1"))
    (at 2 "close" (short-close-job "SH-1" "客户取消余量")))`)
  assert.equal(closed.operations.jobs[0].uncovered_qty,3)
  await tab('outcome')
  assert.match(await el('#fac-kpi').innerText(),/已短结/)
  const row=await el('#fac-view article').first().locator('tbody tr').innerText()
  assert.match(row,/SH-1.*3\s+0.*已短结.*客户取消余量/)
  assert.doesNotMatch(row,/已结清/)
  await page.screenshot({path:'test-results/mom-short.png'})
  await tab('operations')
  await el('#fac-view tr:has-text("SH-1"):has-text("已短结")').waitFor()

  const cell=`(factory "双机分流" 1
    (place "车间" "shop" "@factory") (place "库" "bin" "车间") (shift "常开" 1000 0 1000)
    (pool "铣" "machine") (pool "车" "machine")
    (asset "A" "铣" "车间" "常开") (asset "B" "车" "车间" "常开")
    (part "R" "毛坯" "件" "buy" "库" 10) (part "F" "零件" "件" "finish" "库" 10 (need "R" 1))
    (stock "FOO" "R" 10)
    (recipe "F1" "F"
      (op "开料" "run" 0 1 10 "-" 0 (require "铣") LINK)
      (op "左" "run" 0 3 10 "-" 0 (require "铣"))
      (op "右" "run" 0 1 10 "-" 0 (require "车"))
      (op "交付" "run" 0 1 10 "-" 0 (require "车"))))`
  for(const priority of [9,10,null]){
    const link=priority?'(route-if "priority" "ge" 10 "交付")':'(parallel "右" "交付")'
    await create('工艺路径'+(priority||'并行'),cell.replace('LINK',link),
      `(scenario (at 0 "order" (order "O" "F" 10 ${priority||1} 3000)))`)
    await el('button[data-act=behavior]').first().click()
    await el('.behavior-recipe').waitFor()
    const ops=await el('.recipe-op').allInnerTexts()
    if(priority){
      assert.match(ops[0],/优先级 ≥ 10 → 交付.*否则 → 左/)
      assert.ok(ops[0].includes(priority===10?'已命中 交付':'已命中 左'))
      for(const op of ops.slice(1,3))assert.ok(op.includes('场景派工 '+(priority===10?0:1)+' 次'))
    }else{
      assert.match(ops[0],/并行 → 左 \/ 右/)
      for(const op of ops.slice(1,3))assert.match(op,/汇合 → 交付/)
    }
    await page.screenshot({path:`test-results/mom-route-${priority||'parallel'}.png`})
    await page.keyboard.press('Escape')
  }
  console.log('Chrome MOM: per-piece disposition, short closure, both conditional routes and parallel join passed')
}
