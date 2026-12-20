import test from 'node:test'
import assert from 'node:assert/strict'
import {fulfillmentAction,fulfillmentView} from '../web/fulfillment.js'

function fixture(){
  const plans=[{part:'RAW',revision:1,samples:1,inspector:'质检岗',approver:'调度岗',
    checks:[{id:'直径',lower:10000,upper:10100,unit:'um',gauge:'G1'}]}]
  return {model:{operations:[{warehouse:'仓管岗',incomingPlans:plans,reworkMaterials:[]}],
    parts:[{id:'RAW',kind:'buy'},{id:'BUSH',bin:'成品'}],places:[{id:'成品',kind:'bin'}]},
    operations:{capabilities:[['E4','仓管岗'],['E2','质检岗'],['E3','调度岗']].map(([employee,skill])=>
      ({employee,qualifications:[{skill,active:true}]})), jobs:[{id:'J',phase:'scheduled'}],
      fulfillment:{standard:{id:'manufacturing/closed-loop-v1',planner:'调度岗'},
        incoming:[{id:'RAW-A',part:'RAW',qty:2,returned:0,samples:1,state:'pending',prior:'IN',
          supplier:'SUP',supplier_lot:'SUP-A',readings:[]}],
        jobs:[{id:'J',admitted:false,ready_to_release:false,admission_gaps:['来料未放行'],reconciliation_gaps:['尚未入库']}],
        rework:[],receipts:[],balances:[],reconciliations:[]}},
    stock:[],runs:[],wip:[]}
}
function submit(r,key,data){
  let sent,html
  fulfillmentAction(key,r,{number:()=>'',command:cmd=>{sent=cmd},
    modal:(title,body,button,action)=>{html=body;action?.(data)}})
  return {sent,html}
}

test('IQC forms bind model units, gauge, identity and latest disposition reference',()=>{
  const r=fixture()
  assert.deepEqual(submit(r,'receive-material',{lot:' RAW-B ',sku:'0',qty:'5',expiry:'',supplier:'SUP',
    supplierLot:'B',actor:'0',proof:'IN-B'}).sent,
    ['receive-material','RAW-B','RAW',5,0,'SUP','B','E4','IN-B'])
  assert.deepEqual(submit(r,'inspect-material',{item:'0',value:'10021',actor:'0',proof:'MEASURE'}).sent,
    ['inspect-material','RAW-A',1,'直径',10021,'um','G1','E2','MEASURE'])
  r.operations.fulfillment.incoming[0].prior='MEASURE'
  assert.deepEqual(submit(r,'release-material',{item:'0',decision:'0',actor:'0',proof:'APPROVE',reason:'合格'}).sent,
    ['release-material','RAW-A','MEASURE','release','E3','APPROVE','合格'])
})

test('receipt form sends observed IDs and count rather than inferred production output',()=>{
  const r=fixture()
  r.wip=[{id:'@B1',qty:2,phase:'awaiting-stock',material_ids:['UNIT-1','UNIT-2']}]
  assert.deepEqual(submit(r,'receive-output',{item:'0',qty:'1',bin:'0',actor:'0',proof:'WH',codes:' UNIT-2\n'}).sent,
    ['receive-output','@B1',1,'成品','E4','WH','UNIT-2'])
  r.wip[0].phase='running'
  assert.equal(submit(r,'receive-output',{}).sent,undefined)
})

test('rework form uses the current dispatch and preserves delivery reference for returns',()=>{
  const r=fixture()
  r.operations.fulfillment.rework=[{id:'RW',wip:'@B1',state:'delivered',prior:'USE'}]
  r.runs=[{token:90,members:['@B1'],worker:'OP',state:'running'}]
  assert.deepEqual(submit(r,'consume-rework',{item:'0',qty:'1',proof:'ACTUAL'}).sent,
    ['consume-rework','RW',90,1,'OP','ACTUAL'])
  assert.deepEqual(submit(r,'return-rework',{item:'0',qty:'2',actor:'0',proof:'BACK',reason:'实退'}).sent,
    ['return-rework','RW',2,'E4','BACK','USE','实退'])
})

test('read-only views expose closure gaps without offering writes',()=>{
  const r=fixture(),calls=[]
  const html=fulfillmentView(r,false,(...args)=>{calls.push(args);return 'WRITE'},(head,rows)=>rows.flat().join(' '),'production')
  assert.ok(html.includes('来料未放行')&&html.includes('尚未入库'))
  assert.equal(calls.length,0)
  assert.equal(fulfillmentView({operations:{}},true,()=>'',()=>''), '')
})
