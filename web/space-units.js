import {bounds,conflict} from './layout-model.js'
import {bindBehavior} from './coordination-model.js'

export const factory='@factory'
export const kinds={shop:'车间',line:'产线',station:'工位',device:'设备'}
const parents={shop:'factory',line:'shop',station:'line',device:'station'}
const frameKey='o2mes.space.frame.v1'
const sourceKey='o2mes.space.template.v1'
const fail=text=>{throw Error(text)}
function number(v,min=0){
  if(!/^\d+$/.test(String(v))||+v<min||+v>1000000)fail(`尺寸或坐标应为 ${min} 至 1000000 的整数毫米。`)
  return +v
}
function name(v){
  const key=String(v??'').trim()
  if(!key||key==='-'||key===factory||[...key].length>100||/[\u0000-\u001f]/.test(key))fail('请输入 1 至 100 字的有效编号或名称。')
  return key
}
function unique(rows,value,field='id'){
  const key=name(value)
  if(rows.some(r=>r[field]===key))fail(`编号重复：${key}。请换用其他前缀。`)
  return key
}
function put(model,id,label,owner,value){
  let a=model.attributes.find(a=>a.id===id)
  if(!a)model.attributes.push(a={id,label,scope:'place',datatype:'text',required:'optional',entries:[]})
  if(a.scope!=='place'||a.datatype!=='text'||a.required!=='optional')fail('项目已有其他用途的同名扩展字段：'+id)
  const old=a.entries.find(e=>e.owner===owner)
  if(old)old.value=value
  else a.entries.push({owner,value})
}
const rect=({x,z,width,depth})=>({left:x,top:z,right:x+width,bottom:z+depth})
const inside=(box,b)=>b.left>=box.x&&b.top>=box.z&&b.right<=box.x+box.width&&b.bottom<=box.z+box.depth
function parseFrame(value){
  const parts=value.split(',')
  if(parts.length!==4)fail('局部图框格式不正确，请核对项目扩展字段。')
  const [x,z,width,depth]=parts.map((v,i)=>number(v,i<2?0:100))
  return {x,z,width,depth}
}
function frame(model,id,{x,z,width,depth}){
  put(model,frameKey,'空间图框 X,Z,宽,深 (mm)',id,[x,z,width,depth].join(','))
}
// Only drawing frames are stored as place annotations. The machine position
// is ALWAYS the native factory centre, including in a deeply nested line.
export function spaceIndex(model){
  const layout=model.layouts[0],root={id:factory,kind:'factory',x:0,z:0,width:layout.width,depth:layout.depth}
  const areas=new Map([[factory,root]])
  for(const p of model.places)if(['shop','line','station'].includes(p.kind))areas.set(p.id,{...p})
  for(const a of areas.values())Object.assign(a,{children:[],machines:[],members:[a.id]})
  for(const a of areas.values())if(a!==root)(areas.get(a.parent)||root).children.push(a)
  const hosts=new Map(model.assets.map(a=>[a.id,a.place]))
  for(const b of layout.machines)(areas.get(hosts.get(b.asset))||root).machines.push(b)
  const values=k=>new Map((model.attributes.find(a=>a.id===k)?.entries||[]).map(e=>[e.owner,e.value]))
  const frames=values(frameKey),versions=values(sourceKey)
  function visit(a){
    for(const child of a.children){visit(child);a.machines.push(...child.machines);a.members.push(...child.members)}
    if(a===root)return
    a.version=versions.get(a.id)
    if(frames.has(a.id))Object.assign(a,parseFrame(frames.get(a.id)))
    else{
      // This is a temporary view of known contents, NOT a surveyed wall.
      const ranges=a.machines.map(bounds).concat(a.children.filter(c=>!c.empty).map(rect))
      a.auto=true;a.empty=!ranges.length
      const edge=(axis,fn,limit)=>ranges.length?fn(...ranges.map(r=>r[axis])):limit
      const x=Math.floor(edge('left',Math.min,0)),z=Math.floor(edge('top',Math.min,0))
      Object.assign(a,{x,z,width:Math.ceil(edge('right',Math.max,root.width))-x,depth:Math.ceil(edge('bottom',Math.max,root.depth))-z})
    }
  }
  visit(root)
  for(const a of areas.values())if(a.empty){const p=areas.get(a.parent)||root;Object.assign(a,{x:p.x,z:p.z,width:p.width,depth:p.depth})}
  return areas
}
export function validateSpace(model){
  const areas=spaceIndex(model),layout=model.layouts[0],all=[...layout.machines,...layout.racks].map(b=>({...b,id:b.asset??b.bin}))
  const error=conflict(layout,all,all)
  if(error)fail(error)
  for(const a of areas.values()){
    if(a.auto)continue
    for(const child of a.children)if(!child.empty&&!inside(a,rect(child)))fail(`${child.id} 超出 ${a.id===factory?'全厂':a.id} 图框，请调整位置或扩大图框。`)
    for(const b of a.machines)if(!inside(a,bounds(b)))fail(`${b.asset} 超出 ${a.id} 图框，请调整位置或扩大图框。`)
  }
}
export const blocks=[['shop','空车间',8000,5000,0],['line','空产线',6000,3000,0],['line','双工位产线',6000,3000,2],['station','装配工作站',2800,2200,1],['station','空工位',2800,2200,0],['device','工位设备',2000,1400,1]].map(([kind,name,width,depth,count])=>{
  const root='单元',places=kind==='device'?[]:[{id:root,kind}],equipment=[],machines=[]
  for(let i=0;i<count;i++){
    const place=count===2?`${i+1}站`:root,id=`M${i+1}`,bench=kind==='station'||i===1
    if(count===2)places.push({id:place,kind:'station',parent:root})
    equipment.push({id,place,pool:`能力${i+1}`,provides:[],capabilities:[]})
    machines.push({asset:id,x:count===2?1500+i*3000:width/2,z:depth/2,width:2000,depth:1400,height:1800,turn:0,shape:bench?'bench':'mill',twins:bench?[{profile:'bench-v1',motions:[]}]:[]})
  }
  return {root,kind,name,places,equipment,machines,lanes:[],frames:places.length?[{owner:root,value:`0,0,${width},${depth}`}]:[],people:0,external:0}
})
export function templateBox(t){
  if(t.kind==='device')return {x:0,z:0,width:t.machines[0].width,depth:t.machines[0].depth}
  const a=spaceIndex({layouts:[{machines:t.machines,width:4000,depth:3000}],places:t.places.map(p=>p.id===t.root?{...p,parent:factory}:p),assets:t.equipment,attributes:[{id:frameKey,entries:t.frames}]}).get(t.root)
  return {x:a.x,z:a.z,width:a.width,depth:a.depth}
}
export const compatible=(t,a)=>parents[t.kind]===a.kind
export function internalLinks(t){
  const ports=t.behavior?.ports||[],pool=id=>t.equipment.find(a=>a.id===id)?.pool
  return t.lanes.filter(l=>l.enabled==='on'&&ports.some((p,i)=>p.machine===pool(l.origin)&&ports[i+1]?.machine===pool(l.destination)))
}
function add(model,scope,t,input){
  if(!compatible(t,scope))fail(`请先进入${kinds[parents[t.kind]]||'工厂'}再放置${kinds[t.kind]}。`)
  const prefix=name(input.prefix),org=model.operations[0],layout=model.layouts[0],box=templateBox(t)
  const x=scope.x+number(input.x),z=scope.z+number(input.z),dx=x-box.x,dz=z-box.z
  const width=number(input.width??box.width,100),depth=number(input.depth??box.depth,100)
  if(!inside(scope,rect({x,z,width,depth})))fail('放置超出当前图框，请调整坐标或先扩大图框。')
  const place=id=>id===t.root?prefix:`${prefix}-${id}`
  const remap=id=>`${prefix}-${id}`
  const asset=id=>t.kind==='device'?prefix:remap(id)
  for(const p of t.places){
    const id=unique(model.places,place(p.id))
    model.places.push({id,kind:p.kind,parent:p.id===t.root?scope.id:place(p.parent)})
  }
  if(t.kind!=='device'){
    if(scope.id===factory&&org)org.areas.push({id:unique(org.areas,prefix+'区域'),root:prefix})
    frame(model,prefix,{x,z,width,depth})
    if(t.revision)put(model,sourceKey,'工程模板版本',prefix,`${t.uid} / v${t.revision}`)
    for(const e of t.frames)if(e.owner!==t.root){const f=parseFrame(e.value);frame(model,place(e.owner),{...f,x:f.x+dx,z:f.z+dz})}
  }
  const pools=new Map()
  for(const [i,a] of t.equipment.entries()){
    if(!model.shifts.some(s=>s.id===input.shift))fail('请选择目标项目的班次。')
    if(!pools.has(a.pool)){
      const key=unique(model.pools,remap(a.pool))
      model.pools.push({id:key,kind:'machine'});pools.set(a.pool,key)
    }
    const id=unique(model.assets,asset(a.id))
    model.assets.push({id,pool:pools.get(a.pool),place:t.kind==='device'?scope.id:place(a.place),shift:input.shift,
      provides:structuredClone(a.provides),capabilities:structuredClone(a.capabilities),qualifications:[]})
    if(org){
      const serial=name(input.serial)+(t.equipment.length>1?`-${i+1}`:'')
      org.physicalAssets.push({id:unique(org.physicalAssets,id+'实物'),equipment:id,serial:unique(org.physicalAssets,serial,'serial')})
    }
  }
  if(input.binding==='apply')bindBehavior(model,t,input,pools,place)
  for(const b of t.machines)layout.machines.push({...structuredClone(b),asset:asset(b.asset),x:b.x+dx,z:b.z+dz})
  const enabled=input.binding==='apply'&&input.logistics==='enable'?internalLinks(t):[]
  for(const l of t.lanes)layout.lanes.push({id:unique(layout.lanes,remap(l.id)),origin:asset(l.origin),destination:asset(l.destination),
    speed:l.speed,slots:l.slots,enabled:enabled.includes(l)?'on':'off',carriers:l.carriers.map(c=>({pool:pools.get(c.pool)}))})
}
// One pure proposal covers all references and the complete subtree. Explicit
// coordinates are offsets from the open drawing, not from the factory origin.
export function proposeSpace(source,scopeId,op){
  const model=structuredClone(source),areas=spaceIndex(model),scope=areas.get(scopeId),layout=model.layouts[0]
  if(!scope)fail('上级位置已变化。')
  if(op.type==='add')add(model,scope,op.template,op)
  else if(op.type==='device'){
    const b=scope.machines.find(b=>b.asset===op.id)
    if(!b)fail('设备不在当前图框内。')
    b.x=scope.x+number(op.x);b.z=scope.z+number(op.z)
    if(op.rotate)b.turn=(b.turn+1)%4
    if(op.assembly){
      b.width=number(op.width,100);b.depth=number(op.depth,100);b.height=number(op.height,100)
      if(b.height>100000)fail('设备高度不能超过 100000 mm。')
      b.twins=structuredClone(op.assembly)
    }
    if(!inside(scope,bounds(b)))fail('设备超出当前图框，请先扩大图框。')
  }else if(op.type==='frame'||op.type==='move'){
    const a=scope.children.find(c=>c.id===op.id)
    if(!a)fail('请选择当前层的子区域。')
    const x=scope.x+number(op.x),z=scope.z+number(op.z)
    if(op.type==='move'){
      const dx=x-a.x,dz=z-a.z
      for(const b of a.machines){b.x+=dx;b.z+=dz}
      for(const id of a.members.slice(1)){
        const c=areas.get(id)
        if(!c.auto)frame(model,id,{...c,x:c.x+dx,z:c.z+dz})
      }
    }
    frame(model,a.id,{x,z,width:number(op.width??a.width,100),depth:number(op.depth??a.depth,100)})
  }else if(op.type==='hall'){
    if(scopeId!==factory)fail('请返回工厂编辑厂房尺寸。')
    layout.width=number(op.width,100);layout.depth=number(op.depth,100)
  }else fail('未知的工程编辑。')
  validateSpace(model)
  return model
}
