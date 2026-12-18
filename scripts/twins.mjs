import {execFileSync} from 'node:child_process'
import {readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {station,pathFor} from '../web/stations.js'

function chunks(bytes){
  if(bytes.toString('ascii',0,4)!=='glTF'||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length)
    throw Error('Invalid GLB')
  const end=20+bytes.readUInt32LE(12)
  return [JSON.parse(bytes.subarray(20,end)),bytes.subarray(end+8)]
}
// Group by material and moving assembly. Rounded shoulders on the housings,
// true cylinders for rollers, shafts, nozzles and reel hubs.
function surfaces(parts){
  const colors=new Map()
  for(const [x,y,z,w,h,d,color,axis] of parts){
    if(!colors.has(color))colors.set(color,{p:[],n:[],i:[]})
    const {p,n,i}=colors.get(color)
    const size=[w/2,h/2,d/2]
    function add(pt,normal){
      p.push(x+pt[0],y+pt[1],z+pt[2]);n.push(...normal)
      return p.length/3-1
    }
    if(axis){
      const ax='xyz'.indexOf(axis),u=(ax+1)%3,v=(ax+2)%3
      const vec=(a,b,c)=>{const t=[];t[ax]=a;t[u]=b;t[v]=c;return t}
      const point=(s,t)=>vec(s*size[ax],size[u]*Math.cos(t),size[v]*Math.sin(t))
      for(const s of [-1,1]){
        const normal=vec(s,0,0),center=add(vec(s*size[ax],0,0),normal)
        for(let j=0;j<24;j++){
          const a=j*Math.PI/12,b=(j+1)*Math.PI/12
          const l=add(point(s,a),normal),r=add(point(s,b),normal)
          i.push(center,...(s>0?[l,r]:[r,l]))
        }
      }
      const start=p.length/3
      for(let j=0;j<=24;j++){
        const a=j*Math.PI/12
        for(const s of [-1,1])add(point(s,a),vec(0,Math.cos(a),Math.sin(a)))
        const k=start+2*j
        if(j)i.push(k-2,k,k-1,k-1,k,k+1)
      }
    }else{
      const radius=Math.min(...size)>.019 ? .008 : 0
      for(let ax=0;ax<3;ax++)for(const side of [-1,1]){
        const u=(ax+1)%3,v=(ax+2)%3
        const grid=k=>radius?[-size[k],radius-size[k],size[k]-radius,size[k]]:[-size[k],size[k]]
        const col=grid(u),row=grid(v)
        for(let a=0;a<row.length;a++)for(let b=0;b<col.length;b++){
          const pt=[],normal=[0,0,0]
          pt[ax]=side*size[ax];pt[u]=side*col[b];pt[v]=row[a]
          normal[ax]=side
          if(radius){
            const delta=pt.map((f,k)=>Math.sign(f)*Math.max(0,Math.abs(f)-size[k]+radius))
            const len=Math.hypot(...delta)
            for(let k=0;k<3;k++){normal[k]=delta[k]/len;pt[k]+=radius*normal[k]-delta[k]}
          }
          const j=add(pt,normal),m=j-col.length
          if(a&&b)i.push(m-1,m,j,m-1,j,j-1)
        }
      }
    }
  }
  return colors
}
function detail(kind,clip,original){
  const [g,bin]=original?chunks(original):[{asset:{version:'2.0',generator:'O2MES'},
    scenes:[{nodes:[]}],scene:0,meshes:[],nodes:[],bufferViews:[],accessors:[],animations:[],materials:[]},Buffer.alloc(0)]
  const blocks=[bin]
  let length=bin.length
  function attr(data,type,bounds=false){
    const align=(4-length%4)%4
    if(align){blocks.push(Buffer.alloc(align));length+=align}
    const b=Buffer.from(data.buffer),width={SCALAR:1,VEC3:3,VEC4:4}[type]
    const bufferView=g.bufferViews.push({buffer:0,byteLength:b.length,byteOffset:length})-1
    length+=b.length;blocks.push(b)
    const spec={bufferView,type,count:data.length/width,componentType:data instanceof Uint16Array?5123:5126}
    if(bounds){
      spec.min=Array(width).fill(Infinity);spec.max=Array(width).fill(-Infinity)
      data.forEach((v,i)=>{const j=i%width;spec.min[j]=Math.min(spec.min[j],v);spec.max[j]=Math.max(spec.max[j],v)})
    }
    return g.accessors.push(spec)-1
  }
  function group(name,parts,translation){
    const primitives=[]
    for(const [color,{p,n,i}] of surfaces(parts)){
      if(p.length/3>65535)throw Error('Split large material '+name)
      const baseColorFactor=[16,8,0].map(k=>((color>>k)&255)/255).concat(1)
      const material=g.materials.push({pbrMetallicRoughness:{baseColorFactor,metallicFactor:.25,roughnessFactor:.5}})-1
      const attributes={POSITION:attr(new Float32Array(p),'VEC3',true),NORMAL:attr(new Float32Array(n),'VEC3')}
      primitives.push({attributes,material,indices:attr(new Uint16Array(i),'SCALAR')})
    }
    const mesh=g.meshes.push({primitives,name})-1
    const node=g.nodes.push({name,mesh,translation})-1
    g.scenes[g.scene??0].nodes.push(node)
    return node
  }
  const assembly=station(kind,true)
  let pivot,tool=assembly.tool
  if(original){
    // The source centre has a working door but no spindle clip. Show the
    // head through a cutaway window, keeping the guard closed during work.
    for(const node of g.nodes)if(node.children)node.children=node.children.filter(i=>!g.nodes[i].name.endsWith('/glass'))
    pivot=[-.58,1.576,1.055]
    group('Work zone',[[0,0,-.012,.81,.72,.018,0x203749],[0,-.263,0,.7,.081,.11,0x87a5b7],
      [0,.21,0,.27,.23,.106,0xe2e9eb],[0,.058,0,.181,.131,.114,0x5997a3,'y']],pivot)
    tool=[[0,0,0,.108,.211,.108,0xb6c7d3,'y'],[0,-.159,0,.044,.138,.044,0xe09d38,'y'],
          [.057,-.053,0,.041,.059,.039,0xff9f29]]
  }else{
    group('Enclosure',assembly.base,[0,0,0])
    if(clip==='circulate'||clip==='coupling'){
      pivot=clip==='coupling'?[0,.627,.104]:[-.064,.645,.315]
      tool=tool.map(([x,y,z,...rest])=>[x-pivot[0],y-pivot[1],z-pivot[2],...rest])
    }
  }
  const node=group(clip,tool,pivot??[0,0,0])
  const values=pivot?Array.from({length:9},(_,i)=>{
    const a=Math.PI*i/8
    const axis=clip==='coupling'?0:clip==='circulate'?2:1
    const q=[0,0,0,Math.cos(a)]
    q[axis]=Math.sin(a)
    return q
  }):pathFor(clip,kind)
  const input=attr(Float32Array.from(values,(_,i)=>i/(values.length-1)),'SCALAR',true)
  const output=attr(new Float32Array(values.flat()),pivot?'VEC4':'VEC3')
  g.animations.push({name:clip,samplers:[{input,output,interpolation:'LINEAR'}],
    channels:[{sampler:0,target:{node,path:pivot?'rotation':'translation'}}]})
  g.buffers=[{byteLength:length}]
  const js=JSON.stringify(g),json=Buffer.from(js+' '.repeat((4-Buffer.byteLength(js)%4)%4))
  const words=(...list)=>Buffer.from(new Uint32Array(list).buffer)
  return Buffer.concat([words(0x46546c67,2,28+json.length+length,json.length,0x4e4f534a),json,
    words(length,0x004e4942),...blocks])
}

export async function buildTwins(){
  const catalog=JSON.parse(execFileSync(process.env.SCHEME_BIN||process.env.CHEZ||'scheme',
    ['--script','scripts/twin-catalog.ss'],{encoding:'utf8'}))
  const sources=JSON.parse(await readFile('assets/twins/sources.json','utf8'))
  const locked=JSON.parse(await readFile('assets/twins/integrity.json','utf8'))
  if(new Set(catalog.map(p=>p[0])).size!==catalog.length)throw Error('Duplicate profile')
  return Promise.all(catalog.map(async ([id,label,kind,...actions],index)=>{
    if(!/^[a-z]+-v[0-9]+$/.test(id))throw Error('Bad local model key '+id)
    const source=sources[id]
    const input=source?await readFile('assets/twins/'+id+'.glb'):null
    const bytes=input&&kind!=='mill'?input:detail(kind,actions[0][0],input)
    const [g]=chunks(bytes)
    const clips=actions.map(([name,title])=>{
      const i=g.animations.findIndex(a=>a.name===name)
      if(i<0)throw Error(id+' missing '+name)
      return {name,title,index:i}
    })
    const meshCount=g.meshes.reduce((sum,m)=>sum+m.primitives.length,0)
    const triangles=g.meshes.flatMap(m=>m.primitives).reduce((n,p)=>n+g.accessors[p.indices].count/3,0)
    const sha256=createHash('sha256').update(bytes).digest('hex')
    // A release references the versioned profile by name. Never let a
    // rebuild silently substitute another mesh/clip behind an existing key.
    if(locked[id]!==sha256)
      throw Error('三维资产与版本不符，请核对新版本及摘要 '+id+' '+sha256)
    const url='/'+id+'-'+sha256.slice(0,12)+'.glb'
    await writeFile('web/dist'+url,bytes)
    return {id,label,kind,index,clips,source:source?.source,meshCount,triangles,sha256,url,
      min:source?.min??[-.5,0,-.5],max:source?.max??[.5,1,.5]}
  }))
}
