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
  let key, current, selected = 0, pan = false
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
    const width=148, height=172, gap=48
    const columns = current.steps.length < 6 ? current.steps.length : Math.ceil(Math.sqrt(current.steps.length * 1.7))
    const nodes = current.steps.map((step,i) => {
      const row = Math.floor(i / columns)
      const column = row%2 ? columns-1-i%columns : i%columns
      const p = pos?.[i] || {x:column*(width+gap), y:row*(height+66)}
      return graph.addNode({shape:'manufacturing-step', x:p.x, y:p.y,
        width,height, data:{step,i},zIndex:2})
    })
    nodes.slice(1).forEach((node,i) => {
      graph.addEdge({source:nodes[i],target:node,zIndex:0,
        connector:{name:'rounded'}, attrs:{line:{
          stroke:'#879ab7',strokeWidth:1.65,
          sourceMarker:{name:'circle',r:3,fill:'#fff',stroke:'#879ab7'},
          targetMarker:{name:'block',width:7,height:8,offset:-5}
        }}})
    })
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
    draw(route,index) {
      selected=index
      const k = 'mes.layout.' + JSON.stringify([route.id,...route.steps.map(s=>s.id)])
      if (k!==key) {key=k; current=route; layout()}
      else if (route!==current) {
        current=route
        graph.getNodes().forEach((node,i)=>node.setData({step:route.steps[i],i}))
      }
      highlight()
    },
    progress(active,blocked=[]) {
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
