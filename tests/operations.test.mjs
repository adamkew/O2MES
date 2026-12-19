import test from 'node:test'
import assert from 'node:assert/strict'
import {operationsAction,operationsView} from '../web/operations.js'
import {deviceBoard} from '../web/device-board.js'

test('controller permission and suspended work never animate an executing machine',()=>{
  const cycle={token:7,machine:'M',job:'J',piece:'P'}
  const run={token:7}
  const model={assets:[{id:'M',pool:'线'}]}
  const status={ir:[{device:true}],device_bindings:[{machine:'M'}],device_cycles:[cycle],runs:[run],
    operations:{jobs:[]},activity:{in_transit:0}}
  for(const [frame,phase,equipment_state,busy,label] of [
    ['queued','permitted','Starting',false,'已许可，待设备开工'],['start','running','Execute',true,'执行中'],
    ['start','paused','Held',false,'已暂停'],['start','unknown','Unknown',false,'失联待复核']]){
    cycle.phase=frame
    Object.assign(run,{phase,equipment_state,state:phase==='permitted'?'running':phase})
    const html=deviceBoard({model,status})
    assert.ok(html.includes(`data-busy="${busy}"`)&&html.includes(label),html)
  }
})

function fixture(){
  const job={id:'MO-1',recipe:'R1',part:'RING',priority:40,phase:'running',qty:2,good:0,
    unit:'件',schedule:'ERP',held_qty:0,scrapped_qty:0,deliverable_qty:0,makeup_qty:0,uncovered_qty:2,
    corrections:[],resource_actuals:[],material_actuals:[]}
  const operations={jobs:[job],repairs:[],capabilities:[],measurements:[],decisions:[],counts:[],
    enterprise:'制造企业',site:'甲车间',staged:[{job:'MO-1',token:7,lot:'@B1',sku:'RAW',
      source:'L',qty:2,policy:'scan',worker:'P',scanned:false}]}
  return {operations,events:[],model:{operations:[{warehouse:'库管'}],executions:[{planner:'LEAD'}],
    parts:[{id:'RING',bom:[{part:'RAW',qty:1}]},{id:'ALT',bin:'RM'}]},
    runs:[{token:7,state:'accepted'}],wip:[{id:'@B1',sku:'RING',qty:2,order:'MO-1',phase:'running',issued:'staged',missing:[]}],
    stock:[],recalls:[]}
}
function submit(r,k,data){
  const initial={}
  let sent
  operationsAction(k,r,{
    modal:(title,html,ok,action)=>action?.({...initial,...data}),
    choose:(name,label,items)=>{initial[name]=items[0];return ''},
    number:()=>'',command:cmd=>{sent=cmd}
  })
  return sent
}
function render(r,live){
  const el={}
  operationsView(el,r,live,{ctrl:(action,label,key)=>'['+action+'='+key+']',table:(headers,rows)=>[headers,...rows].join(' ')})
  return el.innerHTML
}

test('simulation shows execution evidence and leaves command buttons to live mode',()=>{
  const r=fixture()
  r.events=[{seq:10,time_ms:1100,event:['joined','@B2','@B4',1]}]
  r.operations.jobs[0].resource_actuals=[{crew:[{resource:'P',employee:'E1',certificate:'cert-A'},
    {resource:'S',employee:'E2',certificate:'cert-B'}],step:'车削',token:7,lots:['@B1'],consume_at:'scan',outcome:'accepted'}]
  const history=render(r,false)
  for(const value of ['并行汇合','cert-A','cert-B','扫码齐套时','待开工'])assert.ok(history.includes(value))
  assert.ok(!history.includes('ops-task'))
  assert.ok(render(r,true).includes('[ops-task=scan-material]'))
  assert.deepEqual(submit(r,'scan-material',{source:' L ',qty:'2',ref:'SCAN'}),['scan-material',7,'@B1','L',2,'P','SCAN'])
  r.runs[0].state='pending'
  assert.deepEqual(submit(r,'withdraw-dispatch',{ref:'DOC'}),['withdraw-dispatch',7,'LEAD','DOC'])
  assert.equal(submit(r,'scan-material',{}),undefined)
  assert.ok(!render(r,true).includes('[ops-task=settle-kit]'))
  Object.assign(r.runs[0],{settleable:true,members:['@B1'],qty:2})
  r.operations.staged=[]
  assert.ok(render(r,true).includes('[ops-task=settle-kit]'))
  assert.deepEqual(submit(r,'settle-kit',{ref:'REC',returned:'1'}),['settle-kit',7,'LEAD',1,'REC'])
})

test('job adjustments use the responding job identity and integer quantities',()=>{
  const r=fixture()
  assert.deepEqual(submit(r,'reprioritize-job',{priority:'55',reason:'急件'}),['reprioritize-job','MO-1',55,'急件'])
  assert.deepEqual(submit(r,'resize-job',{qty:'42',reason:'追单'}),['resize-job','MO-1',42,'追单'])
  assert.equal(submit(r,'short-close-job',{reason:'提前结束'}),undefined)
  r.operations.jobs[0].can_withdraw=true
  r.wip[0].phase='waiting'
  assert.deepEqual(submit(r,'short-close-job',{reason:'提前结束'}),['short-close-job','MO-1','提前结束'])
  Object.assign(r.operations.jobs[0],{phase:'completed',makeup_available_qty:1})
  assert.deepEqual(submit(r,'makeup-job',{replacement:'MO-2',qty:'1',reason:'补产'}),['makeup-job','MO-1','MO-2',1,'补产'])
})

test('substitute approval filters expired, undersized, out-of-bin and held stock',()=>{
  const r=fixture()
  r.model.substitutes=[{requiredSku:'RAW',replacementSku:'ALT',approverAsset:'LEAD'}]
  Object.assign(r.wip[0],{phase:'waiting',issued:'no',missing:[{sku:'RAW',qty:2}]})
  const b={sku:'ALT',qty:2,bin:'RM'}
  r.stock=[{...b,lot:'A',expired:true,expires:100},{...b,lot:'B',held:true},{...b,lot:'C',qty:1},{...b,lot:'D',bin:'OTHER'}]
  assert.ok(render(r,true).includes('已到期'))
  assert.equal(submit(r,'approve-substitute',{}),undefined)
  r.stock.push({...b,lot:'E'})
  assert.deepEqual(submit(r,'approve-substitute',{reason:'合格替料'}),['approve-substitute','@B1','RAW','E','LEAD','合格替料'])
})
