import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spaceIndex,proposeSpace,templateBox,blocks,factory,validateSpace} from '../web/space-units.js'

const base={places:[],assets:[],pools:[],attributes:[],operations:[{areas:[],physicalAssets:[],people:[]}],shifts:[{id:'白班'}],
  layouts:[{width:30000,depth:12000,machines:[],racks:[],lanes:[],mounts:[]}],recipes:[{id:'P1'}]}
const add=(m,parent,block,prefix,x=0,z=0,more={})=>proposeSpace(m,parent,{type:'add',template:blocks[block],prefix,x,z,shift:'白班',serial:'No-'+prefix,...more})
const shop=add(base,factory,0,'车间',2000,2000)
const line=add(shop,'车间',2,'A',500,500)
const step=(m,scope,op)=>proposeSpace(m,scope,op)

test('层级建造：工厂坐标唯一，重定位车间同时平移下级图框、设备并保留相对位置',()=>{
  assert.deepEqual(shop.operations[0].areas,[{id:'车间区域',root:'车间'}]);assert.equal(shop.assets.length,0)
  const moved=step(line,factory,{type:'move',id:'车间',x:5000,z:6000})
  const a=spaceIndex(moved).get('A')
  assert.deepEqual([a.x,a.z,a.width,a.depth],[5500,6500,6000,3000])
  assert.deepEqual(a.machines.map(b=>[b.x,b.z]),[[7000,8000],[10000,8000]])
  assert.equal(a.machines[1].twins[0].profile,'bench-v1');assert.deepEqual(moved.recipes,base.recipes)
  assert.equal(spaceIndex(line).get('A').machines[0].x,4000)
  const resized=step(moved,'车间',{type:'frame',id:'A',x:0,z:0,width:7000,depth:4000})
  assert.deepEqual(resized.layouts,moved.layouts)
  assert.throws(()=>step(resized,'车间',{type:'frame',id:'A',x:0,z:0,width:100,depth:100}),/超出/)
})

test('空间嵌套：新增独立工位与设备，拒绝跨级、非法尺寸、编号和序列号冲突',()=>{
  const empty=add(shop,'车间',1,'B'),station=add(empty,'B',4,'B1'),device=add(station,'B1',5,'C',300,400)
  assert.equal(device.assets[0].place,'B1');assert.equal(device.layouts[0].machines[0].x,3300)
  assert.throws(()=>add(shop,'车间',5,'C'),/进入工位/)
  assert.throws(()=>add(shop,'车间',2,'C',-1,0),/整数毫米/)
  assert.throws(()=>add(line,'车间',2,'A'),/重复/)
  assert.throws(()=>add(line,'车间',2,'B',0,0,{serial:'No-A'}),/重复/)
  assert.throws(()=>add(line,'车间',2,'C',0,0,{shift:'夜班'}),/班次/)
  assert.throws(()=>step(device,'B1',{type:'device',id:'C',x:1000,z:0}),/超出/)
})

test('跨图框碰撞包含未显示的库位；拒绝时原模型不变，边界接触合法',()=>{
  const m=structuredClone(line);m.layouts[0].racks.push({bin:'A-M1',x:14000,z:4000,width:2000,depth:2000,turn:0})
  const before=structuredClone(m)
  assert.throws(()=>step(m,factory,{type:'move',id:'车间',x:12000,z:2000}),/重叠/)
  assert.deepEqual(m,before)
  validateSpace(step(m,factory,{type:'move',id:'车间',x:7000,z:2000}))
})

test('模板实例重建内部共享能力和搬运引用；保留动作、奇数尺寸和转向，通道关闭',()=>{
  const t=structuredClone(blocks[2]);t.uid='v1-id';t.revision=1;t.equipment[1].pool=t.equipment[0].pool
  t.machines[0].turn=1;t.machines[0].width=2001;t.machines[1].twins[0].motions=[{clip:'a'}]
  t.lanes.push({id:'L',origin:'M1',destination:'M2',speed:200,slots:2,enabled:'on',carriers:[{pool:'能力1'}]})
  const m=add(shop,'车间',2,'V',500,500,{template:t})
  assert.equal(m.pools.length,1);assert.equal(m.assets[1].pool,m.assets[0].pool)
  assert.deepEqual(m.layouts[0].lanes,[{id:'V-L',origin:'V-M1',destination:'V-M2',speed:200,slots:2,enabled:'off',carriers:[{pool:'V-能力1'}]}])
  assert.deepEqual(m.layouts[0].machines[1].twins,t.machines[1].twins)
  assert.equal(spaceIndex(m).get('V').version,'v1-id / v1')
  t.frames=[];assert.deepEqual(templateBox(t),{x:800,z:499,width:4700,depth:2002})
  assert.equal(t.lanes[0].enabled,'on')
})
