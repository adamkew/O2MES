import {hierarchy} from './hierarchy.js'
import {mountLayout} from './layout-editor.js'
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
function lineage(model,id){
  const names=[]
  for(let p=model.places.find(p=>p.id===id);p;p=model.places.find(x=>x.id===p.parent))names.unshift(p.id)
  return names
}

export function layoutEditor(el,inspector,run,{modal,apply},state={}){
  const model=run.model,plan=floorPlan(model),{layout}=plan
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
    const paths=hierarchy(model)
    const option=(id,value,label=id)=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`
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
      const devices=id=>machines.map(m=>option(m.asset,id,paths.asset(m.asset))).join('')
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
  return mountLayout(el,inspector,model,plan,state,{lanes,edit,editTwin,saveLayout(next){
    const draft=structuredClone(model)
    draft.layouts=[next]
    apply(draft)
  }})
}
