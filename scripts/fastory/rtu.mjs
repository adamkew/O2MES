// Browser boundary for the unmodified upstream Process listener. Use the real
// timer callbacks, including nested 200 ms conveyor acknowledgements. Only the
// service whose ink alarm tripped can be suspended, never the factory clock.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'

export function openSimulator(path,emit){
  const source=readFileSync(path)
  const sha256=createHash('sha256').update(source).digest('hex')
  assert.equal(sha256,'7a97cac4ca76cc289113625800f15dbfd7c621a5722312d0e40800a8fce868ce')
  let now=0, serial=0, current, listener
  const timers=[], elements=new Map()
  function element(id){
    if(!elements.has(id)){
      const attrs={height:44,y:0}
      elements.set(id,{checked:id==='Maintenanc_checkBox',beginElement(){},
        getAttribute:k=>attrs[k],setAttribute:(k,v)=>{attrs[k]=Number.isFinite(+v)?+v:v}})
    }
    return elements.get(id)
  }
  function invoke(service,fn){
    assert.ok(!current)
    current=service
    try{fn()}finally{current=null}
  }
  const zeros=n=>Array(n).fill(0)
  const rows=(n,m)=>Array.from({length:n},()=>zeros(m))
  const state={
    Date:class extends Date {constructor(){super(Date.UTC(2026,11,17,7)+now)}},
    document:{getElementById:element},$:()=>({css(){},ready(){}}),console:{log(){}},
    setInterval(){}, // display refresh only
    setTimeout(fn,ms){
      assert.ok(current&&Number.isFinite(ms)&&ms>=0)
      timers.push({due:now+Math.round(ms),service:current,fn})
    },
    ZonesPresence:rows(12,5), ZonesPresence_Res:zeros(60),
    StopperIndication:rows(12,4), StopperIndication_Res:Array(48).fill(1),
    PalletState:Array.from({length:12},()=>rows(4,7)), PalletState_Res:zeros(336),
    WS_State:rows(12,4), WS_State_Res:zeros(26), RFIDIndication:zeros(12), Ink:rows(12,3),
    RTU:{
      on(topic,fn){assert.equal(topic,'Process');listener=fn},
      emit(topic,data){
        const id=data.ServiceID??data.serviceId
        if(id!==undefined)assert.equal(id,current.id)
        const msg=structuredClone(data)
        if(msg.MSG==='OpreationFinished')current.finished=true
        current.events.push(msg)
        emit({time:now,service:current.id,token:current.token,topic,msg})
      }
    }
  }
  runInNewContext(source.toString(),state,{filename:'Simulator.js',timeout:3000})
  function call(token,args){
    const s={id:String(++serial),token,events:[],finished:false,args}
    emit({time:now,service:s.id,token,topic:'Process',args})
    invoke(s,()=>listener({...args,ServiceID:s.id}))
    assert.ok(s.finished||timers.some(t=>t.service===s),'Unknown FASTory operation')
    return s
  }
  function advance(){
    timers.sort((a,b)=>a.due-b.due)
    assert.ok(timers.length,'No native timer ready')
    now=timers[0].due
    while(timers[0]?.due===now){
      const {service,fn}=timers.shift()
      invoke(service,fn)
    }
  }
  function suspend(s){
    const i=timers.findIndex(t=>t.service===s)
    assert.ok(i>=0&&!s.finished)
    const [pending]=timers.splice(i,1)
    assert.ok(!timers.some(t=>t.service===s)&&pending.due>now)
    const remaining=pending.due-now
    return ()=>{pending.due=now+remaining;timers.push(pending)}
  }
  function later(ms,fn){timers.push({due:now+ms,service:{},fn})}
  return {state,sha256,call,advance,suspend,later,element,
    get now(){return now},get pending(){return timers.length}}
}
