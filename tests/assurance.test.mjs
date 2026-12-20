import test from 'node:test'
import assert from 'node:assert/strict'
import {assuranceArguments,assuranceView} from '../web/assurance.js'

test('native task arguments retain CAS, numeric measurements and assigned actor',()=>{
  const task={command:'record-calibration',actors:['E2'],arguments:['CAL','PRIOR','P1',
    {type:'number',label:'校准前示值',min:-2147483648,max:2147483647},
    {type:'number',label:'校准后示值',min:-2147483648,max:2147483647},'um',
    {type:'text',label:'标准器证书'}, {type:'number',label:'证书截止'},'@actor',{type:'text',label:'凭据'}]}
  const args=assuranceArguments(task,{a3:'10020',a4:'10000',a6:' REF ',a7:'4102444800000',a9:' REC '},'E2')
  assert.deepEqual(args,['record-calibration','CAL','PRIOR','P1',10020,10000,'um','REF',4102444800000,'E2','REC'])
  assert.throws(()=>assuranceArguments(task,{},'E3'),/资格/)
})
test('review choices come from the native contract and preserve latest proof',()=>{
  const task={command:'review-quality',actors:['E3'],arguments:['Q','Q-INV',
    {type:'choice',label:'结论',options:['approve','reject']},'@actor',{type:'text',label:'凭据'},{type:'text',label:'依据'}]}
  assert.deepEqual(assuranceArguments(task,{a2:'1',a4:'R',a5:'实测不全'},'E3'),
    ['review-quality','Q','Q-INV','reject','E3','R','实测不全'])
})
test('task actions are scoped to the displayed operations area',()=>{
  const flow={standard:{id:'manufacturing/assurance-v1'},issues:[],capas:[],charts:[],maintenance_plans:[],
    preventive:[],calibrations:[],instruction_receipts:[],tasks:[{area:'quality',command:'open-quality'},
      {area:'maintenance',command:'open-calibration'}]}
  const html=assuranceView({operations:{assurance:flow}},true,(type,label,key)=>`[${key}]`,()=>'', 'quality')
  assert.ok(html.includes('[open-quality]'))
  assert.ok(!html.includes('[open-calibration]'))
})
