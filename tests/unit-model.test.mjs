import test from 'node:test'
import assert from 'node:assert/strict'
import {spanOf,initialFields,defineUnit,checkSpan,proposeUnit,loadInstance,editCall,commonPlaces,candidates} from '../web/unit-model.js'

function fixture(){
  const step=(id,qty)=>({id,kind:'run',controls:[],requires:[{pool:'台架'},{pool:'装配岗'}],rework:'-',limit:0,
    doses:[{part:'GLUE',qty,timing:qty===2?'manual':'finish'}],feeds:[],kitStandards:[]})
  const stages=[step('预装',2),step('紧固',3),{...step('测量',0),kind:'inspect',rework:'紧固',limit:1,doses:[],
    controls:[{strategy:'直接',standard:'间隙'}],inspections:[{mode:'all',count:1,inspector:'fixed',checks:[]}]}]
  const model={parts:[{id:'A',kind:'finish',unit:'套',lot:1,bom:[{part:'GLUE',qty:5}]},{id:'GLUE',unit:'ml',kind:'buy'}],
    recipes:['A1','A2'].map(id=>({id,part:'A',steps:structuredClone(stages)})),
    pools:[{id:'台架',kind:'machine'},{id:'装配岗',kind:'skill'}],
    assets:['M1','M2','G1','G2'].map((id,i)=>({id,pool:'台架',place:i<2?'装配站':'测量站'})),
    places:[{id:'车间',parent:'@factory',kind:'shop'},...['装配站','测量站'].map(id=>({id,kind:'station',parent:'车间'}))],
    executions:[{strategies:[{id:'直接',mode:'direct'}],standards:[{id:'间隙',type:'-',revision:2,unit:'mm',lower:1,upper:2,gauge:'G1'}],recheck:'-'}],
    unitDefinitions:[],unitInstances:[],unitCalls:[]}
  const span=spanOf(model,'A1',0,2),fields={...initialFields(span),definition:'装配',stages:['初装','锁紧','全检'],ports:['胶'],output:'合格件',
    instance:'工作站-1',place:'车间',assets:['M1','M2','G1'],skills:Array(3).fill('装配岗'),call:'生产段',parts:['GLUE']}
  return {model,draft:{span,fields}}
}

test('one input covers all doses, a single output and the original rework target',()=>{
  const {model,draft}=fixture(),frozen=structuredClone(model)
  const {model:m}=proposeUnit(model,[],draft)
  assert.deepEqual(model,frozen);assert.deepEqual(m.recipes,model.recipes)
  assert.deepEqual(m.unitDefinitions[0].inputs,[{id:'胶',kind:'buy',unit:'ml',uses:[{stage:'初装',qty:2,timing:'manual'},{stage:'锁紧',qty:3,timing:'finish'}]}])
  assert.equal(m.unitDefinitions[0].stages[2].rework,'锁紧')
  assert.deepEqual(m.unitCalls[0].materials,[{port:'胶',part:'GLUE'}]);assert.equal(m.unitCalls[0].links.length,3)
  assert.throws(()=>spanOf(m,'A1',1,2),/重叠/)
  const edited=editCall(m,m.unitCalls[0]);edited.fields.limit=3
  const next=proposeUnit(m,[],edited).model
  assert.equal(next.unitInstances[0].wipLimit,3);assert.equal(m.unitInstances[0].wipLimit,1)
  assert.deepEqual(next.unitDefinitions,m.unitDefinitions)
})

test('definition alone has no execution identity; reuse requires explicit mappings, protects shared capacity',()=>{
  const {model,draft}=fixture(),only=proposeUnit(model,[],draft,true).model
  assert.equal(only.unitInstances.length,0);assert.equal(only.unitCalls.length,0)
  const m=proposeUnit(only,[],{...draft,definition:'装配'}).model,d=m.unitDefinitions[0],instance=m.unitInstances[0]
  const span=spanOf(m,'A2',0,2),fields=loadInstance(initialFields(span,d),d,instance)
  fields.call='试制段'
  const reused={span,fields,definition:d.id,reuse:instance.id}
  assert.throws(()=>proposeUnit(m,[],reused),/物料/);fields.parts=['GLUE']
  const next=proposeUnit(m,[],reused).model
  assert.equal(next.unitCalls.length,2);assert.equal(next.unitInstances.length,1)
  const adjusted=editCall(next,next.unitCalls[0]);adjusted.fields.limit=3
  assert.throws(()=>proposeUnit(next,[],adjusted),/限额/)
  adjusted.reuse='';assert.throws(()=>proposeUnit(next,[],adjusted),/共享实例/)
})

test('no lossy span selection or implicit material and machine substitution',()=>{
  const {model:m,draft}=fixture(),span=draft.span
  for(const [left,right] of [[2,0],[1,3],[-1,1],[0,1],[2,2]])assert.throws(()=>spanOf(m,'A1',left,right))
  for(const key of ['branches','choices','entries','parallels','splitting','batches','visits','handoffs','occupancies','feeds']){
    const invalid=structuredClone(m);invalid.recipes[0].steps[0][key]=[{}]
    assert.throws(()=>spanOf(invalid,'A1',0,2))
  }
  const ir=[{recipe:'A1',op:'预装',semantic:{candidates:[{asset:'M2',role:'machine',accepted:true}]}}]
  assert.deepEqual(commonPlaces(m,span.stages.map(s=>candidates(m,ir,span,s))).map(p=>p.id),['车间'])
  assert.throws(()=>proposeUnit(m,ir,draft),/设备/)
  for(const override of [{place:'装配站'},{limit:0},{limit:10001},{revision:1.5},{output:'胶'},{assets:['M1','M2','G2']},{parts:['A']},{skills:[]},{stages:['A','A','B']},{instance:'\t'},{call:'-'}]){
    assert.throws(()=>proposeUnit(m,[],{...draft,fields:{...draft.fields,...override}}))
  }
  assert.equal(m.unitDefinitions.length,0)
})

test('reuse matches dose timing, measure, version, quality and control mode, not just labels',()=>{
  const {model:m,draft}=fixture(),d=defineUnit(m,draft.span,draft.fields)
  for(const change of [x=>x.inputs[0].uses[1].qty++,x=>x.inputs[0].uses[0].timing='scan',x=>x.inputs[0].unit='L',
    x=>x.stages[2].checks[0].revision++,x=>x.stages[2].checks[0].upper++,x=>x.stages[2].rework='初装',
    x=>x.stages[1].start='confirmed',x=>x.outputs[0].unit='件']){
    const copy=structuredClone(d);change(copy);assert.throws(()=>checkSpan(copy,draft.span))
  }
})
