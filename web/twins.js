// Pure projection. Clock, committed frame and profile are the only inputs.
// A seek, a reconnect and a forward animation all sample the same function.
export const profiles=new Map((typeof __O2_RIGS__==='undefined'?[]:__O2_RIGS__).map(r=>[r.id,r]))
// The browser clock can be hours off. Anchor on the Swish response, then
// advance by monotonic time only until two 2s polls and a grace period pass.
export function liveTime(observation,now){
  if(!observation)return null
  const age=Math.max(0,now-observation.received)
  return age>5500?null:observation.server+Math.floor(age)
}
export function sample(machine,at,time){
  const spec=machine.twins?.[0]?.motions?.[0],drive=machine.drive
  if(!spec||!drive||drive.token!==machine.token||drive.machine!==machine.asset)
    return {phase:0,elapsed:0,active:false}
  const active=drive.active&&machine.state==='running'
  const elapsed=drive.working_ms+(active?Math.max(0,time-at):0)
  const u=elapsed/spec.period
  const phase=spec.repeat==='once'?Math.min(u,1):spec.repeat==='swing'?1-Math.abs((2*u)%2-1):u%1
  return {phase,elapsed,active:active&&(spec.repeat!=='once'||u<1)}
}
export function bindProfile(machine){
  const twin=machine.twins?.[0]
  if(!twin)return {}
  const rig=profiles.get(twin.profile)
  return {rig,clip:rig?.clips.find(c=>c.name===twin.motions?.[0]?.clip)}
}
export function detailSpec(o,phase){
  const {rig:r}=o
  const sizes=r.max.map((n,i)=>n-r.min[i])
  const offset=r.max.map((n,i)=>i===1?-r.min[i]:-(n+r.min[i])/2)
  // Isolated operator view uses local axes. Preserve proportions of imported
  // assemblies. Parametric rigs use normalized coordinates of the envelope.
  const scale=[o.width,o.height,o.depth].map((v,i)=>v/sizes[i])
  if(r.source)scale.fill(Math.min(...scale))
  return [r.index,o.clip?.index??r.clips[0].index,phase,o.x,0,o.z,...scale,...offset]
}

// Only the last committed frame of each millisecond is observable. Keep
// resumed intervals separate even when they retained the same token.
export function activityWindows(frames){
  const index=new Map()
  let active=new Map()
  for(const [i,f] of frames.entries()){
    if(frames[i+1]?.time_ms===f.time_ms)continue
    const next=new Map()
    for(const d of f.scene?.drives??[]){
      if(!d.active)continue
      let interval=active.get(d.machine)
      if(!interval||interval.token!==d.token){
        interval={start:f.time_ms,end:Infinity,token:d.token}
        if(!index.has(d.machine))index.set(d.machine,[])
        index.get(d.machine).push(interval)
      }
      next.set(d.machine,interval)
    }
    for(const [id,interval] of active)if(next.get(id)!==interval)interval.end=f.time_ms
    active=next
  }
  return index
}
export function watchAt(intervals,ms,end){
  const list=(intervals??[]).filter(x=>x.start<end)
  return (list.find(x=>x.end>ms)??list[0])?.start
}
