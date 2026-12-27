import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'

const {evidence,matchesPrefix}=await import(pathToFileURL(resolve(process.argv[2],'web/workbench-model.js')))
const job=id=>({id,phase:'running',resource_actuals:[],measurements:[{lot:id+'-lot',reference:id}],
  decisions:[],material_actuals:[]})
const status={operations:{jobs:[job('ORDER-804'),job('ORDER-129')]}}
assert.equal(evidence(status,'ORDER-129').job.id,'ORDER-129')
assert.deepEqual(evidence(status,'ORDER-129').readings.map(x=>x.reference),['ORDER-129'])
assert.equal(evidence(status,'missing').job,undefined)
assert.equal(evidence(status,'ORDER-129','ORDER-804-lot').readings,undefined)

const events=[{seq:1,time_ms:21,event:['one']},{seq:2,time_ms:21,event:['two']},
  {seq:3,time_ms:34,event:['later']}]
const run={source:'a',events}
const trial={source:'a',ok:true,status:{seq:2,time_ms:21},events:events.slice(0,2)}
assert.ok(matchesPrefix(run,trial,21))
assert.ok(!matchesPrefix(run,{...trial,events:[events[1]]},21))
assert.ok(!matchesPrefix(run,{...trial,events:[events[0],{...events[1],event:['changed']}]},21))
assert.ok(!matchesPrefix(run,{...trial,source:'b'},21))
assert.ok(!matchesPrefix(run,{...trial,events},21))
assert.ok(matchesPrefix(run,{source:'a',ok:true,status:{seq:0,time_ms:0},events:[]},0))
console.log('Independent projection checks passed')
