import {station,pathFor} from './stations.js'
import {sample,detailSpec} from './twins.js'

// All dimensions in mm. Render meshes are disposable projections.
const colors=new Map()
export function primitives(){
  const boxes=[],rollers=[]
  function box(x,y,z,w,h,d,color){
    if(!colors.has(color))colors.set(color,[16,8,0].map(b=>((color>>b)&255)/255))
    boxes.push(x,y,z,w,h,d,...colors.get(color))
  }
  function local(o){
    const c=[1,0,-1,0][o.turn],s=[0,1,0,-1][o.turn]
    return (x,y,z,w,h,d,color)=>{
      const X=o.x+x*o.width*c-z*o.depth*s,Z=o.z+x*o.width*s+z*o.depth*c
      const Y=(o.y??0)+y*o.height,W=w*o.width,H=h*o.height,D=d*o.depth
      if(color==='round')rollers.push(X,Y,Z,W,H,D,-o.turn*Math.PI/2)
      else box(X,Y,Z,s?D:W,H,s?W:D,color)
    }
  }
  return {box,local,boxes,rollers}
}
const shell=0xdfebf6,frame=0x47617c,windowTint=0x34637d,dark=0x243e58,steel=0x91a9c0
const status={running:0x00bc94,queued:0xffac38,down:0xf0564f,inspect:0x9064f6,held:0xeb476e,focus:0x3979f7,hit:0xed4569}
// A timeout does not end a move. A stopped vehicle keeps its remaining
// service time, and the kernel shifts due on recovery.
export function travelFraction(m,time){
  if(time==null)return .5
  const left=typeof m.paused_ms==='number'?m.paused_ms:m.due-time
  return Math.max(0,Math.min(1,1-left/m.travel_ms))
}
function stationParts(b,o,phase){
  const {base,tool}=station(o.rig.kind)
  const path=pathFor(o.clip?.name,o.rig.kind),t=phase*(path.length-1)
  const i=Math.min(Math.floor(t),path.length-2)
  const [dx,dy,dz]=path[i].map((a,k)=>a+(path[i+1][k]-a)*(t-i))
  for(const part of base)b(...part)
  const angle=phase*Math.PI*2,c=Math.cos(angle),s=Math.sin(angle)
  if(o.clip?.name==='coupling'){
    for(const [x,y,z,w,h,d,color] of tool)
      b(x,.627+(y-.627)*c-(z-.104)*s,.104+(y-.627)*s+(z-.104)*c,w,h,d,color)
    return
  }
  // Radial reference marks make rotation visible even on a symmetric tool.
  switch(o.clip?.name){
    case 'blade-spin':
      for(const x of [-.317,.317])b(x+c*.06,.805+s*.065,.13,.04,.04,.021,0xffbc44)
      break
    case 'spin':b(c*.047,.723+s*.057,.239,.036,.036,.024,0xffbc44);break
    case 'chuck-spin':
      for(let k=0;k<3;k++)b(-.15,.733+.091*Math.cos(angle+k*2.094),.108*Math.sin(angle+k*2.094),.058,.044,.069,frame)
      break
    case 'spindle':b(-.081+c*.044,.61,s*.069,.029,.047,.039,0xffbc44);break
  }
  if(o.clip?.name==='circulate'){
    for(let j=-3;j<=3;j++){
      b(-.064+j*.04*c,.645+j*.04*s,.315,.042,.052,.07,frame)
      b(-.064-j*.04*s,.645+j*.04*c,.315,.042,.052,.07,frame)
    }
    return
  }
  for(const [x,y,z,w,h,d,color] of tool)b(x+dx,y+dy,z+dz,w,h,d,color)
}

export function factoryGeometry({layout:{width:w,depth:d,lanes=[]},items,moves=[],time,at=0,ms=0,lod=1}){
  const g=primitives(),box=g.box
  if(lod===2){
    const o=items[0],pose=sample(o,at,ms)
    g.motion=pose
    g.detail=detailSpec(o,pose.phase)
    const b=g.local(o)
    b(0,-.045,0,1.18,.068,1.21,0xc6d6e5)
    b(0,-.011,0,1.12,.016,1.14,0xf9fbfd)
    b(0,-.003,0,.99,.005,.96,0xb9cada)
    b(0,-.022,.596,.63,.021,.022,status[o.state]??0x7894b3)
    return g
  }
  box(w/2,-150,d/2,w,280,d,0x97aec3)
  box(w/2,-25,d/2,w,48,d,0xe5edf5)
  const grid=1000*Math.max(1,Math.ceil(Math.max(w,d)/40000))
  for(let x=grid;x<w;x+=grid)box(x,1,d/2,13,2,d,0xcfdeeb)
  for(let z=grid;z<d;z+=grid)box(w/2,1,z,w,2,13,0xcfdeeb)
  for(const s of [-1,1]){
    box(w/2,5,d/2+s*(d/2-195),w-360,6,47,0xd5a442)
    box(w/2+s*(w/2-195),5,d/2,47,6,d-360,0xd5a442)
  }
  for(const lane of lanes.filter(l=>l.enabled==='on')){
    const a=items.find(o=>o.asset===lane.origin),b=items.find(o=>o.asset===lane.destination)
    const x=Math.abs(a.x-b.x),z=Math.abs(a.z-b.z)
    if(x)box((a.x+b.x)/2,36,a.z,x,32,220,0x5593e7)
    if(z)box(b.x,36,(a.z+b.z)/2,220,32,z,0x5593e7)
    for(const {move:m} of moves.filter(l=>l.move.lane===lane.id)){
      // Interpolate only inside a committed departure. Live has no
      // telemetry, so the carrier stays a symbolic in-transit marker.
      const t=travelFraction(m,time)
      const dist=(x+z)*t
      const px=a.x+Math.sign(b.x-a.x)*Math.min(dist,x),pz=a.z+Math.sign(b.z-a.z)*Math.max(0,dist-x)
      box(px,320,pz,1050,420,850,0x1757b4)
      box(px,770,pz,800,520,680,0xffb521)
    }
  }
  for(const o of items){
    const b=g.local(o),trim=status[o.state]??0x457dbc
    b(.04,.009,-.06,1.13,.012,1.2,0xb7c9db)
    b(0,.025,0,1.08,.024,1.1,trim)
    if(lod===0){
      const low=['bench','line','pack'].includes(o.shape)
      b(0,low ? .25 : .425,0,1,low ? .44 : .79,1,o.bin?0x7694ab:shell)
      b(0,low ? .49 : .84,0,1,.05,1,trim)
      if(!o.bin)b(0,low ? .255 : .51,.51,.72,.2,.025,frame)
      continue
    }
    if(o.rig){
      // The isolated station still shows the true phase while loading a GLB
      // or if validation fails and we have to keep the procedural geometry.
      const pose=sample(o,at,ms)
      if(items.length===1)g.motion=pose
      stationParts(b,o,pose.phase)
      b(.4,.675,-.302,.027,.614,.035,dark)
      // Entrance sill, control-panel side, and striped service clearance.
      b(0,.038,.516,.973,.01,.034,0xd3e1ee)
      for(const x of [-.47,.47])for(let i=0;i<4;i++)
        b(x,.011,.578+i*.045,.047,.011,.037,i%2?0xffbc44:0x4a5d70)
      b(.4,1,-.302,.062,.106,.068,trim)
      for(let i=0;i<Math.min(o.waiting||0,5);i++)b(-.43+i*.21,.14,-.72,.16,.2,.26,status.queued)
      continue
    }
    b(0,.065,0,1,.075,1,frame)
    if(o.shape==='rack'){
      for(const x of [-.46,.46])for(const z of [-.46,.46])b(x,.54,z,.055,.95,.045,frame)
      for(const y of [.15,.45,.75]){
        b(0,y,0,1,.04,1,0xea9944)
        if(o.stock===0)continue
        for(const x of [-.213,.213])for(const z of [-.23,.23]){
          b(x,y+.13,z,.393,.21,.398,o.state==='held'?trim:0xcda572)
          b(x,y+.238,z,.07,.009,.403,0xf4dbad)
          b(x-.095,y+.142,z+.201,.123,.088,.01,0xf4f8fc)
        }
      }
      continue
    }
    if(o.shape==='bench'||o.shape==='pack'){
      for(const x of [-.43,.43])for(const z of [-.4,.4])b(x,.37,z,.07,.55,.09,steel)
      b(0,.64,0,1,.09,1,shell)
      b(-.34,.83,-.28,.04,.28,.06,frame)
      b(-.34,.95,-.28,.29,.24,.05,windowTint)
      if(o.shape==='pack')b(.17,.83,.08,.45,.29,.65,0xcfab7e)
      else b(.15,.72,0,.5,.09,.54,trim)
    }else if(o.shape==='line'){
      b(0,.28,0,.95,.42,.92,shell)
      for(let i=-3;i<=3;i++)b(0,.5,i*.125,.96,.09,.105,'round')
      for(const x of [-.44,.44])b(x,.71,-.2,.065,.45,.23,frame)
      b(0,.91,-.2,1,.13,.26,trim)
    }else if(o.shape==='probe'){
      b(0,.27,0,.96,.34,.91,shell)
      b(0,.46,0,1,.08,1,dark)
      for(const x of [-.41,.41])b(x,.73,0,.09,.53,.26,shell)
      b(0,.95,0,.91,.1,.34,trim)
      b(0,.76,.04,.07,.28,.1,frame)
    }else if(o.shape==='oven'&&o.width>2*o.depth){
      b(0,.32,0,.97,.42,.88,shell)
      b(0,.53,0,1,.07,.95,dark)
      for(let i=-2;i<=2;i++){
        b(.17*i,.73,0,.163,.34,.84,shell)
        b(.17*i,.69,.431,.134,.13,.036,o.token?0xff9847:windowTint)
        b(.17*i,.92,0,.163,.06,.9,trim)
        b(.17*i,.97,-.05,.09,.04,.28,frame)
      }
      b(.44,.72,.4,.06,.23,.15,dark)
      b(.44,.75,.49,.04,.1,.03,0x57cde8)
    }else{
      b(0,.53,0,.97,.85,.94,shell)
      b(0,.93,0,1,.08,1,trim)
      b(-.115,.54,.47,.62,.59,.04,frame)
      b(-.115,.575,.494,.54,.38,.025,o.shape==='oven'?0xff9250:windowTint)
      b(.35,.63,.49,.16,.29,.06,dark)
      b(.35,.68,.525,.115,.12,.02,0x66cfe2)
      b(-.115,.52,.51,.018,.58,.02,steel)
      for(let i=0;i<4;i++)b(.49,.42+i*.07,0,.025,.025,.6,steel)
    }
    b(.37,1,0,.07,.17,.09,trim)
    if(o.token){
      b(0,.16,.7,.7,.12,.28,frame)
      b(0,.29,.7,.5,.2,.25,trim)
    }
    for(let i=0;i<Math.min(o.waiting||0,5);i++)b(-.43+i*.21,.14,-.72,.16,.2,.26,status.queued)
  }
  return g
}
