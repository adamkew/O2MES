// Schema-driven controls shared by create, edit and transition forms.
import { $, esc, svg, seconds } from './ui.js'

export const entity=(run,kind)=>run.schema.entities.find(e=>e.id===kind)
const names={step:{id:'step',resource:'device'},route:{id:'route'}}
const inputKey=(kind,key)=>names[kind]?.[key]??key
const ends=new Map([['@done','完工'],['@scrap','报废'],['@held','挂起']])
export const terminal=id=>ends.get(id)??id
export const eventName=id=>id==='complete'?'完工':id==='fail'?'失败':id
export const traceOf=(run,r)=>run.plan.trace.filter(n=>n.route===run.model.routes[r].id).map(n=>{
  const {shape,events}=entity(run,n.kind).node
  return {...n,shape,edges:n.edges.map(e=>({...e,label:events?.find(a=>a.id===e.event)?.label??e.event}))}
})
const select=(items,value)=>(value===''?'<option value="">请选择</option>':'')+
  items.map(k=>`<option value="${esc(k)}" ${value===k?'selected':''}>${esc(terminal(k))}</option>`).join('')

export function fields(run,kind,item,options={}){
  const {scope={},prefix='',locked=[]}=options
  return entity(run,kind).fields.map(f=>{
    const name=prefix+inputKey(kind,f.key)
    const attrs=`required name="${esc(name)}" ${locked.includes(f.key)?'readonly':''}`
    const value=item[f.key]??f.default??''
    let input
    if(f.type==='ref'){
      const targets=f.targets.flatMap(t=>{
        const collection=run.schema.entities.flatMap(e=>e.children).find(c=>c.entity===t)
        return (scope[collection.key]??run.model[collection.key]).map(x=>x.id)
      })
      input=`<select ${attrs}>${select(targets.concat(f.constants),value)}</select>`
    }else if(f.type==='integer'){
      const ms=kind==='step'&&f.key==='duration', scale=ms?1000:1
      input=`<input type="number" ${attrs} min="${f.min/scale}" max="${f.max/scale}" step="${1/scale}" value="${esc(ms?seconds(value):value)}">`
      if(ms) input=`<div class="duration">${input}<span>秒</span></div>`
    }else input=`<input ${attrs} maxlength="${f.maxlength}" value="${esc(value)}">`
    return `<label>${esc(f.label)}${input}</label>`
  }).join('')
}
export function readFields(run,kind,data,prefix=''){
  return Object.fromEntries(entity(run,kind).fields.map(f=>{
    let v=data[prefix+inputKey(kind,f.key)]
    if(f.type==='integer') v=f.key==='duration'?Math.round(+v*1000):+v
    return [f.key,v]
  }))
}

const button=(id,title,glyph,arg='')=>`<button type="button" class="btn" data-act="${id}" data-arg="${arg}">${svg(glyph)}${title}</button>`
const remove=(kind,i)=>`<button class="tool" type="button" data-act="remove-${kind}" data-arg="${i}" aria-label="删除">${svg('Trash2')}</button>`

export function schemaView({schema,model,plan}){
  const instances=new Map()
  const definitions=new Map(schema.entities.map(e=>[e.id,e]))
  // Names like "SPI" are local to a recipe. Keep the containment path
  // through anonymous bindings too, using the schema's first field.
  function visit(id,instance,scope=[]) {
    const entity=definitions.get(id)
    const name=instance.id??instance.name??instance[entity.fields[0]?.key]??entity.label
    const list=instances.get(id)||[]
    list.push({instance,name,parent:scope.join(' / ')})
    instances.set(id,list)
    const childScope=scope.concat(name)
    for(const c of entity.children){
      for(const item of instance[c.key])visit(c.entity,item,childScope)
    }
  }
  visit(schema.entities[0].id,model)
  function values(e){
    const list=instances.get(e.id)||[]
    const label=({instance:x,name})=>x.from?x.from+' → '+terminal(x.to):name
    const defaults=e.id==='flow'&&plan?plan.trace.flatMap(n=>n.edges).filter(edge=>edge.implicit).length:0
    const note=defaults?`<p>只统计显式转换。编译器另生成 ${defaults} 条默认转换，可在「行为建模」查看。</p>`:''
    if(!list.length)return '<div class="entity-sample">当前模型 · 0 项</div>'+note
    return `<details class="entity-items" data-entity="${esc(e.id)}">
      <summary class="entity-sample">${svg('ChevronDown')}当前模型 · ${list.length} 项<span>${esc(list.slice(0,3).map(label).join('、'))}${list.length>3?'…':''}</span></summary>
      <div class="fac-table"><table><thead><tr><th>所属</th>${e.fields.map(f=>`<th>${esc(f.label)}</th>`).join('')}</tr></thead>
      <tbody>${list.map(({instance,parent})=>`<tr><td>${esc(parent||'根模型')}</td>${e.fields.map(f=>`<td>${esc(instance[f.key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    </details>${note}`
  }
  const type=f=>f.type==='ref'?'→ '+f.targets.concat(f.constants).join(' / '):
    f.type==='integer'?`整数 · ${f.min} – ${f.max}`:f.type==='id'?'标识符':'文本'
  return `<div class="engineering-heading"><b>${esc(schema.name)} · v${schema.version}</b><small>${esc(model.name)} v${model.version} · ${schema.entities.length} 个实体类型</small></div>
    <div class="entity-grid">${schema.entities.map(e=>`<section><b>${svg('Box')}${esc(e.label)}<code>${esc(e.id)}</code></b>${values(e)}
     ${e.node?`<div><code>${esc(e.node.shape)}</code><small>${esc(e.node.events?.map(a=>a.label).join(' / ')??'自定义事件')}</small></div>`:''}
     ${e.fields.map(f=>`<div><span>${esc(f.label)}</span><small>${esc(type(f))}</small></div>`).join('')}
     ${e.children.map(c=>`<div><code>${esc(c.key)}</code><small>包含 ${esc(c.entity)} [${c.min}..${c.max??'*'}]</small></div>`).join('')}</section>`).join('')}</div>
    <p>实体与字段由 metamodels/${esc(schema.name)}.scm 定义。展开蓝色行可核对当前模型的全部实例和字段原值，包含关系的数量范围按单个父节点计算。</p>`
}

export function traceView(run,r){
  const nodes=traceOf(run,r), route=run.model.routes[r]
  const rows=nodes.flatMap(n=>n.edges.map(e=>{
    const visits=run.frames?.filter(f=>f.decision?.route===route.id&&f.decision.from===n.id&&f.decision.event===e.event)??[]
    return `<tr><td>${esc(n.id)}</td><td>${esc(e.label)}</td><td>${esc(terminal(e.to))}${e.limit?' · ≤ '+e.limit:''}</td>
      <td><code>${esc(e.source.join(' / '))}</code> ${e.implicit?'· 默认':''}</td>
      <td>${visits.map(f=>`<span title="实际到达 ${esc(terminal(f.decision.to))}">${esc(f.decision.order)} · ${seconds(f.time_ms)} s</span>`).join('<br>')||'—'}</td></tr>`
  })).join('')
  return `<div class="engineering-heading"><b>${esc(route.id)}</b><small>入口 · ${esc(run.plan.routes[r].entry)}　/　${nodes.length} 个执行节点</small></div>
    <table class="engineering-table"><thead><tr><th>节点</th><th>事件</th><th>计划目标</th><th>模型来源</th><th>场景命中</th></tr></thead><tbody>${rows}</tbody></table>
    <p>未指定的工序按声明顺序前进，失败默认挂起。命中列由回放生成，悬停查看实际目标。</p>`
}

// Edit states and edges together, so incomplete intermediate graphs never
// reach the simulator. Input values survive adding or removing a row.
export function behaviorEditor(view,modal,apply){
  const {run,r,s}=view, model=structuredClone(run.model), route=model.routes[r]
  const {states,flows,steps}=route
  // Display the compiler's edges. Only reconstruct a fallback if an
  // explicit edge is removed inside this as-yet uncompiled form.
  const defaults=traceOf(run,r).filter(n=>n.kind==='step').flatMap(n=>
    n.edges.map(e=>({from:n.id,event:e.event,to:e.implicit?e.to:
      e.event==='fail'?'@held':steps[steps.findIndex(st=>st.id===n.id)+1]?.id??'@done'})))
  const missing=()=>defaults.filter(d=>!flows.some(f=>d.from===f.from&&d.event===f.event))
  const collect=data=>{
    const ids=states.map((st,i)=>[st.id,data['s'+i+'-id']])
    const renamed=new Map(ids.filter(([old])=>old))
    states.forEach((st,i)=>st.id=ids[i][1])
    flows.forEach((f,i)=>{
      Object.assign(f,readFields(run,'flow',data,'f'+i+'-'))
      for(const k of ['from','to']) f[k]=renamed.get(f[k])??f[k]
    })
  }
  const draw=()=>{
    modal('行为建模 · '+route.id,`
      <p>本路线共 ${steps.length} 道工序。未覆盖的完工和失败事件沿用默认路径。</p>
      <div class="behavior-defaults">${missing().map(d=>`<button type="button" data-act="override-flow" data-arg="${defaults.indexOf(d)}"
        title="添加自定义转换">${esc(d.from)} · ${eventName(d.event)} → ${esc(terminal(d.to))} ${svg('SquarePen')}</button>`).join('')}</div>
      <div class="engineering-heading"><b>人工状态</b>${button('new-state','增加状态','Plus')}</div>
      <div class="state-list">${states.map((st,i)=>`<div>${fields(run,'state',st,{prefix:'s'+i+'-'})}${remove('state',i)}</div>`).join('')||
        '<p>人工状态可以等待复核、放行或其他业务决定，等待期间释放设备。</p>'}</div>
      <div class="engineering-heading"><b>自定义状态转换</b>${button('new-flow','增加转换','Plus')}</div>
      <div class="flow-list">${flows.map((f,i)=>`<div>${fields(run,'flow',f,{scope:route,prefix:'f'+i+'-'})}${remove('flow',i)}</div>`).join('')||
        '<p>当前使用默认流转。选择工序和触发事件可以覆盖默认路径。</p>'}</div>
      <p>工序支持 complete（完工）与 fail（失败），人工状态可填写自定义事件。超出允许次数会报废工单。状态与转换一起校验。</p>`,
      '校验并应用',data=>{collect(data);apply(model)},true)
    const form=$('modal-form')
    form.querySelectorAll('.state-list input').forEach((input,i)=>{
      input.oninput=()=>{
        // Keep option values stable until collect() renames the edges.
        for(const option of form.querySelectorAll('.flow-list option')){
          if(option.value===states[i].id)option.textContent=input.value
        }
      }
    })
    form.querySelectorAll('.flow-list>div').forEach((row,i)=>{
      const from=row.querySelector('select'), event=row.querySelector('input')
      const choose=()=>{
        const rules=entity(run,steps.some(st=>st.id===from.value)?'step':'state').node.events
        const current=row.querySelector('[name$="-event"]')
        const value=current.value
        const control=document.createElement(rules?'select':'input')
        control.name=event.name
        control.required=true
        if(rules) control.innerHTML=rules.map(r=>`<option value="${esc(r.id)}" ${r.id===value?'selected':''}>${esc(r.label)} · ${esc(r.id)}</option>`).join('')
        else {control.maxLength=event.maxLength;control.value=value}
        current.replaceWith(control)
        const check=()=>{
          const forbid=rules?.find(r=>r.id===control.value)?.forbid??[]
          const target=row.querySelector('[name$="-to"]')
          for(const opt of target.options) opt.disabled=forbid.includes(opt.value)
          target.setCustomValidity(forbid.includes(target.value)?'请选择允许的目标':'')
        }
        check()
        row.querySelector('[name$="-to"]').onchange=check
        control.onchange=check
      }
      choose()
      from.onchange=choose
    })
  }
  draw()
  return (name,arg)=>{
    collect(Object.fromEntries(new FormData($('modal-form'))))
    if(name==='new-state'){
      let i=states.length+1
      while([...states,...steps].some(x=>x.id==='复核'+i))i++
      states.push({id:'复核'+i})
    }
    if(name==='new-flow'||name==='override-flow'){
      const open=missing()
      const first=name==='override-flow'?open.find(d=>defaults.indexOf(d)===+arg):open.find(d=>d.from===steps[s].id&&d.event==='fail')??
        (states.length?{from:states[0].id,event:'',to:steps[s].id}:open[0])
      if(!first){$('problem').textContent='已有全部工序事件，请先增加人工状态或编辑已有转换。';return}
      flows.push({...first,to:first.to==='@held'?states[0]?.id??'':first.to,limit:0})
    }
    if(name==='remove-state'){
      const id=states[+arg].id
      if(flows.some(f=>f.from===id||f.to===id)){
        draw()
        $('problem').textContent='该状态仍被引用，请先修改或移除相关转换。'
        return
      }
      states.splice(+arg,1)
    }
    if(name==='remove-flow') flows.splice(+arg,1)
    draw()
  }
}

export function validationView(report){
  const {candidate,baseline,first_event,first_frame}=report
  const card=(name,m)=>`<section><b>${name} · v${m.version}</b><strong>${seconds(m.time_ms)} s</strong>
      <small>${m.seq} 条事件　完工 ${m.done}　报废 ${m.scrapped}　未结束 ${m.open}</small></section>`
  const event=e=>e?`#${e.seq}　${seconds(e.time_ms)} s　${esc(e.event.join(' · '))}`:'无事件'
  const decision=f=>f?.decision?`${esc(f.decision.from)} — ${esc(eventName(f.decision.event))} → ${esc(terminal(f.decision.to))}`:
    f?'#'+f.seq+' 批次状态变化':'无'
  return `<div class="diagnosis ${candidate.publishable?'':'warning'}">${svg('CircleCheck')}
      ${candidate.publishable?'结构检查通过，场景已结束':'发布前需要合格产出、结清工单并恢复停派资源'}</div>
    <div class="compare-grid">${baseline?card('基线',baseline):''}${card('当前草稿',candidate)}</div>
    ${baseline?`<div class="comparison"><b>首个事件差异</b>
      ${first_event?`<p>基线　${event(first_event.before)}</p><p>草稿　${event(first_event.after)}</p>`:'<p>有序事件一致</p>'}
      <b>首个批次状态差异</b>
      <p>${first_frame?`基线　${decision(first_frame.before)}<br>草稿　${decision(first_frame.after)}`:'状态轨迹一致'}</p></div>`:''}
    <p>并发峰值 / 容量　${candidate.resources.map(r=>esc(r.resource)+'　'+r.peak+' / '+r.capacity).join('　　 ')}</p>
    <b>资源排队 · ${candidate.waits.length} 次</b>
    ${candidate.waits.length?`<table><thead><tr><th>工单</th><th>资源</th><th>入队原因</th><th>开始等待</th><th>获派</th></tr></thead>
    <tbody>${candidate.waits.map(w=>`<tr><td>${esc(w.order)}</td><td>${esc(w.resource)}</td>
      <td>${w.cause==='blocked'?'资源停派':'容量占满'}</td><td>${seconds(w.time_ms)} s</td>
      <td>${w.until_ms==null?'尚未获派':seconds(w.until_ms)+' s'}</td></tr>`).join('')}</tbody></table>`:'<p>场景中无资源等待。</p>'}`
}
