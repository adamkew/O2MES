import {viewport} from './viewport.js'
import {factoryGeometry} from './geometry.js'
import {bindProfile,profiles} from './twins.js'
import {esc} from './ui.js'
import './space.css'

// The source model is never mutated. A project without measured geometry
// gets a labelled provisional grid, persisted only on explicit draft edits.
export function floorPlan(model){
  const saved=model.layouts?.[0]
  const layout=structuredClone(saved??{width:24000,depth:0,machines:[],racks:[]})
  const ids=new Set(model.pools.filter(p=>p.kind==='machine').map(p=>p.id))
  const extra=[...model.assets.filter(a=>ids.has(a.pool)&&!layout.machines.some(m=>m.asset===a.id))
    .map(a=>({asset:a.id,shape:'mill'})),...model.places.filter(p=>p.kind==='bin'&&!layout.racks.some(r=>r.bin===p.id)).map(p=>({bin:p.id}))]
  const base=layout.depth,cols=Math.max(1,Math.floor(layout.width/4000))
  extra.forEach((o,i)=>{
    const w=Math.min(layout.width,4000)
    Object.assign(o,{x:Math.floor(w*(i%cols+.5)),z:base+2000+Math.floor(i/cols)*4000,
      width:Math.max(100,Math.min(w,2500)),height:1800,depth:1600,turn:0})
    layout[o.bin?'racks':'machines'].push(o)
  })
  layout.depth=base+Math.ceil(extra.length/cols)*4000||4000
  const items=[...layout.machines,...layout.racks].map((b,index)=>{
    const a=model.assets.find(a=>a.id===b.asset)
    return {...b,...bindProfile(b),areas:a?lineage(model,a.place):[],index,id:b.asset??b.bin,label:a?.pool??'库位',place:a?.place??b.bin,shape:b.shape??'rack'}
  })
  return {layout,items,provisional:!saved||extra.length>0}
}
const dims=b=>b.turn%2?[b.depth,b.width]:[b.width,b.depth]
function lineage(model,id){
  const names=[]
  for(let p=model.places.find(p=>p.id===id);p;p=model.places.find(x=>x.id===p.parent))names.unshift(p.id)
  return names
}

export function layoutEditor(el,inspector,run,{modal,apply}){
  const model=run.model,{layout,items,provisional}=floorPlan(model)
  const {width,depth}=layout
  let selected=0,gpu
  function save(b,patch){
    const next=structuredClone(model),copy=structuredClone(layout)
    next.layouts=[copy]
    const dest=b?[...copy.machines,...copy.racks][b.index]:copy
    Object.assign(dest,patch)
    apply(next)
  }
  function lanes(){
    const machines=layout.machines
    if(machines.length<2)return modal('搬运与缓冲','<p>至少配置两台设备才能设置搬运通道。</p>')
    const entries=layout.lanes??[]
    const pools=model.pools.filter(p=>p.kind==='machine')
    const option=(id,value)=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(id)}</option>`
    const form=modal('搬运与缓冲',`<p>选择相邻工序的起点和终点设备。按设备中心先沿 X 再沿 Z 计算距离。出发预占终点批位，下道派工释放。默认每条通道一台车，也可指定共享搬运设备组。</p>
      <div id="lane-list"></div><button class="btn" type="button" id="add-lane">＋ 添加通道</button>`,
      '校验并保存',d=>{
        const lanes=[...list.children].map(el=>{
          const i=el.dataset.index,pool=d['carrier'+i]
          return {id:d['key'+i].trim(),origin:d['from'+i],destination:d['to'+i],
            speed:+d['speed'+i],slots:+d['slots'+i],enabled:d['on'+i],carriers:pool?[{pool}]:[]}
        })
        save(null,{lanes})
      },true)
    const list=form.querySelector('#lane-list')
    let index=0
    function add(l){
      const i=index++,field=document.createElement('fieldset')
      const devices=id=>machines.map(m=>option(m.asset,id)).join('')
      field.dataset.index=i
      field.innerHTML=`<label>通道编号<input required name="key${i}" value="${esc(l.id)}"></label>
        <label>起点<select name="from${i}">${devices(l.origin)}</select></label>
        <label>终点<select name="to${i}">${devices(l.destination)}</select></label>
        <label>通道<select name="on${i}"><option value="off">关闭</option><option value="on" ${l.enabled==='on'?'selected':''}>启用</option></select></label>
        <label>速度 mm/s<input name="speed${i}" type="number" min="1" max="100000" required value="${l.speed}"></label>
        <label>缓冲批位<input name="slots${i}" type="number" min="1" max="1000" required value="${l.slots}"></label>
        <label>搬运设备组<select name="carrier${i}"><option value="">专用车</option>${pools.map(p=>option(p.id,l.carriers?.[0]?.pool)).join('')}</select></label>
        <div><small></small><button type="button" class="btn">移除</button></div>`
      field.querySelector('button').onclick=()=>field.remove()
      field.onchange=()=>{
        const get=k=>machines.find(m=>m.asset===form.elements[k+i].value)
        const a=get('from'),b=get('to')
        field.querySelector('small').textContent=(Math.abs(a.x-b.x)+Math.abs(a.z-b.z))+' mm'
      }
      list.append(field)
      field.onchange()
    }
    entries.forEach(add)
    form.querySelector('#add-lane').onclick=()=>{
      let n=index+1
      const taken=[...list.querySelectorAll('input[name^=key]')].map(el=>el.value)
      while(taken.includes('L'+n))n++
      add({id:'L'+n,origin:machines[0].asset,destination:machines[1].asset,speed:500,slots:1,enabled:'on'})
      list.lastElementChild.scrollIntoView({block:'nearest'})
    }
  }
  function edit(b){
    const type=!b?'layout':b.asset?'footprint':'rack'
    const fields=run.schema.entities.find(e=>e.id===type).fields.filter(f=>!['asset','bin'].includes(f.key))
    const data=b??layout
    modal(b?'几何布局 · '+b.id:'厂房边界',fields.map(f=>
      '<label>'+esc(f.label)+(f.type==='integer'?
        `<input type="number" required name="${f.key}" min="${f.min}" max="${f.max}" value="${data[f.key]}">`:
        `<select name="${f.key}">${f.constants.map(c=>`<option ${data[f.key]===c?'selected':''}>${esc(c)}</option>`).join('')}</select>`)+'</label>').join(''),
      '校验并保存',d=>save(b,Object.fromEntries(fields.map(f=>[f.key,f.type==='integer'?Number(d[f.key]):d[f.key]]))))
  }
  function editTwin(b){
    const preset=b.twins?.[0],motion=preset?.motions?.[0]
    const option=(v,name,selected)=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(name)}</option>`
    const form=modal('三维模型与开工联动 · '+b.id,`
      <p>全厂使用设备轮廓，产线和设备视图使用同一个版本的三维模型。只有实际进入加工状态才播放动作。</p>
      <label>工位模型与精细装配<select name="profile">
      <option value="">仅使用原有几何</option>
      ${[...profiles.values()].map(r=>option(r.id,r.label+' · '+r.id,preset?.profile)).join('')}</select></label>
      <label>开工动作<select name="clip"></select></label>
      <label>示意周期 ms<input type="number" min="100" max="3600000" name="period" required value="${motion?.period??2500}"></label>
      <label>采样方式<select name="repeat">${[['loop','循环'],['swing','往返'],['once','单次']].map(([v,l])=>option(v,l,motion?.repeat)).join('')}</select></label>
      <p>示意周期只控制可视化。工艺节拍、报工和设备控制保持独立。</p>`,
      '校验并保存',d=>save(b,{twins:d.profile?[{profile:d.profile,motions:d.clip?
        [{clip:d.clip,period:+d.period,repeat:d.repeat}]:[]}]:[]}))
    const {profile,clip,period,repeat}=form.elements
    const sync=()=>{period.disabled=repeat.disabled=!clip.value}
    profile.onchange=()=>{
      const r=profiles.get(profile.value)
      const current=preset?.profile===profile.value?motion?.clip:r?.clips[0].name
      clip.innerHTML='<option value="">静态</option>'+(r?.clips??[]).map(c=>option(c.name,c.title,current)).join('')
      clip.disabled=!r
      sync()
    }
    clip.onchange=sync
    profile.onchange()
  }
  el.innerHTML=`<div class="space-editor">
    <div class="space-bar"><b>制造空间</b><span>${width/1000} × ${depth/1000} m${provisional?' · 自动排布':''}</span>
    <button class="btn" id="space-toggle">三维预览</button>
    <button class="btn" id="space-lanes">搬运与缓冲</button>
    <button class="btn" id="space-bounds">厂房尺寸</button></div>
    <div class="space-stage"><svg class="blueprint" viewBox="-400 -400 ${width+800} ${depth+800}">
      <defs><pattern id="mm" width="1000" height="1000" patternUnits="userSpaceOnUse"><path d="M0 1000V0H1000" fill="none" stroke="#d5e2ef" stroke-width="35"/></pattern></defs>
      <rect width="${width}" height="${depth}" fill="url(#mm)" stroke="#a9bfd7" stroke-width="50"/>
      ${items.map(b=>{
        const [w,d]=dims(b)
        return `<g data-node="${b.index}" transform="translate(${b.x} ${b.z})" class="${b.shape}" tabindex="0" role="button" aria-label="${esc(b.id)}">
        <rect x="${-w/2}" y="${-d/2}" width="${w}" height="${d}" rx="125"/>
        <path d="M-200 ${b.depth/2-105}h400l-200 -190z" transform="rotate(${90*b.turn})"/>
        <text text-anchor="middle" y="80">${esc(b.id)}</text><text class="sub" text-anchor="middle" y="${d/2+590}">${esc(b.label)}</text></g>`
      }).join('')}</svg><div class="space-preview" hidden></div></div><div class="space-note">网格 1 m · 拖动设备或库位，松开后按 0.1 m 对齐并校验 · 三角指向正面</div></div>`
  const svg=el.querySelector('.blueprint')
  el.querySelector('#space-lanes').onclick=lanes
  el.querySelector('#space-bounds').onclick=()=>edit()
  function select(i){
    selected=i
    const b=items[i]
    for(const g of svg.querySelectorAll('g'))g.classList.toggle('chosen',+g.dataset.node===i)
    inspector.innerHTML=`<div class="properties"><h3>${esc(b.id)} · ${esc(b.label)}</h3>
      <p>${lineage(model,b.place).map(esc).join(' › ')}</p><h4>位置与外形</h4>
      <p>中心　${b.x}, ${b.z} mm</p><p>尺寸　${b.width} × ${b.depth} × ${b.height}</p>
      <p>方向　${90*b.turn}° · ${esc(b.shape)}</p>
      <button class="btn" id="space-edit">调整位置与尺寸</button>
      ${b.asset?`<h4>三维模型与联动</h4>
        <p>全厂 · ${esc(b.shape)}<br>产线 / 设备 · ${esc(b.rig?.label??'通用外形')}</p>
        <p>${b.clip?esc(b.clip.title)+' · '+b.twins[0].motions[0].period+' ms':'静态'}</p>
        <button class="btn" id="space-rig">配置模型与动作</button>`:''}
      <h4>空间层级</h4>${model.places.map(p=>{
        const group=items.filter(x=>lineage(model,x.place).includes(p.id))
        return group.length?`<button class="space-link" data-group="${group[0].index}" style="padding-left:${(lineage(model,p.id).length-1)*12}px">${esc(p.id)} <small>${group.length}</small></button>`:''
      }).join('')}</div>`
    inspector.querySelector('#space-edit').onclick=()=>edit(b)
    if(b.asset)inspector.querySelector('#space-rig').onclick=()=>editTwin(b)
    gpu?.select(b)
    for(const row of inspector.querySelectorAll('[data-group]'))row.onclick=()=>select(+row.dataset.group)
  }
  svg.querySelectorAll('g').forEach((g,i)=>{
    g.onkeydown=e=>{if(e.key==='Enter')select(i)}
    g.onpointerdown=e=>{
      select(i)
      const b=items[i],mat=svg.getScreenCTM().inverse()
      const start=new DOMPoint(e.clientX,e.clientY).matrixTransform(mat)
      let patch
      g.setPointerCapture(e.pointerId)
      g.onpointermove=ev=>{
        const p=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(mat)
        if(Math.hypot(p.x-start.x,p.y-start.y)<75)return
        patch={x:100*Math.round((b.x+p.x-start.x)/100),z:100*Math.round((b.z+p.y-start.y)/100)}
        g.setAttribute('transform',`translate(${patch.x} ${patch.z})`)
      }
      g.onpointercancel=g.onpointerup=ev=>{
        g.onpointermove=g.onpointercancel=g.onpointerup=null
        g.setAttribute('transform',`translate(${b.x} ${b.z})`)
        if(patch&&ev.type==='pointerup')save(b,patch)
      }
    }
  })
  if(items.length)select(selected)
  const preview=el.querySelector('.space-preview')
  el.querySelector('#space-toggle').onclick=e=>{
    if(gpu){
      gpu.dispose();gpu=null
    }else{
      gpu=viewport(preview,{layout,items},factoryGeometry,o=>select(o.index),undefined,o=>{if(o)select(o.index)})
      gpu.update({layout,items,seq:0})
      gpu.select(items[selected])
    }
    preview.hidden=!gpu
    svg.toggleAttribute('hidden',!!gpu)
    e.target.textContent=gpu?'平面编辑':'三维预览'
    el.querySelector('.space-note').hidden=!!gpu
  }
  return {dispose(){gpu?.dispose()}}
}
