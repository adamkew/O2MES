// Factory-local integer mm. Shape and camera choices never establish capabilities.
import {objectKey} from './workbench-model.js'
export const geometryKey=b=>objectKey(b.asset?'asset':'place',b.asset??b.bin)
export const dimensions=b=>b.turn%2?[b.depth,b.width]:[b.width,b.depth]
export function bounds(b){
  const [w,d]=dimensions(b)
  return {left:b.x-w/2,right:b.x+w/2,top:b.z-d/2,bottom:b.z+d/2}
}
export function intersects(a,b){
  return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top
}
// Shortest Euclidean plan distance between two rotated rectangular envelopes.
// This is neither machine clearance certification nor the lane's travel length.
export function spacing(a,b){
  const r=bounds(a),s=bounds(b)
  function nearest(lo,hi,start,end){
    if(hi<start)return [hi,start]
    if(end<lo)return [lo,end]
    const mid=(Math.max(lo,start)+Math.min(hi,end))/2
    return [mid,mid]
  }
  const [x1,x2]=nearest(r.left,r.right,s.left,s.right)
  const [z1,z2]=nearest(r.top,r.bottom,s.top,s.bottom)
  return {x1,x2,z1,z2,mm:Math.hypot(x2-x1,z2-z1)}
}
export function envelope(items){
  const result={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity}
  for(const b of items){
    const r=bounds(b)
    result.left=Math.min(result.left,r.left);result.top=Math.min(result.top,r.top)
    result.right=Math.max(result.right,r.right);result.bottom=Math.max(result.bottom,r.bottom)
  }
  return result
}
export function targets(index,items,key){
  const n=index.nodes.get(key)
  if(!n)return []
  const keys=new Set()
  function collect(node){
    if(node.type==='op')for(const a of node.links)keys.add(a.key)
    else{
      keys.add(node.key)
      for(const child of node.children)collect(child)
    }
  }
  collect(n)
  return items.filter(b=>keys.has(geometryKey(b)))
}
export function moved(selected,dx,dz,snap){
  const first=selected[0],shift=(p,v)=>v===0?0:Math.round((p+v)/snap)*snap-p
  const x=shift(first.x,dx),z=shift(first.z,dz)
  return selected.map(b=>({...b,x:b.x+x,z:b.z+z}))
}
// Align against the first selection, not array order. Distribute by free space,
// including quarter turns. Only the final centres are rounded to a millimetre.
export function transform(selected,command){
  if(command==='rotate')return selected.map(b=>({...b,turn:(b.turn+1)%4}))
  const axis=command.endsWith('X')?'x':'z',size=b=>dimensions(b)[axis==='x'?0:1]
  if(command.startsWith('align'))return selected.map(b=>({...b,[axis]:selected[0][axis]}))
  if(!command.startsWith('space')||selected.length<3)return selected
  const ordered=[...selected].sort((a,b)=>a[axis]-b[axis])
  const first=ordered[0],last=ordered.at(-1)
  const start=first[axis]-size(first)/2,end=last[axis]+size(last)/2
  const gap=(end-start-ordered.reduce((sum,b)=>sum+size(b),0))/(ordered.length-1)
  if(gap<0)throw Error('两端之间没有足够的空间，请先移开外侧对象。')
  let pos=start
  return ordered.map(b=>{
    const center=Math.round(pos+size(b)/2)
    pos+=size(b)+gap
    return {...b,[axis]:center}
  })
}
export function conflict(layout,items,proposed){
  const edited=new Map(proposed.map(b=>[geometryKey(b),b]))
  const all=items.map(b=>edited.get(geometryKey(b))||b)
  for(const b of proposed){
    const r=bounds(b)
    if(r.left<0||r.top<0||r.right>layout.width||r.bottom>layout.depth)return `布局越界：${b.id}。请移回厂房范围。`
    const hit=all.find(x=>x!==b&&intersects(r,bounds(x)))
    if(hit)return `布局重叠：${b.id} 与 ${hit.id}。请留出空间。`
  }
  return ''
}
export function withGeometry(layout,proposed){
  const next=structuredClone(layout)
  const byId=new Map([...next.machines,...next.racks].map(b=>[geometryKey(b),b]))
  for(const b of proposed){
    const dest=byId.get(geometryKey(b))
    if(!dest)throw Error('布局对象已变化，请重新选择。')
    const {x,z,turn}=b
    Object.assign(dest,{x,z,turn})
  }
  return next
}
