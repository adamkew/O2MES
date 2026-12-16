import {projectId} from './projects.js'
import {terminal} from './modeling.js'
import { Graph, Shape } from '@antv/x6'
import { $, svg, esc, machine, op, seconds } from './ui.js'
import { machineIcon } from './machines.js'

Shape.HTML.register({
  shape:'manufacturing-step', effect:['data'],
  html(cell) {
    const {step, i} = cell.getData()
    const card = document.createElement('div')
    card.className = 'station'
    card.dataset.step = i
    card.innerHTML = `<div class="station-meta"><b>${op(i)}</b><span>${svg('Clock3')}${seconds(step.duration)} s</span></div>
      <div class="machine">${machineIcon(machine(step.resource))}</div>
      <strong>${esc(step.id)}</strong><small>${esc(step.resource)}</small><i></i>`
    return card
  }
})

export function createRouteGraph(container, select) {
  const graph = new Graph({
    container, async:false, connecting:{allowBlank:false}, grid:{size:4,visible:false},
    mousewheel:{enabled:true, modifiers:['ctrl','meta'], minScale:0.25,maxScale:1.8},
    interacting:{edgeMovable:false, vertexMovable:false, arrowheadMovable:false,
      edgeLabelMovable:false, nodeMovable:true}, scaling:{min:0.22,max:1.8}
  })
  let key, current, trace, selected = 0, pan = false
  function selectTool(hand) {
    pan = hand
    container.classList.toggle('pan',pan)
    graph.togglePanning(pan)
    graph.options.interacting.nodeMovable = !pan
    document.querySelector('[data-act="select"]').classList.toggle('picked',!pan)
    document.querySelector('[data-act="pan"]').classList.toggle('picked',pan)
  }
  selectTool(false)
  graph.on('node:click', ({node}) => { if (!pan) select(node.getData().i) })
  graph.on('edge:click',()=>{if(!pan) select(-1)})
  graph.on('node:moved', save)
  graph.on('scale', ({sx}) => $('zoom').textContent = Math.round(sx*100) + '%')
  function save() {
    const coords = graph.getNodes().map(node => node.position())
    localStorage.setItem(key, JSON.stringify(coords))
  }
  function fit() {
    if (!current || !container.clientWidth) return
    const bounds = graph.getContentArea({useCellGeometry:true})
    const z = Math.min(1.15, (container.clientWidth-70) / bounds.width,
      (container.clientHeight-105) / bounds.height)
    graph.zoomTo(z > 0.97 && z < 1.06 ? 1 : Math.max(0.25,z))
    graph.centerContent({useCellGeometry:true})
  }
  function layout(reset = false) {
    graph.clearCells()
    if (reset) localStorage.removeItem(key)
    let pos
    try { pos = JSON.parse(localStorage.getItem(key)) } catch {}
    const width=148, height=172, gap=current.flows.length?90:48
    const columns = current.steps.length < 6 ? current.steps.length : Math.ceil(Math.sqrt(current.steps.length * 1.7))
    const machines=trace.filter(n=>n.shape==='machine')
    const decisions=trace.filter(n=>n.shape==='decision')
    const nodes = machines.map((n,i) => {
      const step=current.steps.find(st=>st.id===n.id)
      const row = Math.floor(i / columns)
      const column = row%2 ? columns-1-i%columns : i%columns
      const p = pos?.[i] || {x:column*(width+gap), y:row*(height+66)}
      return graph.addNode({shape:'manufacturing-step', x:p.x, y:p.y,
        width,height, data:{step,i},zIndex:2})
    })
    const byId=new Map(machines.map(({id},i)=>[id,nodes[i]]))
    const start=columns*(width+gap)
    function box(id,x,y,w,h,color,fill,kind) {
      const p=pos?.[byId.size]||{x,y}
      byId.set(id,graph.addNode({shape:'rect',x:p.x,y:p.y,width:w,height:h,zIndex:2,
        data:{i:-1,id,kind,color},attrs:{
          body:{fill,stroke:color,rx:kind==='state'?12:20,ry:kind==='state'?12:20},
          label:{text:terminal(id),fontWeight:600,fontSize:14,fill:color,textWrap:{width:-10,ellipsis:true}}
        }}))
    }
    decisions.forEach(({id},i)=>box(id,start,51+i*114,136,70,'#7550c3','#f1ecff','state'))
    const ends=current.flows.length?[...new Set(trace.flatMap(n=>n.edges)
      .filter(e=>e.to!=='@held'&&!byId.has(e.to)).map(e=>e.to))]:[]
    ends.forEach((id,i)=>box(id,start+(decisions.length?245:0),13+i*103,95,43,
      id==='@done'?'#087a63':'#c64e39',id==='@done'?'#e1faf2':'#fff1eb','end'))
    let back=0
    for(const n of trace) for(const edge of n.edges){
      if(edge.implicit && !byId.has(edge.to)) continue
      const source=byId.get(n.id),target=byId.get(edge.to)
      const a=source.getBBox(), b=target.getBBox()
      const returning=!edge.implicit && (a.x>b.x||source===target)
      const finish=edge.implicit&&edge.to==='@done'
      const color=finish?'#149274':edge.implicit?'#879ab7':returning?'#7b59c6':edge.event==='fail'?'#d58025':'#4673cc'
      const y=Math.max(a.y+a.height,b.y+b.height,height)+44+back*32
      const vertices=finish&&decisions.length?[{x:a.center.x,y:-36},{x:b.center.x,y:-36}]:
        source===target?[{x:a.center.x+44,y},{x:a.center.x-44,y}]:
        returning?[{x:a.center.x,y},{x:b.center.x,y}]:[]
      if(returning) back++
      graph.addEdge({source,target,zIndex:0,vertices,connector:{name:'rounded'},
        labels:edge.implicit&&!finish?[]:[{attrs:{label:{text:edge.label+(edge.limit?' ≤ '+edge.limit:''),
          fill:color,fontSize:12,fontWeight:500},body:{fill:'#f7f9fc',stroke:'none'}}}],
        attrs:{line:{stroke:color,strokeWidth:1.65,strokeDasharray:returning?'5 4':null,
          sourceMarker:{name:'circle',r:3,fill:'#fff',stroke:color},
          targetMarker:{name:'block',width:7,height:8,offset:-5}}}})
    }
    fit()
  }
  function resize() {
    const box = container.parentElement
    if (!box.clientHeight) return
    graph.resize(box.clientWidth,box.clientHeight)
    fit()
  }
  new ResizeObserver(resize).observe(container.parentElement)
  function highlight() {
    container.querySelectorAll('.station').forEach(el => {
      el.classList.toggle('chosen', Number(el.dataset.step)===selected)
    })
  }
  return {
    draw(route,index,nodes) {
      trace=nodes
      selected=index
      const k = 'mes.layout.'+projectId+'.'+ JSON.stringify([route.id,...route.steps.map(s=>s.id),route.states,route.flows,nodes.map(n=>n.shape)])
      if (k!==key) {key=k; current=route; layout()}
      else if (route!==current) {
        current=route
        graph.getNodes().slice(0,route.steps.length).forEach((node,i)=>node.setData({step:route.steps[i],i}))
      }
      highlight()
    },
    progress(active,blocked=[]) {
      for(const node of graph.getNodes()){
        const {kind,id,color}=node.getData()
        if(kind==='state') node.attr('body/stroke',active.has(id)?'#0eaf8e':color)
      }
      container.querySelectorAll('.station').forEach(el=>{
        const step=current.steps[Number(el.dataset.step)]
        const work=active.get(step.id)
        const stopped=blocked.includes(step.resource)
        el.classList.toggle('working', !!work || stopped)
        el.classList.toggle('stopped', stopped)
        const info=[work,stopped?'停派':''].filter(Boolean).join(' · ')
        el.querySelector('i').textContent=info
        el.title=info
      })
    },
    tools:{
      'zoom-in':()=>graph.zoom(0.1), 'zoom-out':()=>graph.zoom(-0.1),
      fit, actual:()=>{graph.zoomTo(1);graph.centerContent()},
      layout:()=>{layout(true);highlight()}, pan:()=>selectTool(true),select:()=>selectTool(false)
    }
  }
}
