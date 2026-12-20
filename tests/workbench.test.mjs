import test from 'node:test'
import assert from 'node:assert/strict'
import {hierarchy} from '../web/hierarchy.js'
import {ancestry,engineeringIndex,evidence,matchesPrefix,objectKey,searchNodes} from '../web/workbench-model.js'

function factory(){
  return {name:'示例厂',operations:[],places:[{id:'工位',kind:'station',parent:'产线'},
    {id:'车间',kind:'shop',parent:'@factory'},{id:'产线',kind:'line',parent:'车间'}],
    assets:[{id:'焊机',pool:'点焊',place:'工位'}],parts:[{id:'P',label:'侧围'}],
    recipes:['A','B'].map(id=>({id,part:'P',steps:[{id:'焊接',requires:[{pool:id==='A'?'点焊':'弧焊'}]}]}))}
}

test('selectors retain real parents outside filtered lists and never submit path labels',()=>{
  const model=factory()
  model.unitInstances=[{id:'岛1',definition:'焊接岛',revision:3}]
  const h=hierarchy(model)
  assert.deepEqual(h.spaces(model.places).map(x=>x[0]),['车间','产线','工位'])
  assert.deepEqual(h.spaces(model.places.slice(0,1)),[['工位','车间 / 产线 / 工位']])
  assert.deepEqual(h.machines(model.assets),[['焊机','车间 / 产线 / 工位 / 焊机']])
  assert.deepEqual(h.routes(),[['A','侧围 (P) / A'],['B','侧围 (P) / B']])
  assert.equal(h.instance('岛1'),'焊接岛 v3 / 岛1')
  model.places[1].parent='工位'
  assert.match(h.place('工位'),/^循环引用/)
})

test('space and process paths are independent, even for repeated step names',()=>{
  const model=factory(),index=engineeringIndex(model)
  const get=(...args)=>index.nodes.get(objectKey(...args))
  const station=get('place','工位'),asset=get('asset','焊机'),a=get('op','焊接','A'),b=get('op','焊接','B')
  assert.deepEqual(ancestry(asset).map(n=>n.label),['示例厂','车间','产线','工位','焊机'])
  assert.deepEqual(ancestry(a).map(n=>n.label),['侧围','A','焊接'])
  assert.deepEqual([...station.links],[a]);assert.deepEqual([...a.links],[asset]);assert.equal(b.links.size,0)
  assert.deepEqual(searchNodes(index.nodes,'焊机'),new Set(ancestry(asset).map(n=>n.key)))
  assert.equal(searchNodes(index.nodes,'不存在').size,0)
  model.assets[0].pool='弧焊'
  const other=engineeringIndex(model)
  assert.equal(other.nodes.get(a.key).links.size,0);assert.equal(other.nodes.get(b.key).links.size,1)
})

test('a shared dispatch never joins across jobs, missing evidence does not fall through',()=>{
  const jobs=['J1','J2'].map(id=>({id,phase:'running',resource_actuals:[{token:7,lots:[id+'a',id+'b']}],
    measurements:[{lot:id+'a',reference:id}],decisions:[],material_actuals:[{wip:id+'b',action:'consumed'}]}))
  const status={operations:{jobs}}
  assert.deepEqual(evidence(status,'J1','J1a').readings.map(x=>x.reference),['J1'])
  assert.deepEqual(evidence(status,'J1','J1b').readings,[])
  assert.deepEqual(evidence(status,'J1','J1a').materials,[])
  assert.equal(evidence(status,'J1','J2a').visits,undefined)
  assert.equal(evidence(status,'missing').job,undefined)
  assert.deepEqual(evidence(status,'J2').proofs,[])
})

test('a shared furnace interval is projected to the owning order, recipe and operation',()=>{
  const members=['A','B'].map(job=>({job,lot:'批'+job,recipe:'路线'+job,step:'工序'+job,qty:1}))
  const actual={token:5,step:'工序A',recipe:'路线A',lots:['批A','批B'],members}
  const jobs=['A','B'].map(id=>({id,resource_actuals:[actual],measurements:[],decisions:[],material_actuals:[]}))
  const status={operations:{jobs}},e=evidence(status,'B')
  assert.deepEqual(e.lots,['批B']);assert.equal(e.visits[0].step,'工序B');assert.equal(e.visits[0].recipe,'路线B')
  assert.equal(evidence(status,'B','批A').visits,undefined)
  assert.deepEqual(evidence(status,'A').lots,['批A']);assert.equal(actual.members.length,2)
})

test('MOM readings use native spec and matching lot, token and event instead of an invented form ID',()=>{
  const lot='B',token=12,id='J',measurements=[{spec:'径值',lot,token,time:34}]
  const s={operations:{jobs:[{id,resource_actuals:[],measurements,decisions:[],material_actuals:[]}]},events:[
    {seq:13,time_ms:33,event:['measured','A',token,'径值']},
    {seq:14,time_ms:34,event:['measured',lot,token,'径值']}]}
  const r=evidence(s,id,lot).readings[0]
  assert.equal(r.seq,14);assert.equal(r.time_ms,34);assert.equal(r.characteristic,'径值')
})

test('native trial includes all simultaneous events and rejects later callbacks or changed inputs',()=>{
  const events=[{seq:1,time_ms:8},{seq:2,time_ms:8},{seq:3,time_ms:10}]
  const run={events,source:'factory'},snapshot={ok:true,source:'factory',events:events.slice(0,2),status:{seq:2,time_ms:8}}
  assert.ok(matchesPrefix(run,snapshot,8))
  assert.ok(!matchesPrefix(run,{...snapshot,events},8))
  assert.ok(!matchesPrefix(run,{...snapshot,events:events.slice(0,1)},8))
  assert.ok(!matchesPrefix(run,{...snapshot,source:'changed'},8))
  assert.ok(!matchesPrefix(run,{...snapshot,status:{seq:2,time_ms:9}},8))
})
