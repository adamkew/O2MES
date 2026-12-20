import assert from 'node:assert/strict'
import test from 'node:test'
import {compose,topology} from '../web/composition-model.js'

// Minimal shape from the schema; the HTTP tests also use the actual compiler schema.
const schema={entities:[{id:'asset',children:[{key:'provides'}]},
  {id:'op',children:['branches','parallels','controls','requires','choices','extensions'].map(key=>({key}))}]}
const step=id=>({id,kind:'run',cycle:10,setup:0,capacity:10,requires:[{pool:'M'}],branches:[],parallels:[],rework:'-',limit:0})
function plant(){
  return {parts:[{id:'P',lot:10}],recipes:['A','B'].map(id=>({id,part:'P',steps:['a','b','c','d','e'].map(step)})),
    shifts:[{id:'day'}],places:[{kind:'shop',id:'S'},{kind:'line',id:'L',parent:'S'}],pools:[{kind:'machine',id:'M'}],assets:[],
    executions:[],operations:[{physicalAssets:[]}],layouts:[{width:10000,depth:5000,machines:[],racks:[],lanes:[]}]}
}
const apply=(model,input,k='a')=>compose(model,schema,'B',k,input).model
const line={action:'line',prefix:'N',name:'cut',shift:'day',parent:'S',serial:'demo',cycle:'100'}
test('line is one immutable proposal with independent pools, physical links, schema children and local route IDs',()=>{
  const input=plant(),snapshot=structuredClone(input),m=apply(input,line)
  assert.deepEqual(input,snapshot)
  assert.deepEqual(m.recipes[0],input.recipes[0])
  assert.deepEqual(m.places.slice(-2).map(p=>p.parent),['N线','N线'])
  assert.deepEqual(m.operations[0].physicalAssets.map(a=>a.serial),['demo-1','demo-2'])
  assert.deepEqual(m.layouts[0].machines.map(b=>b.asset),['N-1','N-2'])
  assert.equal(m.layouts[0].machines[1].twins[0].profile,'bench-v1')
  m.recipes[1].steps.slice(1,3).forEach((op,i)=>{
    assert.equal(op.requires[0].pool,m.assets[i].pool);assert.equal(op.capacity,10)
    assert.deepEqual(op.extensions,[]);assert.deepEqual(op.controls,[])
  })
})
test('a second ID conflict or lack of floor space cannot partially allocate a line',()=>{
  const m=plant();m.assets.push({id:'N-2'})
  assert.throws(()=>apply(m,line),/重复/);assert.equal(m.assets.length,1);assert.equal(m.places.length,2)
  m.assets=[];Object.assign(m.layouts[0],{width:2100,depth:1500})
  assert.throws(()=>apply(m,line),/腾出/);assert.deepEqual(m.layouts[0].machines,[])
  assert.deepEqual(m.operations[0].physicalAssets,[])
})
test('independent construction, later reuse and real lane definitions do not mutate the original process',()=>{
  const m=plant(),built=apply(m,{...line,position:'resource'})
  assert.deepEqual(built.recipes,m.recipes)
  const lane={action:'lane',name:'T',origin:'N-1',destination:'N-2',speed:500,slots:1,enabled:'on'}
  const linked=apply(built,lane)
  assert.equal(linked.layouts[0].lanes[0].enabled,'on')
  assert.throws(()=>apply(linked,lane),/相同方向/)
  const reuse=apply(linked,{action:'step',pool:'N-1能力',name:'pick',cycle:5})
  assert.equal(reuse.assets.length,2);assert.equal(reuse.recipes[1].steps[1].requires[0].pool,'N-1能力')
  assert.throws(()=>apply(reuse,{action:'step',pool:'missing',name:'bad',cycle:2}),/能力组/)
})
test('parallel spans have two actual successors and converge without a spurious cross edge',()=>{
  const m=apply(plant(),{action:'parallel',second:'d',join:'e'})
  const {edges,vertices}=topology(m.recipes[1].steps)
  assert.deepEqual(edges.map(e=>[e.from,e.to]),[[0,1],[0,3],[1,2],[2,4],[3,4]])
  assert.equal(vertices[1].row,vertices[3].row)
  assert.throws(()=>apply(m,{action:'branch',field:'qty',operator:'ge',value:2,to:'e'},'b'),/嵌套/)
  assert.throws(()=>apply(m,{action:'parallel',second:'c',join:'e'}),/非空/)
})
test('forward conditions, first-article bypass and bounded return arcs are distinct',()=>{
  const m=plant(),ops=m.recipes[1].steps;ops[4].kind='inspect';ops[1].kind='first'
  const branch={action:'branch',field:'retry',operator:'eq',value:0,to:'e'}
  const stage=apply(m,branch,'c'),withReturn=apply(stage,{action:'rework',to:'c',limit:2},'e')
  assert.deepEqual(topology(withReturn.recipes[1].steps).edges.filter(e=>e.kind!=='normal').map(e=>[e.from,e.to,e.label]),[[0,2,'非首件'],[2,4,'返工累计次数 = 0'],[4,2,'返工 ≤ 2 次']])
  assert.throws(()=>apply(stage,branch,'c'),/相同条件/)
  assert.throws(()=>apply(stage,{action:'rework',to:'b',limit:1},'e'),/首件/)
  assert.throws(()=>apply(stage,{action:'rework',to:'c',limit:0},'e'),/整数/)
  assert.throws(()=>apply(m,{...branch,to:'a'},'c'),/后续/)
})
test('first matching rule wins, covered ranges are rejected and first-article jumps also have a bypass',()=>{
  const m=plant();m.recipes[1].steps[2].kind='first'
  const rule={action:'branch',field:'qty',operator:'ge',value:5,to:'c'}
  const prior=apply(m,rule)
  assert.throws(()=>apply(prior,{...rule,operator:'eq',value:6,to:'b'}),/无法命中/)
  const partial=apply(prior,{...rule,operator:'lt',value:8,to:'b'})
  assert.throws(()=>apply(partial,{...rule,value:2,to:'d'}),/无法命中/)
  const {edges}=topology(partial.recipes[1].steps)
  assert.deepEqual(edges.filter(e=>!e.from&&e.kind==='branch').map(e=>[e.to,e.label]),
    [[2,'1. 当前批量 ≥ 5'],[3,'1. 当前批量 ≥ 5 · 非首件'],[1,'2. 当前批量 < 8']])
})
