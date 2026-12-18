import test from 'node:test'
import assert from 'node:assert/strict'
import {activityWindows,detailSpec,liveTime,sample,watchAt} from '../web/twins.js'

const drive={machine:'P',token:9,working_ms:450,active:true}
const machine=(repeat='loop')=>({asset:'P',token:9,state:'running',drive,
  twins:[{motions:[{period:1000,repeat}]}]})

test('a pose is a function of working time, even across pause, restart and backward seek',()=>{
  const m=machine()
  assert.deepEqual(sample(m,2100,2350),{phase:.7,elapsed:700,active:true})
  assert.equal(sample(m,2100,1200).elapsed,450)
  assert.equal(sample(m,2100,2650).phase,0)
  for(const state of ['paused','unknown','down','inspecting']){
    const stopped={...m,state,drive:{...drive,active:false}}
    assert.deepEqual(sample(stopped,950,30000),{phase:.45,elapsed:450,active:false})
  }
  assert.equal(sample(m,2100,2350).phase,.7)
})
test('never borrow the previous token, another machine or an unassigned model',()=>{
  const m=machine()
  for(const change of [{token:8},{asset:'Q'},{drive:undefined},{twins:[]},{twins:[{motions:[]}]}])
    assert.deepEqual(sample({...m,...change},0,3200),{phase:0,elapsed:0,active:false})
  assert.equal(sample({...m,state:'down'},0,1200).active,false)
})
test('single stroke stops at the last frame, swing returns and loops wrap',()=>{
  const stroke=machine('once')
  assert.deepEqual(sample(stroke,0,900),{phase:1,elapsed:1350,active:false})
  assert.deepEqual([50,300,550,800].map(ms=>sample(machine('swing'),0,ms).phase),[1,.5,0,.5])
  assert.equal(sample(machine(),0,800).phase,.25)
})
test('live rendering uses the server epoch and freezes without fresh observations',()=>{
  const observed={server:172800000,received:120}
  assert.equal(liveTime(observed,173.5),172800053)
  assert.equal(liveTime(observed,5621),null)
  assert.equal(liveTime(null,120),null)
  assert.equal(liveTime({server:172806000,received:6120},6200),172806080)
})
test('1x watch selects the current or next committed interval, including a resumed token',()=>{
  const f=(time_ms,...drives)=>({time_ms,scene:{drives}})
  const windows=activityWindows([f(0,drive),f(0),f(50,drive),f(60,drive),
    f(70,{...drive,active:false}),f(90,drive),f(100,{...drive,token:10}),f(120),
    f(130,{...drive,machine:'Q'})])
  const list=windows.get('P')
  assert.deepEqual(list,[{start:50,end:70,token:9},{start:90,end:100,token:9},{start:100,end:120,token:10}])
  assert.deepEqual([0,60,70,90,100,130].map(ms=>watchAt(list,ms,130)),[50,50,90,90,100,50])
  assert.equal(watchAt(windows.get('Q'),0,130),undefined)
  assert.equal(watchAt(windows.get('Z'),0,130),undefined)
})
test('imported assemblies retain native proportions and rest on the floor',()=>{
  const o={width:3000,height:1200,depth:1800,x:1500,z:900,clip:{index:4},
    rig:{min:[-1,.1,-2],max:[1,1.1,2],source:'catalog',index:5}}
  const spec=detailSpec(o,.5)
  assert.deepEqual(spec.slice(0,9),[5,4,.5,1500,0,900,450,450,450])
  assert.equal(spec[10],-.1)
})
