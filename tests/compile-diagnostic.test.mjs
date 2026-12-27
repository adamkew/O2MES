import test from 'node:test'
import assert from 'node:assert/strict'
import {diagnosticPath,sourceLocator} from '../web/compile-diagnostic.js'

const diagnostic={path:[{collection:'recipes',key:'id',value:'B'},{collection:'steps',key:'id',value:'磨削'}]}

test('诊断按所属工艺和本次提案定位，重名或缺失时不猜选',()=>{
  const a={id:'A',steps:[{id:'磨削'}]},b={id:'旧版',steps:[{id:'磨削'}]},model={recipes:[a,b]}
  assert.equal(diagnosticPath(model,diagnostic),null)
  const proposed=(obj,key)=>obj===b?'B':obj[key]
  assert.equal(diagnosticPath(model,diagnostic,proposed).at(-1),b.steps[0])
  assert.equal(b.id,'旧版')
  b.steps.push({id:'磨削'})
  assert.equal(diagnosticPath(model,diagnostic,proposed),null)
  assert.equal(diagnosticPath(model,{}),null)
})

test('适用行定位同时要求本次序号和完整业务键',()=>{
  const identity={standard:'同名',part:'G',step:'量测',recipe:'B'}
  const scopes=[{...identity,recipe:'A'},{...identity},{...identity}]
  const path=[{collection:'scopes',ordinal:3,identity}]
  assert.equal(diagnosticPath({scopes},{path})[0],scopes[2])
  for(const k of Object.keys(identity))assert.equal(diagnosticPath({scopes},{path},(o,f)=>f===k?'漂移':o[f]),null)
  assert.equal(diagnosticPath({scopes:scopes.slice(1)},{path}),null)
})

test('单例包含关系也要求唯一，不能跨站点定位',()=>{
  const d={path:[{collection:'operations',value:false}]},site={id:'厂区'}
  assert.equal(diagnosticPath({operations:[site]},d)[0],site)
  assert.equal(diagnosticPath({operations:[site,{}]},d),null)
})

test('源码范围越界、未提供或定位前输入有变均不移动焦点',()=>{
  const source=';😀\n(op)',field={value:source}
  for(const range of [false,{start:0,end:10},{start:4,end:4},{start:-1,end:4}])
    assert.equal(sourceLocator(field,source,{range}),null)
  const locate=sourceLocator(field,source,{range:{start:4,end:8}})
  assert.equal(typeof locate,'function')
  field.value+=' '
  locate()
  assert.equal(sourceLocator(field,source,{range:{start:4,end:8}}),null)
})
