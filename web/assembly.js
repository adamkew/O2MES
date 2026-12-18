import {esc} from './ui.js'
import {floorPlan} from './space.js'
import {factoryGeometry,primitives} from './geometry.js'
import {viewport} from './viewport.js'

// Slots follow the allocation order in (mes factory pieces), independent of
// the illustration sequence. Repeated components keep separate identities.
function slots(model,parent,unit){
  const bySlot=new Map(unit?.parts.map(p=>[p.slot,p]))
  const rows=[]
  let slot=0
  for(const [k,need] of parent.bom.entries()){
    const m=model.layouts[0]?.mounts?.find(x=>x.parent===parent.id&&x.component===need.part)
    for(let j=0;j<need.qty;j++){
      const actual=bySlot.get(++slot)
      const sku=actual?.sku??need.part
      const p=model.parts.find(p=>p.id===sku)
      rows.push({slot,actual,sku,id:p.label+(need.qty>1?' '+(j+1):''),qty:need.qty,j,
        nominal:need.part,m:m??{x:0,y:k*24,z:0,width:45,height:20,depth:35,shape:'block',sequence:k+1}})
    }
  }
  return rows.sort((a,b)=>a.m.sequence-b.m.sequence||a.slot-b.slot)
}
function exploded(rows,amount,through,chosen){
  const extent=Math.max(1,...rows.flatMap(({m})=>[Math.abs(m.x)*2+m.width,Math.abs(m.y)*2+m.height,Math.abs(m.z)*2+m.depth]))
  const scale=7600/extent
  return rows.slice(0,through).map((row,i)=>{
    const {m,j,qty}=row,angle=j*2*Math.PI/qty
    const ring=m.shape==='fastener',a=(j-(qty-1)/2)
    const x=m.x+(ring?0:a*(m.width+12))
    const y=m.y+(ring?Math.cos(angle)*38:0)
    const z=m.z+(ring?Math.sin(angle)*38:0)
    // At full explosion use separate, enlarged inspection tiles so even
    // a small fastener is pickable. Only the closed view uses common scale.
    const cols=Math.min(rows.length,Math.ceil(Math.sqrt(rows.length*1.5)))
    const col=i%cols,rowIndex=Math.floor(i/cols),levels=Math.ceil(rows.length/cols)
    const dx=18600/cols,dz=11500/levels
    const tile=Math.min(.76*dx/m.width,.68*dz/m.depth,2700/m.height)
    const blend=(closed,open)=>closed+(open-closed)*amount
    const size=blend(scale,tile)
    return {...row,x:10200+blend(x*scale,(col-(cols-1)/2)*dx),
      y:blend(1350+(y-m.height/2)*scale,300),
      z:6900+blend(z*scale,(rowIndex-(levels-1)/2)*dz),
      width:m.width*size,height:m.height*size,depth:m.depth*size,offset:amount*13,
      turn:0,description:row.id+' · 安装位 '+row.slot,state:row.slot===chosen?'hit':''}
  })
}
function geometry({items}){
  const g=primitives()
  g.box(10200,-95,6900,19200,120,13000,0xcfdeed)
  g.box(10200,-22,6900,19200,26,13000,0xe6eef7)
  for(const o of items){
    const b=g.local(o),accent=o.state?0xf66554:0x397cea
    switch(o.m.shape){
      case 'shaft':case 'disc':case 'fastener':
        b(0,.5,0,1,1,1,'round')
        if(o.m.shape==='fastener'){
          b(.4,.5,0,.24,1.5,1.5,0x455e7f)
          b(.53,.5,0,.04,.78,.78,accent)
          for(let j=0;j<6;j++)b(-.41+j*.085,.5,0,.033,1.16,1.16,'round')
        }else if(o.m.shape==='shaft'){
          for(const s of [-1,1])b(.29*s,.5,0,.16,1.32,1.32,'round')
          b(-.38,.97,0,.22,.2,.23,accent)
        }else{
          b(.48,.5,0,.22,.58,.58,'round')
          b(.60,.5,0,.03,.31,.31,0x29446a)
        }
        break
      case 'board':
        b(0,.5,0,1,1,1,0x14866b)
        for(let i=0;i<11;i++)b(-.41+i*.028,1,.43,.016,.16,.12,0xe5b450)
        b(-.06,1.35,-.05,.19,1.35,.28,0x1d3342)
        b(.38,1.3,-.18,.08,1.4,.33,0xddd9c8)
        break
      case 'housing':
        b(0,.1,0,1,.2,1,0x9daec1)
        for(const s of [-1,1]){
          b(.48*s,.59,0,.04,.82,1,0xbbccde)
          b(0,.59,.47*s,.94,.82,.06,0xb0bfd1)
        }
        break
      default:b(0,.5,0,1,1,1,0x435775);b(-.34,.5,0,.1,1.05,1.03,accent)
    }
    if(o.offset>8)g.box(o.x,25,o.z,o.width*1.08,36,o.depth*1.11,o.state?0xffbaa9:0xc5d5e6)
    if(o.state)b(0,-.1,0,1.08,.045,1.08,accent)
  }
  return g
}
const resultLabel={confirmed:'已确认',possible:'可能涉及',excluded:'当前已排除',insufficient:'证据不足'}
export function assembly(el,inspector,r,input){
  const {model}=r,units=r.execution?.units??[],cases=r.execution?.cases??[]
  const products=model.parts.filter(p=>p.bom.length)
  const source=input.trim()||cases[0]?.source||''
  const match=id=>id?.toUpperCase()===source.toUpperCase()
  const incident=cases.find(c=>match(c.source))
  const swapped=h=>[h.old_lot,h.new_lot,h.old_uid,h.new_uid,...(h.old_components??[])].some(match)
  const contains=p=>match(p.uid)||p.sources.some(match)||p.components?.some(match)
  let unit=units.find(u=>match(u.id)||match(u.uid)||match(u.lot)||incident?.serials.includes(u.id)||
    u.parts.some(contains)||u.history.some(swapped))
  if(!unit&&!incident&&input.trim()){
    el.innerHTML='<div class="empty">没有匹配此编号的单件或召回记录，请输入完整编号。<button class="btn" data-act="fac-page" data-arg="trace">返回批次追溯</button></div>'
    return
  }
  if(!source)unit=units[0]
  let parent=products.find(p=>p.id===unit?.sku)??products.find(p=>p.kind==='finish')??products[0]
  if(parent?.id!==unit?.sku)unit=null
  let gpu,rows,through,chosen,amount=1,impact=false
  if(!parent){el.innerHTML='<p class="empty">当前模型没有装配清单</p>';return}
  const data=units.map(u=>`<option value="${esc(u.id)}">${esc(u.id)} · v${u.revision}${u.held?' · 隔离':''}</option>`).join('')
  el.innerHTML=`<div class="space-editor"><div class="space-bar">
    <button class="btn" data-act="fac-page" data-arg="trace">← 批次追溯</button>
    <select id="assembly-unit" aria-label="成品或设计清单">${data}${products.map(p=>`<option value="bom/${esc(p.id)}">设计 · ${esc(p.label)}</option>`).join('')}</select>
    <button class="btn" id="assembly-mode">召回定位</button></div>
    <div class="space-stage"></div>
    <div id="assembly-guide"><button class="btn" id="prior-slot">上一步</button><b></b>
      <button class="btn" id="next-slot">下一步</button><label>合拢 <input type="range" min="0" max="100" value="100" aria-label="拆解程度"> 展开</label></div></div>`
  const find=s=>el.querySelector(s),stage=find('.space-stage'),select=find('select'),guide=find('#assembly-guide')
  select.value=unit?.id??'bom/'+parent.id
  function render(){
    const pos=rows.find(p=>p.slot===chosen),a=pos?.actual
    const t=r.trace.find(t=>t.lot===unit?.lot)
    const readings=t?.steps.filter(e=>['reading','measured'].includes(e[0]))??[]
    guide.querySelector('b').textContent='安装位 '+through+' / '+rows.length
    find('#prior-slot').disabled=through<=1
    find('#next-slot').disabled=through>=rows.length
    inspector.innerHTML=`<div class="properties"><b>${esc(parent.label)} · ${unit?esc(unit.id):'设计 BOM'}</b>
      <p>${unit?(unit.held?'质量隔离':unit.scrapped?'已报废':'记录版本 '+unit.revision):'无实物绑定'} · 顺序为装配示意 · 展开时独立放大各件</p>
      ${pos?`<h4>#${pos.slot}　${esc(pos.id)}</h4><p>${esc(pos.sku)} · 单套用量 ${pos.qty}</p>
        <p>${a?.vacant?'已拆除 · 待补装':a?esc(a.reference?'确认凭证 '+a.reference:'FIFO 分配 · 未扫码')+'<br>来源 '+a.sources.map(esc).join(' → '):'设计位置'}</p>`:''}
      ${unit?.history.filter(h=>h.slot===chosen).map(h=>`<p>换件　${esc(h.old_lot)} → ${esc(h.new_lot)} · ${esc(h.reference)}</p>`).join('')??''}
      ${unit?.rechecks.map(q=>`<p>复检　${esc(q.reference)} · ${q.pass?'合格':'不合格'}</p>`).join('')??''}
      ${unit?`<button class="btn" data-act="unit-info" data-arg="${esc(unit.id)}">单件谱系</button><p>关联批次实测 ${readings.length} 条</p>`:''}
      <h4>装配示意顺序</h4>${rows.map((x,i)=>`<button class="space-link ${x.slot===chosen?'on':''}" data-slot="${i}">${i+1} · ${esc(x.id)}<small>#${x.slot}</small></button>`).join('')}</div>`
    for(const b of inspector.querySelectorAll('[data-slot]'))b.onclick=()=>step(+b.dataset.slot+1)
    gpu.update({seq:r.seq,items:exploded(rows,amount,through,chosen)})
  }
  function step(n){through=n;chosen=rows[n-1].slot;render()}
  function display(){
    gpu?.dispose()
    stage.innerHTML=''
    guide.hidden=impact
    select.hidden=impact
    find('#assembly-mode').textContent=impact?'装配示意':'召回定位'
    if(impact)return locate()
    const total=parent.bom.reduce((n,c)=>n+c.qty,0)
    if(total>200){
      guide.hidden=true
      stage.innerHTML='<p class="empty">安装位超过 200，请按子装配件查看</p>'
      inspector.innerHTML=''
      return
    }
    rows=slots(model,parent,unit)
    through=rows.length
    chosen=(rows.find(x=>(x.actual&&contains(x.actual))||unit?.history.some(h=>h.slot===x.slot&&swapped(h)))??rows[0]).slot
    gpu=viewport(stage,{layout:{width:20400,depth:13800}},geometry,o=>{chosen=o.slot;render()})
    render()
  }
  function locate(){
    const plan=floorPlan(model)
    const entries=cases.length?cases:[...new Set(r.events.filter(e=>e.event[0]==='quarantined').map(e=>e.event[1]))]
      .map(source=>({source,affected:r.events.filter(e=>e.event[0]==='quarantined'&&e.event[1]===source).map(e=>e.event[2]),serials:[]}))
    const show=c=>{
      const affected=new Set(c?.affected??[])
      const serials=new Set(c?.serials??[])
      const relevant=units.filter(u=>c?.impact?serials.has(u.id):affected.has(u.lot))
      for(const u of relevant)affected.add(u.lot)
      const events=r.events.map(x=>x.event)
      const shared=new Set(events.filter(e=>e[0]==='loaded'&&affected.has(e[2])).map(e=>e[1]))
      const work=events.filter(e=>['dispatched','attached','inspection-assigned'].includes(e[0])&&(affected.has(e[1])||shared.has(e[2])))
      const machines=new Set(work.map(e=>e[4]))
      const bins=new Set(r.stock.filter(x=>x.qty&&affected.has(x.lot)).map(x=>x.bin??model.parts.find(p=>p.id===x.sku)?.bin))
      const wip=r.wip.filter(l=>affected.has(l.id))
      const overlay=plan.items.map(o=>({...o,state:(o.asset?machines.has(o.asset):bins.has(o.bin))?'hit':''}))
      gpu.update({...plan,items:overlay,seq:r.seq})
      inspector.innerHTML=`<div class="properties"><b>${c?'召回记录 · '+esc(c.source):'当前没有召回记录'}</b>
        <p>${c?.closed?'已关闭 · 历史范围':'记录范围 · 当前状态'} · 红色为关联设备与有存量的库位</p>
        ${entries.map((x,i)=>`<button data-case="${i}" class="btn">${esc(x.source)}</button>`).join('')}
        <h4>关联设备 ${machines.size} 台</h4><p>${[...machines].map(esc).join(' · ')}</p>
        <p>在制 ${wip.length} 批 · 在库 ${bins.size} 个库位</p><p>${wip.map(l=>esc(l.id)).join(' · ')}</p>
        <h4 id="impact-count">关联 ${relevant.length} 个序列号</h4>
        ${relevant.map(u=>`<button class="space-link" data-sn="${esc(u.id)}">${esc(u.id)}<small>${resultLabel[c.impact?.find(x=>x.id===u.id)?.current]??''} ${u.held?'隔离':''}</small></button>`).join('')}
        <div id="impact-machine"></div></div>`
      inspector.querySelectorAll('[data-case]').forEach(b=>b.onclick=()=>show(entries[+b.dataset.case]))
      inspector.querySelectorAll('[data-sn]').forEach(b=>b.onclick=()=>{impact=false;select.value=b.dataset.sn;select.onchange()})
      selectObject=o=>{
        const details=inspector.querySelector('#impact-machine')
        details.innerHTML=`<h4>${esc(o.id)} · 关联批次</h4><p>${(o.asset?work.filter(e=>e[4]===o.asset).map(e=>esc(e[1])+' · '+esc(e[3])):r.stock.filter(b=>b.qty&&(b.bin??model.parts.find(p=>p.id===b.sku)?.bin)===o.bin&&affected.has(b.lot)).map(b=>esc(b.lot))).join('<br>')||'没有关联记录'}</p>`
        details.scrollIntoView({block:'nearest'})
      }
    }
    let selectObject
    gpu=viewport(stage,plan,factoryGeometry,o=>selectObject(o))
    show(incident??entries[0])
  }
  select.onchange=()=>{
    unit=units.find(u=>u.id===select.value)
    parent=model.parts.find(p=>p.id===(unit?.sku??select.value.slice(4)))
    display()
  }
  find('#assembly-mode').onclick=()=>{impact=!impact;display()}
  find('#prior-slot').onclick=()=>step(through-1)
  find('#next-slot').onclick=()=>step(through+1)
  find('input').oninput=e=>{amount=+e.target.value/100;render()}
  display()
  return {dispose(){gpu?.dispose()}}
}
