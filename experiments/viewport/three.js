import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
export function create(canvas,context){
  const gpu=new T.WebGLRenderer({canvas,context,antialias:true}),scene=new T.Scene(),camera=new T.Camera(),loader=new GLTFLoader()
  const cache=new Map(),cube=new T.BoxGeometry(),material=new T.MeshLambertMaterial(),light=new T.DirectionalLight(0xffffff,2)
  const matrix=new T.Matrix4(),color=new T.Color()
  light.position.set(1,3,2);scene.background=new T.Color(0xeef3fa)
  const stage=new T.Group();scene.add(stage,new T.AmbientLight(0xffffff,1.6),light)
  let mesh,active
  function upload(boxes){
    for(let i=0;i<boxes.length;i+=9){
      mesh.setMatrixAt(i/9,matrix.makeScale(boxes[i+3],boxes[i+4],boxes[i+5]).setPosition(boxes[i],boxes[i+1],boxes[i+2]))
      mesh.setColorAt(i/9,color.fromArray(boxes,i+6).convertSRGBToLinear())
    }
    mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true
  }
  return {
    async install(r,b){
      const obj=await loader.parseAsync(b,''),mixer=new T.AnimationMixer(obj.scene),clip=obj.animations[r.clips[0].index]
      mixer.clipAction(clip).play();cache.set(r.index,{mixer,duration:clip.duration,root:obj.scene})
    },
    prepare(boxes,rig){
      stage.clear();mesh?.dispose();mesh=null;active=rig&&cache.get(rig.index)
      if(active)stage.add(active.root)
      else{
        mesh=new T.InstancedMesh(cube,material,boxes.length/9);mesh.frustumCulled=false;stage.add(mesh)
        upload(boxes)
      }
    },
    draw(v,boxes,d,dynamic){
      if(dynamic)upload(boxes)
      camera.projectionMatrix.fromArray(v)
      if(active){
        active.mixer.setTime(d[2]*active.duration)
        stage.position.fromArray(d,3);stage.scale.fromArray(d,6);active.root.position.fromArray(d,9)
      }else{stage.position.set(0,0,0);stage.scale.set(1,1,1)}
      gpu.render(scene,camera)
    }
  }
}
