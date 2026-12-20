import test from 'node:test'
import assert from 'node:assert/strict'
import {bounds,conflict,dimensions,moved,targets,transform,withGeometry,spacing} from '../web/layout-model.js'
import {engineeringIndex,objectKey} from '../web/workbench-model.js'

const fixture=()=>{
  const a={asset:'A',id:'A',x:1500,z:900,width:1001,depth:800,turn:0,twins:[{profile:'test'}]}
  const b={asset:'B',id:'B',x:3500,z:900,width:1200,depth:900,turn:1}
  const c={bin:'A',id:'A',x:6250,z:800,width:900,depth:800,turn:0}
  return {a,b,c,all:[a,b,c],layout:{width:8000,depth:1600,machines:[a,b],racks:[c],lanes:[{id:'L'}]}}
}
test('rotated envelopes, touching edges and half-millimetre overlap',()=>{
  const {a,b,c,all,layout}=fixture()
  assert.deepEqual(dimensions(b),[900,1200])
  assert.equal(bounds(a).right,2000.5)
  assert.equal(spacing(a,b).mm,1049.5)
  assert.equal(spacing({...a,width:1000},{...b,x:2750,z:2300}).mm,500)
  assert.equal(spacing(b,{...c,x:4400}).mm,0)
  assert.match(conflict(layout,all,[{...b,x:2450}]),/重叠/)
  assert.equal(conflict(layout,all,[{...b,x:2451}]),'')
  assert.equal(conflict(layout,all,[{...b,x:c.x-900}]),'')
  assert.match(conflict(layout,all,[{...a,x:500}]),/越界/)
  assert.match(conflict(layout,all,[{...b,z:1001}]),/越界/)
})
test('group edit: snap anchor once and preserve geometry, lane, twin and typed identity',()=>{
  const {a,c,layout,all}=fixture(),before=structuredClone(layout)
  const proposal=moved([a,c],231,-121,100)
  assert.deepEqual(proposal.map(b=>[b.x,b.z]),[[1700,800],[6450,700]])
  assert.equal(conflict(layout,all,proposal),'')
  const result=withGeometry(layout,proposal)
  assert.equal(result.racks[0].x,6450);assert.equal(result.machines[0].x,1700)
  assert.deepEqual(result.lanes,layout.lanes);assert.deepEqual(result.machines[0].twins,a.twins)
  assert.match(conflict(layout,all,moved([a,c],3200,0,100)),/越界/)
  assert.deepEqual(layout,before)
})
test('alignment uses the first pick; distribute equal gaps with rotated dimensions',()=>{
  const {a,b,c}=fixture()
  assert.deepEqual(transform([c,b,a],'alignZ').map(b=>b.z),[800,800,800])
  const [first,mid,last]=transform([b,c,a],'spaceX').map(bounds)
  assert.ok(Math.abs(mid.left-first.right-(last.left-mid.right))<=1)
  assert.equal(transform([{...a,turn:3}],'rotate')[0].turn,0)
  assert.throws(()=>transform([a,{...b,x:2300},{...c,x:3200}],'spaceX'),/空间/)
})
test('multiple recipes with the same operation name locate only their own pool, not staff or unrelated storage',()=>{
  const {all}=fixture()
  const index=engineeringIndex({operations:[],places:[{id:'L',parent:'@factory',kind:'line'},{id:'A',parent:'@factory',kind:'bin'}],
    assets:['A','B','staff'].map(id=>({id,place:'L',pool:id})),parts:[{id:'P'}],
    recipes:['A','B'].map(id=>({id,part:'P',steps:[{id:'test',requires:[{pool:id},{pool:'staff'}]}]}))})
  const result=(...args)=>targets(index,all,objectKey(...args)).map(o=>o.asset??'bin')
  assert.deepEqual(result('op','test','B'),['B'])
  assert.deepEqual(result('part','P'),['A','B'])
  assert.deepEqual(result('place','A'),['bin'])
  assert.deepEqual(result('place','L'),['A','B'])
  assert.deepEqual(result('asset','staff'),[])
})
