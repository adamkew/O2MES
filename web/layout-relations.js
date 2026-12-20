import {Graph} from '@antv/x6'
import {esc} from './ui.js'

// Only capability group links are edges. A step list is an index of definitions,
// not an execution trace: branches, joins and rework can change the flow.
export function relations(host,index,model,key,focus,locate){
  const ops=[...index.nodes.values()].filter(n=>n.type==='op')
  if(!ops.length){host.textContent='没有可显示的工序定义。';return {dispose(){host.replaceChildren()}}}
  host.innerHTML=`<div class="plan-route"><label>工艺 / 工序<select aria-label="工艺与工序">${ops.map(n=>
    `<option value="${esc(n.key)}" ${n.key===key?'selected':''}>${esc(n.parent.label+' / '+n.label)}</option>`).join('')}</select></label>
    <button type="button" data-act="factory-op">编辑工序与资源</button><button type="button" data-locate>定位平面</button></div>
    <div class="plan-graph"></div><div class="plan-related"></div>`
  const select=host.querySelector('select'),container=host.querySelector('.plan-graph')
  const graph=new Graph({container,async:false,interacting:false,panning:true})
  const resize=()=>{
    graph.resize(container.clientWidth,container.clientHeight)
    graph.zoomToFit({padding:24,maxScale:1,minScale:.55});graph.centerContent()
  }
  function draw(){
    graph.clearCells()
    const op=index.nodes.get(select.value),assets=[...op.links],recipe=op.parent.obj,step=op.obj
    focus(op.key)
    host.querySelector('[data-act]').dataset.arg=model.recipes.indexOf(recipe)+'-'+recipe.steps.indexOf(step)
    const node=(x,y,text,type,id)=>graph.addNode({x,y,width:184,height:60,shape:'rect',data:{id},
      attrs:{body:{class:'relation-'+type,rx:8,ry:8},label:{text,textWrap:{width:-16,height:-8,ellipsis:true},class:'relation-label'}}})
    const source=node(0,Math.max(0,assets.length-1)*40,op.parent.label+'\n'+op.label,'op',op.key)
    assets.forEach((n,i)=>{
      const target=node(304,i*80,n.label+' · '+n.obj.pool+'\n'+(n.parent?.label||'未定位'),'asset',n.key)
      graph.addEdge({source:{cell:source.id,anchor:'right'},target:{cell:target.id,anchor:'left'},
        attrs:{line:{class:'relation-edge',targetMarker:null}},zIndex:-1})
    })
    const conditions=[...step.branches.map(b=>`条件转至 ${b.to}`),...step.parallels.map(p=>`并行 ${p.second}，汇合至 ${p.join}`)]
    if(step.rework!=='-')conditions.push(`不合格回退至 ${step.rework}，最多 ${step.limit} 次`)
    if(step.choices.length)conditions.push('按策略选做')
    host.querySelector('.plan-related').innerHTML=`<p>${esc([`准备 ${step.setup} ms`,`周期 ${step.cycle} ms`,...conditions].join('　'))}</p>
      <p>${assets.length?'点击节点可定位平面。连线仅表示能力组或技能关联，不代表已通过资格校验。':'没有匹配的资源，请检查工序能力要求。'}</p>`
    resize()
  }
  select.onchange=draw
  host.querySelector('[data-locate]').onclick=()=>locate(select.value)
  graph.on('node:click',({node})=>locate(node.getData().id))
  const observer=new ResizeObserver(resize)
  observer.observe(container);draw()
  return {dispose(){observer.disconnect();graph.dispose();host.replaceChildren()}}
}
