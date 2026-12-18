import {test} from 'node:test'
import assert from 'node:assert/strict'
import {changedOperations,projectRecord,timeLabel,toCycle} from '../web/shadow-tools.js'
test('Shadow model comparison scopes duplicate names to a recipe',()=>{
  const a={recipe:'A',op:'钻孔',cycle:4},b={...a,recipe:'B'}
  const diff=changedOperations([a,b],[{...b,cycle:7},a])
  assert.equal(diff.length,1)
  assert.deepEqual(diff[0].path,['B','钻孔'])
  assert.deepEqual(diff[0].fields,['cycle'])
  assert.equal(changedOperations([a],[b]).length,2)
})
test('Shadow records keep evidence, microseconds and missing inputs distinct',()=>{
  const e={request_id:'req',seq:10,time_ms:3,event:['shortage','x','steel',1]}
  assert.equal(projectRecord(e).raw,e)
  assert.equal(projectRecord(e).code,'shortage')
  assert.equal(projectRecord({...e,event:['constructor']}).code,null)
  assert.equal(timeLabel(3600000001),'01:00:00.000001')
  assert.equal(toCycle(29000,{setup:5},3),8)
  assert.equal(toCycle(3000,{setup:5},1),null)
  assert.equal(toCycle(28000,{setup:5},0),null)
})
