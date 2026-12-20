import {viewport} from './viewport.js'
import {factoryGeometry} from './geometry.js'
import {projectScene} from './scene-board.js'
import {profiles} from './twins.js'
import {esc} from './ui.js'

// No wall clock. At equal timestamps use the last committed state, just as
// in Simulation. Rebase X/Z for this drawing only, never the factory model.
export function assembly(stage,plan,scope,selected,pose,trial,pick){
  const ids=new Set(scope.machines.map(b=>b.asset))
  const layout={width:scope.width,depth:scope.depth,lanes:plan.layout.lanes.filter(l=>ids.has(l.origin)&&ids.has(l.destination))}
  const local=frame=>({...frame,layout,items:frame.items.filter(o=>ids.has(o.asset)).map(o=>({...o,areas:[],x:o.x-scope.x,z:o.z-scope.z,
    state:o.asset===selected&&!o.state?'focus':o.state}))})
  const base=local(plan),frames=[...new Map((trial?.frames||[]).map(f=>[f.time_ms,f])).values()]
  const current=base.items.find(o=>o.asset===selected)
  if(pose.level===2&&!current?.rig)pose.level=1
  pose.subject=current?.asset
  stage.innerHTML=`<div class="su-lens"></div><div class="su-sample">${frames.length?`<label>预演时点<select aria-label="预演时点"><option value="">静态设计</option>${frames.map((f,i)=>`<option value="${i}">${f.time_ms} ms / #${f.seq}</option>`).join('')}</select></label><input aria-label="预演毫秒" type="range" min="${frames[0].time_ms}" max="${frames.at(-1).time_ms}" step="1"><output></output>`:'<p>静态设计。编译并预演后可按原生事件时点查看。</p>'}</div>`
  const surface=stage.querySelector('.su-lens'),sample=stage.querySelector('.su-sample select')
  const gpu=viewport(surface,base,factoryGeometry,o=>pick({device:o.asset}),pose)
  const levels=surface.querySelectorAll('button[data-lod]')
  if(levels.length){
    levels[0].textContent='轮廓';levels[1].textContent='本层';levels[2].disabled=!current?.rig
    levels[2].title='选中已绑定模型的设备后查看精细装配'
  }
  if(sample){
    const slider=stage.querySelector('input'),output=stage.querySelector('output')
    const show=ms=>{
      pose.ms=ms;pose.trial=new WeakRef(trial)
      slider.value=ms??frames[0].time_ms
      if(ms==null){sample.value='';output.textContent='';gpu.update(base);return}
      const i=frames.findLastIndex(f=>f.time_ms<=ms),f=frames[i]
      sample.value=String(i)
      const jobs=f.scene.lots.filter(l=>ids.has(l.machine)).map(l=>`${l.order} / ${l.step} / ${l.machine}`)
      output.textContent=`${ms} ms　${jobs.join('、')||'此时本层无在机批次'}`
      gpu.update({...local(projectScene(plan,f.scene)),ms,time:ms,at:f.time_ms})
    }
    sample.onchange=()=>show(sample.value===''?null:frames[+sample.value].time_ms)
    slider.oninput=()=>show(+slider.value)
    show(pose.trial?.deref()===trial?pose.ms:null)
  }else gpu.update(base)
  return gpu
}
export function assemblyFields(b,{input,size,pair,select,button}){
  const t=b.twins[0],motion=t?.motions[0]
  return `<h4>设备包络与模型</h4>${pair(size(b)+input('height','高 mm',b.height,true))}`+
    select('profile','设备装配',[['','仅轮廓'],...[...profiles.values()].map(r=>[r.id,r.label+' / '+r.id])],t?.profile)+
    select('clip','开工动作',[])+pair(input('period','示意周期 ms',motion?.period??2500,true)+select('repeat','采样方式',[['loop','循环'],['swing','往返'],['once','单次']],motion?.repeat))+
    button('assembly','应用位置、尺寸与模型')+'<p>开工动作仅为示意，周期不改变工艺节拍。设备占地按平面包络检查。</p>'
}
export function wireAssembly(panel,b){
  const field=k=>panel.querySelector(`[name=${k}]`),profile=field('profile'),clip=field('clip')
  const sync=()=>{field('period').disabled=field('repeat').disabled=!clip.value}
  profile.onchange=()=>{
    const rig=profiles.get(profile.value),old=b.twins[0]
    clip.innerHTML='<option value="">静态</option>'+(rig?.clips||[]).map(c=>`<option value="${esc(c.name)}">${esc(c.title)}</option>`).join('')
    if(rig?.id===old?.profile&&old?.motions[0])clip.value=old.motions[0].clip
    clip.disabled=!rig;sync()
  }
  clip.onchange=sync;profile.onchange()
}
export function assemblyValue(f){
  if(!f.profile)return []
  const rig=profiles.get(f.profile)
  if(!rig||f.clip&&!rig.clips.some(c=>c.name===f.clip))throw Error('请核对设备模型与动作。')
  if(f.clip&&(!/^\d+$/.test(f.period)||+f.period<100||+f.period>3600000))throw Error('示意周期须为 100 至 3600000 毫秒的整数。')
  return [{profile:f.profile,motions:f.clip?[{clip:f.clip,period:+f.period,repeat:f.repeat}]:[]}]
}
