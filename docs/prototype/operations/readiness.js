import {action,badge,btn,choice,dialog,esc,head,note,pick,props,row,show,switches,table,unique} from './shared.js'
import {types,windowIssue} from './methods.js'

const sum=xs=>xs.reduce((n,x)=>n+x.qty,0)
const amount=(n,unit)=>n.toLocaleString('zh-CN')+' '+unit
const qty=(x,job)=>amount(sum(x.uses.filter(u=>!job||u.job===job)),x.unit)
const label=x=>x.unit?x.id+'　'+x.label:x.id
const kind=x=>types[x.kind]||(x.kind==='make'?'自制件':'外购料')
const openingDelta=x=>x.lots.length?sum(x.uses)-sum(x.lots):null
const hasJob=(x,j)=>x.jobs.includes(j)

// Only total nominal rates and index explicit links. No allocation, qualification,
// calendar mapping, substitute materials, or production readiness verdicts.
export function ledger(s){
  const materials=new Map(),resources=new Map()
  for(const job of s.jobs){
    const p=s.catalog.products.find(p=>p.id===job.sku)
    const r=p?.routes.find(r=>r.id===job.recipe)
    if(job.definition!==s.definition||!r||p.unit!==job.unit)return null
    for(const m of r.requirements.materials){
      if(!materials.has(m.id))materials.set(m.id,{id:m.id,label:m.label,kind:m.kind,unit:m.unit,uses:[],lots:s.catalog.opening.filter(l=>l.id===m.id)})
      materials.get(m.id).uses.push({...m,job,qty:m.per*job.qty})
    }
    for(const op of r.requirements.operations)for(const {name,kind} of op.needs){
      if(!resources.has(name))resources.set(name,{id:name,kind,uses:[],assets:s.catalog.assets.filter(a=>a.pool===name),windows:[]})
      const group=resources.get(name)
      group.uses.push({job,...op})
      if(op.path.length===1&&r.steps.filter(step=>step.name===op.step).length===1){
        group.windows.push(...s.windows.filter(w=>w.id===job.id&&w.step===op.step&&group.assets.some(a=>a.id===w.asset)))
      }
    }
  }
  const lists=[[...materials.values()],[...resources.values()]]
  for(const list of lists)for(const x of list)x.jobs=unique(x.uses.map(u=>u.job))
  return lists
}

export function reviewEntry(s){
  const data=ledger(s)
  if(!data)return note('存在无法核对的制造定义、产品、单位或工艺，未汇总需求。','warn')
  const [materials,resources]=data
  return `<div class="review-entry"><b>生产条件核对<small>现场可用量待核实</small></b>${action('ready',`物料齐套　${materials.length} 种`,'Package','sub',0)}${action('ready',`生产资源　${resources.length} 组`,'Wrench','sub',1)}</div>`
}
function materialFacts(x,compare){
  const gross=qty(x),delta=openingDelta(x)
  const opening=compare?(delta===null?note('模型未列该料期初批，不能按零库存计算。'):
    `<div class="opening-proof">${head('教学期初对照',badge(delta>0?'少 '+amount(delta,x.unit):'账面数量不低于毛需求','cool'),2)}${props(x.lots.map(l=>[l.lot,amount(l.qty,x.unit)]))}<b>期初合计 ${amount(sum(x.lots),x.unit)}，对照全计划 ${gross}</b><small>假设只用这些期初批，各计一次。不含补料，不抵扣自制件库存，不表示已放行或已分配。</small></div>`):''
  return `<div class="strip"><strong>${label(x)}</strong>全计划毛需求 ${gross}　/　${kind(x)}</div>${opening}`+
    note('净缺口待核实。缺少已分配量、放行可用量、在制和其他预留。','warn')+
    '<small>待检、预计到料及最迟用料时间未提供。交期不能替代需料时间。</small>'
}
const hours=ms=>ms/3600000+' h'
function resourceFacts(x,s){
  const question=({machine:'设备维护、故障与占用',skill:'人员资格、出勤与并行指派',fixture:'工装适配、检定与占用',tool:'工具适配、寿命与占用'})[x.kind]
  return `<div class="strip"><strong>${x.id}</strong>${kind(x)}要求　/　${x.jobs.length} 张关联工单</div>`+
    note(`${question}待核实。缺少批准日历和已有承诺，不能判断可用工时。`,'warn')+
    head('同组资源登记','<small>模型班次，不是排班</small>',2)+
    (x.assets.length?x.assets.map(({id,place,shift})=>`<div class="ready-asset"><b>${id}　${place}</b><small>${shift.name}　每 ${hours(shift.period)} 开放 ${hours(shift.duration)}，起点偏移 ${hours(shift.offset)}</small></div>`).join(''):note('未找到同组登记，不等于没有合格资源。'))+
    (x.windows.length?head('外部指定窗口','<small>未计入现场占用</small>',2)+x.windows.map(w=>{
      const issue=windowIssue(s.jobs.find(j=>j.id===w.id),w)
      return btn('readyWindow',s.windows.indexOf(w),`<span>${esc(w.id)}　${w.asset}　${w.step}${w.frozen?'　冻结':''}<small>${w.date}　${w.start}–${w.end}</small></span>${issue?badge('窗口冲突','wait'):'定位窗口'}`,'listbtn',`aria-label="定位窗口 ${esc(w.id)} ${w.asset} ${w.step} ${w.start}${issue?' 窗口冲突':''}"`)
    }).join(''):note('未提供该组资源的指定窗口，不能据此认定空闲。'))
}
function related(x,s){
  return head('关联工单',`<small>全计划 ${x.jobs.length} 单</small>`,2)+x.jobs.map(j=>{
    const lines=x.uses.filter(u=>u.job===j)
    const facts=x.unit?lines.map(u=>`${u.path.join(' → ')} → ${x.id}　${j.qty} × ${u.per} = ${amount(u.qty,x.unit)}${x.kind==='make'?'　'+(u.source||'来源工艺待核对'):''}`):
      unique(lines.map(u=>`${u.path.join(' → ')}　${u.recipe} / ${u.step}`))
    return `<div class="ready-job">${head(esc(j.id),btn('readyJob',s.jobs.indexOf(j),'查看工单','link'),2)}<b>${j.sku}　${j.qty} ${j.unit}　${j.recipe}</b><small>交期 ${esc(j.end.replace('T',' '))}</small>${facts.map(t=>`<p>${t}</p>`).join('')}</div>`
  }).join('')
}

export function openReview(s,mode,window=null,previous=null){
  const data=ledger(s),current=s.jobs.find(j=>j.id===s.current)
  if(!current||!data)return show('生产条件核对',note('当前工单依据不完整，请核对原计划。','warn'))
  const unresolved=data[0].filter(x=>x.kind==='make'&&x.uses.some(u=>!u.source))
  const canCompare=data[0].some(x=>x.lots.length)
  const matched=window&&data[1].find(x=>x.windows.includes(window))
  const v=previous||{mode,scope:'all',kind:'',query:'',compare:false,chosen:[null,matched?.id],detail:!!matched,top:0}
  const narrow=()=>matchMedia('(max-width:900px)').matches
  show('生产条件核对',`<div class="readiness"><small>${esc(s.title)}　修订 ${s.rev}　/　${esc(s.definition)}　/　${s.jobs.length} 张工单</small><div class="ready-tools"></div><div class="ready-split"><div class="ready-list"></div><div class="ready-info" tabindex="-1"></div></div></div>`)
  const root=dialog.querySelector('.readiness'),list=root.querySelector('.ready-list'),info=root.querySelector('.ready-info')
  const selected=()=>data[v.mode].find(x=>x.id===v.chosen[v.mode])
  const grid=()=>list.querySelector('.grid')
  const focusItem=()=>list.querySelector('[aria-pressed=true]')?.focus()
  function tools(){
    const categories=unique(data[v.mode].map(x=>x.kind)).map(k=>[k,kind({kind:k})])
    const explanation=v.mode?'仅列主工艺和指定的自制件工艺。同组登记不代表合格或可用。':v.compare?'对照全计划毛需求和教学期初数量，未列的物料不按零算。不是现场净缺口。':'按定额逐层展开毛需求，未扣库存、未计损耗或整批取整。各层数量不相加。'
    root.querySelector('.ready-tools').innerHTML=`<div class="line">${switches('readyMode',['物料齐套','生产资源'],v.mode)}${!v.mode&&canCompare?choice('opening',1,'对照模型期初',Number(v.compare),'sub'):''}</div>`+
      `<small>${explanation}</small>`+(v.mode&&unresolved.length?note('以下自制件有未指定来源的用量，相关下级工序未纳入：'+unresolved.map(x=>x.id).join('、'),'warn'):'')+
      `<div class="ready-filters">${pick('range','核对范围',[['all','全计划'],['current','本单所需 '+current.id],['shared','多单共用'],...(!v.mode&&v.compare?[['short','期初少于毛需求']]:[])],v.scope)}${pick('category','核对类别',[['',v.mode?'全部类别':'全部物料'],...categories],v.kind)}<input type="search" placeholder="${v.mode?'能力、资源编号、工序':'料号、名称、上级件'}" aria-label="查找核对项" value="${esc(v.query)}">${btn('readyClear','','重置','sub')}</div>`
  }
  function results(){
    const rows=data[v.mode].filter(x=>{
      const uses=v.scope==='current'?x.uses.filter(u=>u.job===current):x.uses
      const terms=v.mode?[x.id,...x.assets.map(a=>a.id),...uses.map(u=>u.step)]:[x.id,x.label,...uses.flatMap(u=>u.path)]
      return (!v.kind||x.kind===v.kind)&&(v.scope==='all'||v.scope==='current'&&hasJob(x,current)||v.scope==='shared'&&x.jobs.length>1||v.scope==='short'&&openingDelta(x)>0)&&terms.some(t=>t.toLowerCase().includes(v.query.trim().toLowerCase()))
    })
    const active=selected(),outside=active&&!rows.includes(active)
    const headings=v.mode?['能力要求','同组登记','指定窗口','关联工单']:['物料 / 编码','本单用量','全计划毛需求',v.compare?'期初对照':'关联工单']
    const compact=v.mode?['能力要求','登记','窗口','工单']:['物料 / 编码','本单','全计划',v.compare?'期初':'工单']
    const body=rows.map(x=>{
      const delta=v.mode?null:openingDelta(x)
      const first=choice('readyItem',x.id,`<b>${x.label||x.id}</b><small>${kind(x)}${x.unit?'　'+x.id:''}</small>`,active?.id,'name')
      const count=x.jobs.length+' 单'
      return row(v.mode?[first,x.assets.length?x.assets.length+' 项':'未列',x.windows.length?x.windows.length+' 个':'未提供',count]:[first,hasJob(x,current)?qty(x,current):'—',`<b>${qty(x)}</b>`,!v.compare?count:delta===null?'未列':delta>0?badge('少 '+amount(delta,x.unit),'wait'):amount(sum(x.lots),x.unit)],x===active)
    })
    const headers=headings.map((h,i)=>`<span>${h}</span><span aria-hidden="true">${compact[i]}</span>`)
    list.innerHTML=`<div class="line" role="status"><small>${rows.length} 项　/　本单 ${esc(current.id)}</small><small>筛选不改变全计划合计</small></div>`+(outside?btn('readyPin','','原选 '+label(active)+' 不在筛选内，定位原项','link'):'')+(rows.length?table(headers,body,'ready-table'):note('没有匹配项，请调整筛选条件。'))
  }
  function details(){
    const x=selected()
    root.classList.toggle('reading',v.detail&&!!x)
    info.innerHTML=x?action('readyList','返回清单','ArrowLeft','sub ready-back')+(v.mode?resourceFacts(x,s):materialFacts(x,v.compare))+related(x,s):
      `<div class="strip"><strong>${v.mode?'核对可用条件':'净缺口待核实'}</strong>选择左侧${v.mode?'能力组':'物料'}，查看全计划关联工单。</div>`+
      (v.mode?props([['已给工序窗口',s.windows.length?s.windows.length+' 个':'未提供'],['现场占用与维护','未接入'],['资格与批准日历','未接入']])+note('在制造推演中核对停机与既定窗口的重叠。没有现场截面，不能确认交付能力。'):
        props([['已分配与可用库存','未接入'],['待检与预计到料','未接入'],['在制与已有承诺','未接入']])+note(canCompare?'可对照教学模型中的期初批数和数量，不将其视为现场可用库存。':'向仓储核实放行与预留，向生产核实在制。缺少凭据不等于库存为零。'))
  }
  function reset(){v.query='';v.kind='';v.scope='all';v.top=0;tools();results()}
  function restoreList(){
    if(grid())grid().scrollTop=v.top
    if(v.detail&&narrow())info.querySelector('.ready-back').focus()
    else if(selected())focusItem()
  }
  root.oninput=e=>{if(e.target.type==='search'){v.query=e.target.value;results()}}
  root.onchange=e=>{
    const key=e.target.dataset.field
    if(!key)return
    v[key==='range'?'scope':'kind']=e.target.value;results()
  }
  root.onclick=e=>{
    e.stopPropagation()
    const el=e.target.closest('[data-go]')||e.target.closest('tr')?.querySelector('button')
    if(!el)return
    const {go,id}=el.dataset
    switch(go){
      case 'readyMode':
        if(v.mode===+id)return
        v.mode=+id;v.detail=false;reset();details();root.querySelector('.switches [aria-pressed=true]').focus();break
      case 'opening':
        v.compare=!v.compare;if(v.scope==='short')v.scope='all'
        tools();results();details();root.querySelector('[data-go=opening]').focus();break
      case 'readyClear':reset();root.querySelector('input').focus();break
      case 'readyPin':reset();focusItem();break
      case 'readyItem':
        v.top=grid().scrollTop;v.chosen[v.mode]=id;v.detail=true
        results();details();info.scrollTop=0;restoreList();break
      case 'readyList':v.detail=false;root.classList.remove('reading');restoreList();break
      case 'readyWindow':case 'readyJob':
        if(!narrow())v.top=grid()?.scrollTop||0
        v.infoTop=info.scrollTop;v.trigger=`[data-go=${go}][data-id="${id}"]`
        dialog.close();document.dispatchEvent(new CustomEvent('reviewJump',{detail:{state:v,index:+id,schedule:go==='readyWindow'}}));break
    }
  }
  tools();results();details();restoreList();info.scrollTop=v.infoTop||0
  if(previous&&v.trigger)info.querySelector(v.trigger)?.focus({preventScroll:true})
}
