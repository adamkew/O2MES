import test from 'node:test'
import assert from 'node:assert/strict'
import {allocations,trialEntries,sourcePorts,targetPorts,acceptsInput} from '../web/coordination-model.js'
import {compose} from '../web/composition-model.js'
import {proposeSpace} from '../web/space-units.js'

const step=(id,amount)=>({id,kind:'run',cycle:5,capacity:1,setup:0,rework:'-',limit:0,requires:[{pool:'刀具台'},{pool:'装配'}],
  controls:[{strategy:'确认',standard:'-',policy:'本地'}],consumption:[],choices:[],feeds:[],doses:[{part:'P',qty:amount,timing:'manual'}],kitStandards:[],branches:[],parallels:[]})
const model={parts:[{id:'A',unit:'台',kind:'finish',bom:[{part:'P',qty:4}]},{id:'P',kind:'buy',unit:'L',bom:[]}],
  recipes:[{id:'R',part:'A',steps:[step('一',1),step('二',3)]}],operations:[{physicalAssets:[]}],executions:[{strategies:[{id:'确认',mode:'confirmed'}]}],
  pools:[{id:'刀具台',kind:'machine'},{id:'装配',kind:'skill'}],shifts:[{id:'S'}],attributes:[{id:'o2mes.space.frame.v1',scope:'place',datatype:'text',required:'optional',entries:[{owner:'L',value:'0,0,10000,5000'}]}],assets:[{id:'A1',pool:'刀具台',place:'L'}],
  places:[{id:'L',kind:'line',parent:'@factory'}],layouts:[{width:10000,depth:5000,racks:[],lanes:[],machines:[{asset:'A1',width:500,depth:500,turn:0,x:500,z:500}]}]}
const split={action:'allocation',material:'P',quota:4,amount0:2,amount1:2,timing0:'begin',timing1:'manual'}
const edit=(changes={},m=model)=>compose(m,{},'R','二',{...split,...changes}).model

test('定额按单件核平，分配原子更新，跨版本不能单独改产品定额',()=>{
  const next=edit();assert.deepEqual(next.recipes[0].steps.map(s=>s.doses[0].qty),[2,2])
  assert.equal(next.recipes[0].steps[0].doses[0].timing,'begin');assert.equal(model.recipes[0].steps[0].doses[0].qty,1)
  assert.throws(()=>edit({amount0:0}),/核平/);assert.throws(()=>edit({amount1:-1}),/整数/)
  assert.equal(edit({quota:3,amount0:1}).parts[0].bom[0].qty,3)
  const other=structuredClone(model);other.recipes.push({...other.recipes[0],id:'R2'})
  assert.throws(()=>edit({quota:3,amount0:1},other),/多个工艺/)
  assert.equal(edit({amount0:0,amount1:4}).recipes[0].steps[0].doses.length,0)
})
test('feed 与 dose 不重复计量；隐式、装配位与配送要求不可静默丢弃',()=>{
  const m=structuredClone(model),r=m.recipes[0]
  r.steps[0].feeds.push({part:'P',station:'S1',sourceRecipe:'P-R'})
  assert.equal(allocations(m,r)[0].total,4);assert.throws(()=>edit({},m),/装配位/)
  r.steps[0].feeds=[];r.steps[0].kitStandards=[{point:'L'}]
  assert.throws(()=>edit({amount0:0,amount1:4},m),/配送标准/)
  for(const op of r.steps)op.doses=[]
  assert.equal(allocations(m,r)[0].lines[0].op,'一');assert.throws(()=>edit({},m),/默认投料/)
})
test('凭据按工单、路线、工序逐笔读取；同物料备料和送达不虚造实耗',()=>{
  const row={recipe:'R',step:'一',part:'P',action:'delivered',seq:2}
  const jobs=[{id:'J',kit_movements:[row,{...row,step:'二'}],material_actuals:[{...row,recipe:'R2',action:'consumed'}]},
    {id:'K',material_actuals:[{...row,action:'consumed',seq:4},{...row,action:'consumption-reversed'}]}]
  assert.deepEqual(trialEntries({status:{operations:{jobs}}},'R','一').map(e=>[e.job,e.category]),[['J','logistics'],['K','usage']])
  assert.deepEqual(trialEntries(null,'R','一'),[])
})
test('加工端口按独立来源映射，拒绝不兼容单位和特殊工序，不覆盖目标开工策略',()=>{
  const s=model.recipes[0].steps[0],scope={members:['L'],machines:model.layouts[0].machines}
  assert.equal(sourcePorts(model,scope).filter(x=>x.step).length,2)
  assert.deepEqual(sourcePorts(model,scope).filter(x=>x.steps),[{recipe:'R',steps:['一','二']}])
  const input={part:'源物料',unit:'L',kind:'buy',qty:1,timing:'manual'}
  const port={machine:'加工台',start:'confirmed',skill:'源技能',output:{unit:'台',kind:'finish'},inputs:[input]}
  assert.equal(acceptsInput(model,s.doses[0],{...input,unit:'ml'}),false)
  assert.equal(targetPorts(model,{...port,output:{unit:'件',kind:'finish'}}).length,0)
  const other=structuredClone(model);other.recipes[0].steps[0].programs=[{code:'NC'}];assert.equal(sourcePorts(other,scope).length,1)
  const t={root:'Z',kind:'station',places:[{id:'Z',kind:'station'}],frames:[],equipment:[{id:'M',place:'Z',pool:'加工台',capabilities:[],provides:[]}],machines:[{asset:'M',x:1000,z:1000,width:1000,depth:1000,turn:0}],lanes:[],behavior:port}
  const apply=extra=>proposeSpace(model,'L',{type:'add',template:t,prefix:'N',x:2000,z:0,shift:'S',serial:'N1',binding:'apply',target:'["R","一"]',setup:3,cycle:8,capacity:2,skill:'装配',port0:'P',...extra})
  assert.throws(()=>apply({port0:''}),/目标物料/);assert.throws(()=>apply({skill:''}),/人员技能/)
  const applied=apply({}).recipes[0].steps[0]
  assert.deepEqual(applied.controls,s.controls);assert.deepEqual(applied.doses,s.doses);assert.equal(applied.requires[0].pool,'N-加工台')
  assert.equal(applied.cycle,8);assert.equal(s.requires[0].pool,'刀具台');assert.equal(model.assets.length,1)
  assert.deepEqual(apply({binding:''}).recipes,model.recipes)
})

test('复合单元跨工序保持同一来源物料映射，任何一项冲突不产生半成品实例',()=>{
  const source=structuredClone(model),[first,second]=source.recipes[0].steps
  source.parts.push({...source.parts[1],id:'Q'})
  source.parts[0].bom.push({part:'Q',qty:4})
  for(const op of [first,second])op.doses.push({...op.doses[0],part:'Q'})
  const ports=[first,second].map(op=>({step:op.id,machine:'加工',start:'confirmed',skill:'技工',output:{unit:'台',kind:'finish'},
    inputs:op.doses.map(d=>({...d,part:'源'+d.part,unit:'L',kind:'buy'}))}))
  const template={root:'Z',kind:'station',places:[{id:'Z',kind:'station'}],frames:[],lanes:[],
    equipment:[{id:'M',place:'Z',pool:'加工',capabilities:[],provides:[]}],machines:[{asset:'M',x:500,z:500,width:1000,depth:1000,turn:0}],
    behavior:{kind:'segment-v1',ports,gate:false}}
  const apply=extra=>proposeSpace(source,'L',{type:'add',template,prefix:'新',x:2000,z:0,shift:'S',serial:'N1',binding:'apply',target:'["R","一","二"]',
    s0_setup:1,s0_cycle:3,s0_capacity:1,s0_skill:'装配',s0_port0:'P',s0_port1:'Q',s1_setup:2,s1_cycle:4,s1_capacity:2,s1_skill:'装配',s1_port0:'P',s1_port1:'Q',...extra})
  const before=structuredClone(source)
  assert.throws(()=>apply({s1_port0:'Q',s1_port1:'P'}),/唯一映射/)
  assert.throws(()=>apply({s1_cycle:0}),/整数/)
  assert.deepEqual(apply().recipes[0].steps.map(o=>[o.requires[0].pool,o.cycle]),[['新-加工',3],['新-加工',4]])
  assert.deepEqual(source,before)
})
