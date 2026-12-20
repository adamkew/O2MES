import {station} from '../../../web/stations.js'
import {dimensions} from '../../../web/layout-model.js'

// Drawing units: 100 mm. The plate and envelopes are projections of the model.
// These six teaching illustrations are artwork only, never a capability lookup.
const art={'PR-01':'press','BIW-01':'weld','PT-01':'paint','GA-01':'marriage','ADJ-01':'aim','EOL-01':'light'}
const point=(x,z,y=0)=>[x-z*.48,z*.68+x*.17-y*.91]
const pos=(x,z,y)=>point(x,z,y).join(',')
const poly=(points,c)=>`<polygon points="${points}" fill="var(--${c})"/>`
function box(x,z,y,w,d,h,tone='ice'){
  const a=x-w/2,b=x+w/2,c=z-d/2,e=z+d/2,v=y+h
  return poly(`${pos(b,c,y)} ${pos(b,e,y)} ${pos(b,e,v)} ${pos(b,c,v)}`,tone+'-side')+
    poly(`${pos(a,e,y)} ${pos(b,e,y)} ${pos(b,e,v)} ${pos(a,e,v)}`,tone+'-front')+
    poly(`${pos(a,c,v)} ${pos(b,c,v)} ${pos(b,e,v)} ${pos(a,e,v)}`,tone)
}
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('')
const group=(x,z,y,s)=>`<g transform="translate(${pos(x,z,y)})">${s}</g>`
function car(y){
  const wheel=x=>`<g transform="translate(${x} 0) skewY(10)"><circle r="3.7" fill="var(--dark-front)"/><circle r="2.2" fill="var(--steel)"/><circle r="1.2" fill="var(--dark)"/></g>`
  return group(0,6,y,`<g transform="skewY(9.65)">
    <path d="M-25 -5 L-19 -14 L-10 -16 L-3 -21 H12 L20 -15 L30 -13 V-7 L23 0 H-24Z" fill="var(--steel)"/>
    <path d="M-25 -6 L-16 -9 L-8 -16 H6 L14 -10 L24 -8 V-2 H-25Z" fill="var(--ice)"/>
    <path d="M-8 -16 L-3 -21 H12 L6 -16Z M14 -10 L20 -15 L30 -13 L24 -8Z" fill="var(--ice)"/>
    <path d="M-14 -10 L-7 -15 H-3 V-10Z M-2 -15 H5 L12 -10 H-2Z M7 -16 L13 -20 L19 -15 L14 -11Z" fill="var(--dark-front)"/>
    <path d="M24 -8 L30 -13 V-7 L24 -2Z" fill="var(--steel-side)"/>
    <path d="M-25 -6 L-14 -9 L14 -9 L24 -7 V-2 H-25Z" fill="var(--ice-front)"/>
    <path d="M-2 -10 V-3 M11 -10 L10 -3 M-24 -3 H22" stroke="var(--steel-side)" stroke-width=".5" fill="none"/>
    <path d="M18 -7 H24 V-5 H20Z" fill="var(--ice)"/><path d="M-25 -6 H-21 V-5 H-25Z" fill="var(--brand)"/>${wheel(-15)}${wheel(15)}</g>`)
}
function arm(x,z,dir=1){
  return box(x,z,2,7,7,4,'dark')+group(x,z,6,`<g transform="scale(${dir} 1)">
    <path d="M0 0 L-4 -11 L8 -19 L16 -15" stroke-width="5.4" fill="none" stroke-linejoin="round" stroke="var(--orange-side)"/>
    <path d="M0 -1 L-4 -12 L8 -20 L16 -16" stroke-width="4.5" fill="none" stroke-linejoin="round" stroke="var(--brand)"/>
    ${[[0,0],[-4,-12],[8,-20],[16,-16]].map(([a,b])=>`<circle cx="${a}" cy="${b}" r="2.7" fill="var(--dark-front)"/><circle cx="${a}" cy="${b}" r="1.6" fill="var(--orange)"/>`).join('')}
    <path d="M17 -16 L19 -15 V-11" fill="none" stroke="var(--dark-front)" stroke-width="2"/></g>`)
}
const panel=(x,z)=>box(x,z,2,4,3,10,'dark')+box(x,z,11,7,3,6,'steel')+box(x,z+1.6,12,5,.3,3,'dark')+box(x,z+2,13,3,.2,1,'ice')
function automobile(kind){
  let parts=box(0,0,0,60,28,2,'dark')+box(0,0,2,59,27,.9,'steel')
  if(kind==='press'){
    parts+=box(0,0,3,55,24,4,'dark')+box(0,0,7,33,21,3,'steel')+box(0,-4,10,34,6,14,'dark')
    for(const x of [-22,22])parts+=box(x,0,7,9,23,19)+box(x,12,8,5,1,15,'steel')
    parts+=box(0,0,17,33,19,5,'orange')+box(0,0,22,55,25,8)+box(0,13,24,24,.4,3,'dark')+box(0,0,30,34,15,2,'steel')
  }else if(kind==='paint'){
    parts+=box(0,0,3,58,24,23)+box(0,12.5,4,57,1,3,'dark')+box(0,12.5,22,58,1,1,'orange')
    parts+=repeat(4,i=>box(i*13-20,13,10,11,.5,10,'dark')+box(i*13-22,13.4,11,1,.2,8,'steel'))
    parts+=repeat(3,i=>box(i*15-15,-3,26,12,12,4,'steel')+repeat(4,j=>box(i*15-19+j*2.6,-3,30,1,9,.4,'dark')))
  }else{
    parts+=repeat(11,i=>box(i*5-25,0,3,2,19,1,'ice'))
    if(kind==='weld')parts+=arm(-19,-10)+arm(20,-10,-1)
    if(kind==='marriage')parts+=box(0,0,4,45,17,4,'orange')+box(0,0,8,50,18,2,'dark')
    if(kind==='light')parts+=box(22,-10,3,5,4,20,'dark')+box(22,0,21,6,24,3,'steel')
    parts+=car(kind==='marriage'?12:7)
    if(kind==='weld')parts+=arm(-18,11)+arm(20,12,-1)
    if(kind==='light')parts+=box(22,11,3,5,4,20,'dark')+box(22,12,14,6,5,4,'orange')
    if(kind==='aim')parts+=box(25,6,3,4,9,14,'dark')+box(25,7,17,6,10,2,'orange')
  }
  return parts+panel(27,12)
}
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
  if(art[b.asset]&&!b.twins.length)return `<g transform="scale(${w/62} ${h/36+.18})">${automobile(art[b.asset])}</g>`
  const {base,tool}=station(b.twins[0]?.profile.replace(/-v\d+$/,'')||b.shape)
  return [...base,...tool].sort((a,b)=>a[1]+a[2]-b[1]-b[2]).map(([x,y,z,X,Y,Z,c])=>box(x*w,z*d,(y-Y/2)*h,X*w,Z*d,Y*h,finish.get(c)||'dark')).join('')
}
// The plate, detail and route strip share the same symbols.
function symbol(b){
  const [w,d]=dimensions(b).map(x=>x/100),h=b.height/100
  return `<g id="fig-${b.asset||b.bin}">${equipment(b,w,d,h)}</g>`
}
export const figures=l=>`<svg class="defs" aria-hidden="true"><defs>${[...l.machines,...l.racks].map(symbol).join('')}</defs></svg>`
export function portrait(b){
  if(!b)return ''
  const [w,d]=dimensions(b).map(x=>x/100),h=b.height/100,s=Math.max(w+.5*d,(h+d*.7)*1.3)*1.15
  return `<svg viewBox="${-s/2} ${-h*.45-s*.4} ${s} ${s*.8}" aria-hidden="true"><use href="#fig-${b.asset||b.bin}"/></svg>`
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
  const grid=repeat(Math.ceil(w/10),i=>line(i*10,0,i*10,d))+repeat(Math.ceil(d/10),i=>line(0,i*10,w,i*10))
  plate+=`<path class="mesh" d="${grid}"/>`
  const items=[...layout.racks,...layout.machines].sort((a,b)=>a.z-b.z||a.x-b.x)
  const tags=[]
  plate+=items.map(b=>{
    const id=b.asset||b.bin,x=b.x/100,z=b.z/100,[bw,bd]=dimensions(b).map(v=>v/100)
    const [X,Y]=project(x,z),picked=selected.includes(id),on=active.includes(id)
    const text=flat||b.bin||w<300?id:(names[id]||id),fs=(w>300?6.6:5.2)*(flat?.85:1)
    const size=fs*(1+Array.from(text).reduce((n,c)=>n+(c.charCodeAt(0)>255?1:.6),0))
    const labelY=flat?1:bd*.34+fs*.85
    // Render callouts above the whole assembly, not behind the next row of racks.
    if(labels||picked||flat)tags.push(`<g class="object${picked?' pick':''}" data-go="machine" data-id="${id}" aria-hidden="true" transform="translate(${X} ${Y+labelY})"><rect class="tag" x="${-size/2}" y="${-fs}" width="${size}" height="${fs*1.54}" rx="1.3"/><text text-anchor="middle" font-size="${fs}" y="${fs*.12}">${text}</text></g>`)
    return `<g class="object${picked?' pick':''}${on?' running':''}" data-go="machine" data-id="${id}" role="button" tabindex="0" aria-label="${id}${busy?(on?' 有未报工派工':' 无未报工派工'):''}">
      ${envelope(x,z,bw+(flat?0:3),bd+(flat?0:3),flat,'outline')}
      <g transform="translate(${X} ${Y})">${flat?'':`<use href="#fig-${id}"/>`}
      ${on?`<circle class="live-dot" cx="${bw*.4}" cy="${flat?-bd*.4:-b.height/100}" r="${3*scale}"/>`:''}</g></g>`
  }).join('')
  return `<div class="drafting" tabindex="0" aria-label="${flat?'平面图':'轴测示意图'}，放大后可滚动画布"><svg class="drawing ${flat?'plan':''}" viewBox="${view.join(' ')}" width="${zoom*100}%" height="${zoom*100}%" aria-label="工厂布局">${plate}${tags.join('')}</svg></div>`
}
