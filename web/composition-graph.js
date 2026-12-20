import {Graph} from '@antv/x6'
import {topology} from './composition-model.js'

const kinds={run:'加工',test:'测试',first:'首件',inspect:'检验',pack:'包装',heat:'合炉'}
export function routeGraph(container,onPick,onDrop){
  const surface=container.parentElement
  const graph=new Graph({container,async:false,interacting:false,panning:true})
  let ids=new Map(),nodes=[],steps=[],active
  const css=getComputedStyle(container)
  const color=token=>css.getPropertyValue('--cm-'+token).trim()
  function fit(){
    if(!surface.clientWidth||!nodes.length)return
    graph.resize(surface.clientWidth,surface.clientHeight)
    graph.zoomToFit({padding:16,minScale:.3,maxScale:1});graph.centerContent()
  }
  function mark(selected){
    active=steps.findIndex(s=>s.id===selected)
    nodes.forEach((n,i)=>{
      const elt=graph.findViewByCell(n)?.container
      if(!elt)return
      elt.setAttribute('data-cm-op',steps[i].id)
      elt.classList.toggle('cm-current',i===active)
    })
  }
  function draw(recipe,selected,counts){
    graph.clearCells();ids.clear();steps=recipe.steps
    const {vertices,edges}=topology(steps)
    const width=208,height=56,pitch=88
    const position=({lane,row})=>({x:lane*120,y:row*pitch})
    nodes=steps.map((step,i)=>{
      const name=step.id,meta=counts?`预演派工 ${counts.get(name)||0} 次`:`${step.cycle} ms · ${step.requires.map(r=>r.pool).join(' / ')}`
      const kind=step.parallels.length?'分批':step.choices.length?'选做':kinds[step.kind]
      const n=graph.addNode({...position(vertices[i]),width,height,shape:'rect',data:{name},
        markup:[{tagName:'rect',selector:'body'},{tagName:'text',selector:'title'},{tagName:'text',selector:'detail'}],
        attrs:{body:{class:'cm-block',rx:8,ry:8},
          title:{class:'cm-title',text:`${name}　${kind}`,textWrap:{width:-16,height:24,ellipsis:true},refX:'50%',refY:18,textAnchor:'middle',textVerticalAnchor:'middle'},
          detail:{class:'cm-detail',text:meta,textWrap:{width:-16,height:20,ellipsis:true},refX:'50%',refY:39,textAnchor:'middle',textVerticalAnchor:'middle'}}})
      ids.set(n.id,name);return n
    })
    const right=Math.max(...vertices.map(v=>position(v).x))+width,left=Math.min(...vertices.map(v=>position(v).x))
    let forward=0,back=0
    for(const {from,to,kind,label} of edges){
      const a=position(vertices[from]),b=position(vertices[to]),normal=kind==='normal',returning=kind==='rework'
      const stroke=color(normal?'muted':returning?'warning':'blue')
      const side=returning?'left':'right',x=returning?left-80-32*back++:right+80+32*forward++
      const turns=normal?(a.x===b.x?[]:[{x:a.x+width/2,y:a.y+height+16},{x:b.x+width/2,y:a.y+height+16}]):
        [{x,y:a.y+height/2},{x,y:b.y+height/2}]
      graph.addEdge({source:{cell:nodes[from].id,anchor:normal?'bottom':side},target:{cell:nodes[to].id,anchor:normal?'top':side},
        connector:{name:'rounded',args:{radius:8}},vertices:turns,zIndex:-1,
        attrs:{line:{stroke,strokeWidth:2,strokeDasharray:normal?null:'6 4',targetMarker:{name:'block',size:7}}},
        labels:label?[{position:.5,attrs:{label:{text:label,fill:stroke,fontSize:12},body:{fill:color('paper')}}}]:[]})
    }
    mark(selected);fit()
  }
  graph.on('node:click',({node})=>onPick(ids.get(node.id)))
  function target(e){return ids.get(e.target.closest('.x6-node')?.getAttribute('data-cell-id'))}
  container.ondragover=e=>{
    if(!target(e)||!e.dataTransfer.types.includes('application/o2mes-component'))return
    e.preventDefault();e.dataTransfer.dropEffect='copy'
  }
  container.ondrop=e=>{
    e.preventDefault()
    const name=target(e),action=e.dataTransfer.getData('application/o2mes-component')
    if(name&&action)onDrop(action,name)
  }
  const observer=new ResizeObserver(fit);observer.observe(surface)
  return {draw,mark,fit,zoom:delta=>graph.zoom(delta,{minScale:.4,maxScale:2}),dispose(){observer.disconnect();graph.dispose()}}
}
