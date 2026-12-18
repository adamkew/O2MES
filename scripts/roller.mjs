// Unit roller (axis X, metres). Author a small, self-contained glTF 2.0
// asset at build time. Positions and normals use separate buffer views.
export function roller(){
  const pos=[],nor=[],idx=[]
  for(const [x,r] of [[-.5,.001],[-.5,.45],[-.45,.5],[.45,.5],[.5,.45],[.5,.001]]){
    const first=pos.length/3
    for(let i=0;i<24;i++){
      const a=i*Math.PI/12,c=Math.cos(a),s=Math.sin(a)
      pos.push(x,c*r,s*r)
      nor.push(...(r<.45?[2*x,0,0]:[0,c,s]))
      const u=first+i,v=first+(i+1)%24
      if(first)idx.push(u-24,v-24,u,v-24,v,u)
    }
  }
  const blocks=[new Float32Array(pos),new Float32Array(nor),new Uint16Array(idx)]
  let n=0
  const bufferViews=blocks.map(b=>{const byteOffset=n;n+=b.byteLength;return {buffer:0,byteOffset,byteLength:b.byteLength}})
  const data={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    buffers:[{byteLength:n}],bufferViews,accessors:[
      {bufferView:0,componentType:5126,count:pos.length/3,type:'VEC3',min:[-.5,-.5,-.5],max:[.5,.5,.5]},
      {bufferView:1,componentType:5126,count:nor.length/3,type:'VEC3'},
      {bufferView:2,componentType:5123,count:idx.length,type:'SCALAR'}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:[.32,.46,.58,1]}}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:0}]}]}
  const json=JSON.stringify(data),bytes=Buffer.from(json.padEnd(Math.ceil(json.length/4)*4))
  const words=(...values)=>Buffer.from(new Uint32Array(values).buffer)
  return Buffer.concat([words(0x46546c67,2,28+bytes.length+n,bytes.length,0x4e4f534a),bytes,
    words(n,0x004e4942),...blocks.map(b=>Buffer.from(b.buffer))])
}
