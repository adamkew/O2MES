import {bounds,intersects} from './layout-model.js'
import {allocate} from './coordination-model.js'

// These versions describe construction recipes, not deployed equipment versions.
// Instances become ordinary factory definitions. No template runtime is required.
export const templates=[
  {id:'station',label:'装配工作站',icon:'Box',parent:'line',cells:[{shape:'bench',profile:'bench-v1'}]},
  {id:'robot',label:'机器人单元',icon:'Component',parent:'line',cells:[{shape:'mill'}]},
  {id:'line',label:'双工位产线',icon:'Workflow',parent:'shop',cells:[{shape:'mill'},{shape:'bench',profile:'bench-v1'}]},
  {id:'device',label:'工位设备',icon:'Cpu',parent:'station',cells:[{shape:'mill'}]},
  {id:'lane',label:'搬运通道',icon:'Route'},
  {id:'step',label:'复用资源加工',icon:'Plus'}
].map(t=>({...t,version:1}))
export const fields={qty:'当前批量',orderQty:'订单数量',priority:'订单优先级',retry:'返工累计次数'}
export const comparisons={eq:'=',lt:'<',ge:'≥'}
export const describe=b=>`${fields[b.field]} ${comparisons[b.operator]} ${b.value}`
// Integer intervals over one operand. A partially overlapping rule is still
// meaningful (first match wins), but a wholly shadowed one cannot be taken.
function shadowed(prior,rule){
  const interval=({operator,value})=>operator==='eq'?[value,value]:operator==='lt'?[-Infinity,value-1]:[value,Infinity]
  let [lo,hi]=interval(rule)
  const ranges=prior.filter(b=>b.field===rule.field).map(interval).sort((a,b)=>a[0]-b[0])
  for(const [left,right] of ranges){
    if(left>lo)break
    if(right>=hi)return true
    lo=Math.max(lo,right+1)
  }
  return false
}
function check(ok,message){if(!ok)throw Error(message)}
function id(value){
  const name=String(value??'').trim()
  check(name&&name!=='-'&&name.length<=100&&!/[\u0000-\u001f]/.test(name),'请填写 1 至 100 字的有效名称或编号。')
  return name
}
function number(value,min=1,max=2147483647){
  const n=Number(value)
  check(String(value).trim()&&Number.isSafeInteger(n)&&n>=min&&n<=max,`请输入 ${min} 至 ${max} 的整数。`)
  return n
}
function unique(rows,value,key='id'){
  const name=id(value)
  check(!rows.some(x=>x[key]===name),`编号重复：${name}。请更换编号。`)
  return name
}
function create(schema,type,values){
  const def=schema.entities.find(x=>x.id===type)
  check(def,`当前元模型不支持 ${type}`)
  return {...Object.fromEntries(def.children.map(c=>[c.key,[]])),...values}
}
function place(layout,asset,cell,shape){
  const taken=[...layout.machines,...layout.racks].map(bounds)
  const slot={asset,width:2000,depth:1400,height:1800,turn:0,shape:shape||cell.shape,
    twins:cell.profile?[{profile:cell.profile,motions:[]}]:[]}
  // Try vacant strips beside the existing rectangles. Never stretch a measured hall.
  const candidates=values=>[0,...new Set(values.map(x=>Math.ceil(x/100)*100))].sort((a,b)=>a-b)
  const columns=candidates(taken.map(b=>b.right+200))
  for(const top of candidates(taken.map(b=>b.bottom+200))){
    if(top+slot.depth>layout.depth)break
    for(const left of columns){
      if(left+slot.width>layout.width)break
      const b={...slot,x:left+slot.width/2,z:top+slot.depth/2},r=bounds(b)
      if(!taken.some(rect=>intersects(rect,r))){layout.machines.push(b);return b}
    }
  }
  throw Error('没有容纳 2000 × 1400 mm 轮廓的建议位置。请在制造空间腾出位置再试。')
}
function instantiate(model,schema,template,input){
  const org=model.operations[0],prefix=id(input.prefix)
  check(model.places.some(p=>p.id===input.parent&&p.kind===template.parent),'请先在主数据中建立对应的上级位置。')
  check(model.shifts.some(s=>s.id===input.shift),'请选择设备班次。')
  const addPlace=(key,kind,parent)=>{
    const name=unique(model.places,key)
    model.places.push({id:name,kind,parent});return name
  }
  const parent=template.id==='line'?addPlace(prefix+'线','line',input.parent):input.parent
  return template.cells.map((cell,i)=>{
    const code=template.cells.length===1?prefix:`${prefix}-${i+1}`
    const station=template.id==='device'?parent:addPlace(code+'站','station',parent)
    const pool=unique(model.pools,code+'能力'),asset=unique(model.assets,code)
    model.pools.push({id:pool,kind:'machine'})
    model.assets.push(create(schema,'asset',{id:asset,pool,place:station,shift:input.shift}))
    if(org){
      const serial=id(input.serial)+(template.cells.length>1?`-${i+1}`:'')
      org.physicalAssets.push({id:unique(org.physicalAssets,code+'实物'),equipment:asset,serial:unique(org.physicalAssets,serial,'serial')})
    }
    if(model.layouts.length)place(model.layouts[0],asset,cell,template.id==='device'?input.shape:null)
    return pool
  })
}
function insert(model,schema,recipe,at,input,template){
  const execution=model.executions[0],part=model.parts.find(p=>p.id===recipe.part)
  const pools=template.cells?instantiate(model,schema,template,input):[input.pool]
  const names=pools.map((pool,i)=>{
    check(model.pools.some(p=>p.id===pool&&p.kind==='machine'),'请选择可用的设备能力组。')
    const name=unique(recipe.steps,id(input.name)+(pools.length>1?`-${i+1}`:''))
    const requires=[{pool}]
    if(input.skill){
      check(model.pools.some(p=>p.id===input.skill&&p.kind==='skill'),'人员技能组不存在。')
      requires.push({pool:input.skill})
    }
    const step=create(schema,'op',{id:name,kind:'run',setup:0,cycle:number(input.cycle),capacity:part.lot,rework:'-',limit:0,requires})
    if(execution){
      check(execution.strategies.some(s=>s.id===input.strategy)&&execution.policies.some(p=>p.id===input.policy),'请指定开工策略与异常策略。')
      step.controls=[{strategy:input.strategy,policy:input.policy,standard:'-'}]
    }
    recipe.steps.splice(at+i,0,step)
    return name
  })
  return names[0]
}

// The index of an operation is a rendering detail. Commands resolve IDs within
// the active recipe, and each proposal is isolated from both history and run.
export function compose(source,schema,route,selected,input){
  const model=structuredClone(source),recipe=model.recipes.find(r=>r.id===route)
  check(recipe,'请选择要编辑的工艺版本。')
  const steps=recipe.steps,index=k=>steps.findIndex(o=>o.id===k),i=index(selected),op=steps[i]
  check(op,'所选工序不存在。')
  const {action}=input,template=templates.find(t=>t.id===action)
  let focus=selected,summary
  if(action==='lane'){
    const l=model.layouts[0]
    check(l&&[input.origin,input.destination].every(k=>l.machines.some(m=>m.asset===k)),'请选择两个已有布局的设备。')
    check(input.origin!==input.destination,'通道起点和终点必须不同。')
    check(!l.lanes.some(x=>x.origin===input.origin&&x.destination===input.destination),'已有相同方向的通道，请在制造空间编辑。')
    const enabled=input.enabled==='on'?'on':'off'
    l.lanes.push({id:unique(l.lanes,input.name),origin:input.origin,destination:input.destination,speed:number(input.speed,1,100000),slots:number(input.slots,1,1000),enabled,carriers:[]})
    summary=`${enabled==='on'?'启用':'规划'}搬运 ${input.origin} → ${input.destination}`
  }else if(template?.cells&&input.position==='resource'){
    const pools=instantiate(model,schema,template,input)
    return {model,focus,summary:`${template.label} v${template.version}：仅建资源 ${pools.join('、')}，未绑定工序`}
  }else if(template){
    const oldCount=model.assets.length
    focus=insert(model,schema,recipe,i+(input.position==='before'?0:1),input,template)
    const assets=model.assets.slice(oldCount).map(a=>a.id)
    summary=`${template.label} v${template.version}：${assets.length?assets.join('、')+'；':''}插入 ${focus}${assets.length>1?' 等两道工序':''}`
  }else if(action==='params'){
    op.cycle=number(input.cycle);op.setup=number(input.setup,0);op.capacity=number(input.capacity,1,1000000)
    op.requires.forEach((req,n)=>{
      const pool=input['pool'+n],kind=model.pools.find(p=>p.id===req.pool).kind
      check(model.pools.some(p=>p.kind===kind&&p.id===pool),'请绑定同类型的资源能力组。')
      req.pool=pool
    })
    if(op.kitStandards.length&&input.point!==undefined){
      check(model.places.some(p=>p.id===input.point&&['line','station'].includes(p.kind)),'请选择产线或工位交接点。')
      check(['same-sku','forbidden'].includes(input.exchange),'请选择换批规则。')
      Object.assign(op.kitStandards[0],{point:input.point,exchange:input.exchange})
    }
    summary=`修改 ${selected} 的节拍、资源或交接点`
  }else if(action==='allocation'){
    summary=allocate(model,recipe,input)
  }else if(action==='branch'){
    check(!op.parallels.length&&index(input.to)>i,'条件只能连向后续工序，不能与并行分批共用起点。')
    check(Object.hasOwn(fields,input.field)&&Object.hasOwn(comparisons,input.operator),'请选择判断依据与比较方式。')
    const value=number(input.value,0,1000000)
    check(!op.branches.some(b=>b.field===input.field&&b.operator===input.operator&&b.value===value),'相同条件已经存在。')
    const rule={field:input.field,operator:input.operator,value,to:input.to}
    check(!shadowed(op.branches,rule),'之前的条件已覆盖此范围，此分支无法命中。请先调整原条件。')
    op.branches.push(rule)
    summary=`${selected}：${describe(op.branches.at(-1))} → ${input.to}`
  }else if(action==='parallel'){
    check(!op.branches.length&&!op.parallels.length&&index(input.second)>i+1&&index(input.join)>index(input.second),'并行需要两条非空路径和后续汇合工序，起点不能有其他分支。')
    op.parallels=[{second:input.second,join:input.join}]
    summary=`${selected} 后分批，第二路从 ${input.second} 开始，汇合至 ${input.join}`
  }else if(action==='rework'){
    check(['test','inspect'].includes(op.kind)&&index(input.to)>=0&&index(input.to)<i&&steps[index(input.to)].kind!=='first','检验或测试只能回退至前序非首件工序。')
    op.rework=input.to;op.limit=number(input.limit,1,100)
    summary=`${selected} 不合格 → ${op.rework}，最多 ${op.limit} 次`
  }else if(action==='unlink'){
    if(input.kind==='branch')op.branches.splice(number(input.index,0,op.branches.length-1),1)
    else if(input.kind==='parallel')op.parallels=[]
    else if(input.kind==='rework'){op.rework='-';op.limit=0}
    else throw Error('未知流转关系。')
    summary=`移除 ${selected} 的流转规则`
  }else if(action==='move'){
    const j=i+(input.direction==='up'?-1:1)
    check(steps[j],'已经到达路线边界。')
    ;[steps[i],steps[j]]=[steps[j],steps[i]]
    summary=`调整 ${selected} 顺序`
  }else throw Error('未知组合操作。')
  // Reject broken ordering before drawing; all semantic checks still run in Scheme.
  steps.forEach((s,n)=>{
    if(s.limit)check(index(s.rework)>=0&&index(s.rework)<n,`${s.id} 的返工目标必须在前面。`)
    for(const b of s.branches)check(index(b.to)>n,`${s.id} 的条件目标必须在后面。`)
    for(const p of s.parallels){
      check(n+1<index(p.second)&&index(p.second)<index(p.join),`${s.id} 的并行区间无效。`)
      check(steps.slice(n+1,index(p.join)).every(o=>!o.parallels.length&&!o.branches.length),'并行分路内不能嵌套分支。')
    }
  })
  return {model,focus,summary:route+' / '+summary}
}

// Parallel lanes are contiguous intervals in the kernel. No implicit edge from
// the last operation of the first lane to the first operation of the second.
export function topology(steps){
  const pos=new Map(steps.map((s,i)=>[s.id,i])),next=steps.map((_,i)=>i+1),edges=[]
  const vertices=steps.map((_,i)=>({row:i,lane:0}))
  let row=0
  for(let i=0;i<steps.length;i++){
    vertices[i].row=row++
    const split=steps[i].parallels[0]
    if(!split)continue
    const second=pos.get(split.second),join=pos.get(split.join)
    next[second-1]=join
    for(let j=i+1;j<join;j++)vertices[j]={row:row+(j<second?j-i-1:j-second),lane:j<second?-1:1}
    row+=Math.max(second-i-1,join-second);i=join-1
  }
  steps.forEach((s,i)=>{
    const add=(to,kind,label='')=>edges.push({from:i,to,kind,label})
    if(next[i]<steps.length)add(next[i],'normal')
    if(s.parallels.length)add(pos.get(s.parallels[0].second),'normal')
    else if(steps[next[i]]?.kind==='first'&&next[i]+1<steps.length)add(next[i]+1,'branch','非首件')
    s.branches.forEach((b,k)=>{
      const target=pos.get(b.to),label=(s.branches.length>1?`${k+1}. `:'')+describe(b)
      add(target,'branch',label)
      if(steps[target].kind==='first'&&target+1<steps.length)add(target+1,'branch',label+' · 非首件')
    })
    if(s.limit)add(pos.get(s.rework),'rework',`返工 ≤ ${s.limit} 次`)
  })
  return {vertices,edges}
}
