import test from 'node:test'
import assert from 'node:assert/strict'
import {dispositionOf,orderLabel,allocation,machineLabel} from '../web/mom.js'
import {operationsAction} from '../web/operations.js'

test('disposition follows token, piece, supersession and reinspection',()=>{
  const resolve=dispositionOf({
    measurements:[{reference:'new',supersedes:'old'}],
    decisions:[{token:1,action:'rework',rejected:[2]},{token:2,action:'accept',rejected:[]},
      {token:3,action:'scrap',rejected:[]}],
    incidents:[{token:4,chosen:'reinspect'}]
  })
  assert.equal(resolve({token:1,piece:1}),'放行')
  assert.equal(resolve({token:1,piece:2,reference:'old'}),'已更正')
  assert.equal(resolve({token:1,piece:2,reference:'new'}),'返工')
  assert.equal(resolve({token:2,piece:2}),'放行')
  assert.equal(resolve({token:3,piece:1}),'整批报废')
  assert.equal(resolve({token:4,piece:1}),'已交接，读数失效')
  assert.equal(resolve({token:5,piece:1}),'未处置')
})

test('closing a job is separate from fulfilling its commitment',()=>{
  assert.equal(orderLabel({short:true,closed:0,good:0}),'已短结')
  assert.equal(orderLabel({closed:0,good:3},{uncovered_qty:1,held_qty:1}),'成品冻结')
  assert.equal(orderLabel({closed:0,good:3},{uncovered_qty:1}),'交付有缺口')
  assert.equal(orderLabel({closed:0,good:3},{uncovered_qty:0}),'已结清')
  assert.equal(machineLabel('Held'),'内部暂停')
  assert.equal(machineLabel('Suspended'),'外部等待')
})

test('physical move confirms the entire quantity and ignores staging, frozen stock and same bin',()=>{
  const stock={lot:'PRE-1',bin:'WIP',sku:'PCBA',unit:'块',qty:5,owners:[{job:'J',qty:3}],can_move:true}
  assert.equal(allocation(stock),'未占用 2 · J 占用 3')
  const r={model:{operations:[{warehouse:'仓管'}],assets:[],parts:[],unitInstances:[],recipes:[],
    places:[{kind:'store',id:'仓库',parent:'@factory'},...['RM','WIP'].map(id=>({kind:'bin',id,parent:'仓库'}))]},
    operations:{capabilities:[{employee:'P07',pool:'仓管'}],physical_lots:[stock,{...stock,lot:'X',can_move:false}]}}
  const data={}
  operationsAction('move-stock',r,{
    choose:(id,label,items)=>{
      assert.equal(items.length,1)
      data[id]=items[0]
      return ''
    },
    modal:(title,html,ok,submit)=>submit(data),
    command:cmd=>assert.deepEqual(cmd,['move-stock','PRE-1','WIP','RM','P07',5])
  })
  assert.match(data.choice,/整批 5 块.*仓库 \/ WIP → 仓库 \/ RM.*J 占用 3/)
})

test('each maintenance order lists only its own eligible verifiers',()=>{
  const r={model:{operations:[{}]},operations:{repairs:[
    {id:'R1',phase:'review',eligible:[]},
    {id:'R2',phase:'review',eligible:['V2']},
    {id:'R3',phase:'review',eligible:['V3']}
  ]}}
  const data={reason:'点检',result:'fail'}
  operationsAction('verify-repair',r,{
    choose:(id,label,items)=>{
      if(id==='choice')assert.deepEqual(items,['R2 · V2','R3 · V3'])
      data[id]=items.at(-1)
      return ''
    },
    modal:(title,html,ok,submit)=>submit(data),
    command:cmd=>assert.deepEqual(cmd,['verify-repair','R3','V3','fail','点检'])
  })
})
