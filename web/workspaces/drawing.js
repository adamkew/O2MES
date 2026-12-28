// C 2.0-B axonometric projection. All symbols keyed by layout position, never by a sample asset ID.
import {station} from '../stations.js'
import {dimensions,geometryKey} from '../layout-model.js'
import {esc} from '../ui.js'
const point=(x,z,y=0)=>[x-z*.48,z*.68+x*.17-y*.91]
const pos=(x,z,y)=>point(x,z,y).join(',')
const poly=(points,c)=>`<polygon points="${points}" fill="var(--o2-${c})"/>`
function box(x,z,y,w,d,h,tone='ice'){
  const a=x-w/2,b=x+w/2,c=z-d/2,e=z+d/2,v=y+h
  return poly(`${pos(b,c,y)} ${pos(b,e,y)} ${pos(b,e,v)} ${pos(b,c,v)}`,tone+'-side')+
    poly(`${pos(a,e,y)} ${pos(b,e,y)} ${pos(b,e,v)} ${pos(a,e,v)}`,tone+'-front')+
    poly(`${pos(a,c,v)} ${pos(b,c,v)} ${pos(b,e,v)} ${pos(a,e,v)}`,tone)
}
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('')
function storage(w,d,h){
  const n=w>30?3:2
  let out=box(0,0,0,w,d,1,'dark')
  for(let i=0;i<2;i++){
    const y=h*i/2+1
    out+=box(0,0,y,w,d,1,'steel')+box(0,d/2,y,w,.7,1,'orange')
    out+=repeat(n,j=>{const x=(j+.5)*w/n-w/2;return box(x,0,y+1,w/n-1,d-2,h*.33,'crate')+box(x,d/2-1,y+3,3,.2,2,'ice')})
  }
  return out+repeat(n+1,j=>box(w*j/n-w/2,d/2,0,1,1,h,'dark'))+box(0,0,h,w,d,1,'steel')
}
const finish=new Map([[0xeff4f6,'ice'],[0xa5b8c6,'steel'],[0x128a91,'alloy'],[0xffac36,'orange'],[0x4fe0ee,'ice']])
function equipment(b,w,d,h){
  if(b.bin)return storage(w,d,h)
  const {base,tool}=station(b.twins?.[0]?.profile?.replace(/-v\d+$/,'')||b.shape)
  return [...base,...tool].sort((a,b)=>a[1]+a[2]-b[1]-b[2]).map(([x,y,z,X,Y,Z,c])=>box(x*w,z*d,(y-Y/2)*h,X*w,Z*d,Y*h,finish.get(c)||'dark')).join('')
}
// The plate, detail and route strip share the same symbols.
function symbol(b){
  const [w,d]=dimensions(b).map(x=>x/100),h=b.height/100
  return `<g id="fig-${b.index}">${equipment(b,w,d,h)}</g>`
}
export const figures=l=>`<svg class="defs" aria-hidden="true"><defs>${[...l.machines,...l.racks].map(symbol).join('')}</defs></svg>`
export function portrait(b){
  if(!b)return ''
  const [w,d]=dimensions(b).map(x=>x/100),h=b.height/100,s=Math.max(w+.5*d,(h+d*.7)*1.3)*1.15
  return `<svg viewBox="${-s/2} ${-h*.45-s*.4} ${s} ${s*.8}" aria-hidden="true"><use href="#fig-${b.index}"/></svg>`
}
function envelope(x,z,w,d,flat,cls){
  const p=flat?(a,b)=>`${a},${b}`:pos
  return `<polygon class="${cls}" points="${p(x-w/2,z-d/2)} ${p(x+w/2,z-d/2)} ${p(x+w/2,z+d/2)} ${p(x-w/2,z+d/2)}"/>`
}
export function drawing(layout,{flat,labels=true,zoom=1,selected=[],active=[],names={},busy=false}){
  const w=layout.width/100,d=layout.depth/100,scale=w/320
  const W=flat?w:w+d*.48,H=flat?d:d*.68+w*.17
  const view=[(flat?0:-d*.48)-W*.045,flat?-9:-25,W*1.09,H+(flat?18:40)]
  let plate=flat?'':box(w/2,d/2,-3,w,d,3,'base')
  plate+=envelope(w/2,d/2,w,d,flat,'floor')
  const project=flat?(x,z)=>[x,z]:point
  const line=(x,z,X,Z)=>`M${project(x,z)} L${project(X,Z)}`
  const grid=repeat(Math.min(1000,Math.ceil(w/10)),i=>line(i*10,0,i*10,d))+repeat(Math.min(1000,Math.ceil(d/10)),i=>line(0,i*10,w,i*10))
  plate+=`<path class="mesh" d="${grid}"/>`
  const items=[...layout.racks,...layout.machines].sort((a,b)=>a.z-b.z||a.x-b.x)
  const tags=[]
  plate+=items.map(b=>{
    const id=b.asset||b.bin,x=b.x/100,z=b.z/100,[bw,bd]=dimensions(b).map(v=>v/100)
    const [X,Y]=project(x,z),picked=selected.includes(geometryKey(b)),on=active.includes(id)
    const text=flat||b.bin||w<300?id:(Object.hasOwn(names,id)?names[id]:id),fs=(w>300?6.6:5.2)*(flat?.85:1)
    const size=fs*(1+Array.from(text).reduce((n,c)=>n+(c.charCodeAt(0)>255?1:.6),0))
    const labelY=flat?1:bd*.34+fs*.85
    // Render callouts above the whole assembly, not behind the next row of racks.
    if(labels||picked||flat)tags.push(`<g class="object${picked?' pick':''}" data-geometry="${esc(geometryKey(b))}" aria-hidden="true" transform="translate(${X} ${Y+labelY})"><rect class="tag" x="${-size/2}" y="${-fs}" width="${size}" height="${fs*1.54}" rx="1.3"/><text text-anchor="middle" font-size="${fs}" y="${fs*.12}">${esc(text)}</text></g>`)
    return `<g class="object${picked?' pick':''}${on?' running':''}" data-geometry="${esc(geometryKey(b))}" role="button" tabindex="0" aria-pressed="${picked}" aria-label="${esc(id)}${busy?(on?' 有未报工派工':' 无未报工派工'):''}">
      ${envelope(x,z,bw+(flat?0:3),bd+(flat?0:3),flat,'outline')}
      <g transform="translate(${X} ${Y})">${flat?'':`<use href="#fig-${b.index}"/>`}
      ${on?`<circle class="live-dot" cx="${bw*.4}" cy="${flat?-bd*.4:-b.height/100}" r="${3*scale}"/>`:''}</g></g>`
  }).join('')
  return `<div class="drafting" tabindex="0" aria-label="${flat?'平面图':'轴测示意图'}，放大后可滚动画布"><svg class="drawing ${flat?'plan':''}" viewBox="${view.join(' ')}" width="${zoom*100}%" height="${zoom*100}%" aria-label="工厂布局">${plate}${tags.join('')}</svg></div>`
}
