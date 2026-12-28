import {planView,catalog} from './workspaces/plan-view.js'
import {focusDetail,positions,restore} from './workspaces/shared.js'
// Private to a mounted Studio project, not the live desk or a playback cursor.
const sessions=new WeakMap()
const empty=project=>({project:project.id,generation:project.generation,title:'',ticket:crypto.randomUUID(),jobs:[],windows:[]})
const dirty=s=>!!s.edit||!!s.unknown||!s.saved&&!!(s.input.jobs.length||s.input.title)
const equalInput=(a,b)=>{
  const ordered=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v)
  return ordered(a)===ordered(b)
}
export function mountPlanning(root,project,run,api,showIntake){
  let s=sessions.get(project)
  if(!s){
    s={input:empty(project),plans:[],pendingRuns:new Map(),page:'jobs',group:0,slot:-1}
    sessions.set(project,s)
    window.addEventListener('beforeunload',e=>{if(dirty(s)||s.pendingRuns.size){e.preventDefault();e.returnValue=true}})
  }
  const model=run.model
  const current=()=>s.input.generation===project.generation&&run.source===project.source
  const replace=(input,report=null,saved=false,imported=false)=>{
    Object.assign(s,{input,report,saved,imported,group:0,slot:input.windows.findIndex(x=>x.job===input.jobs[0]?.id),modal:'',reference:null,runs:[],runId:'',scene:'',unconfirmed:s.pendingRuns.get(input.ticket),selected:input.jobs[0]?.id,edit:null,error:'',message:'',unknown:false,page:'jobs'})
  }
  const resetReport=()=>{s.report=null;s.message='';s.error=''}
  function draw(focus){
    if(!root.isConnected)return
    const pos=positions(root)
    root.innerHTML=planView(s,project,model,current())
    restore(root,pos)
    const dialog=root.querySelector('dialog')
    if(dialog){
      dialog.oncancel=e=>{e.preventDefault();s.edit=null;s.modal='';s.error='';draw('[data-plan=new]')}
      // Draft editing must allow visiting another workspace without losing input.
      if(s.edit)dialog.show();else dialog.showModal()
    }
    root.setAttribute('aria-busy',String(!!s.busy))
    if(s.unknown)root.querySelector('[data-archive]')?.setAttribute('disabled','')
    if(s.busy)root.querySelectorAll('button,select,input').forEach(el=>el.disabled=true)
    if(!current())root.querySelectorAll('.pl-editor :is(input,select,[type=submit]),[data-title]').forEach(el=>el.disabled=true)
    if(focus)root.querySelector(focus)?.focus()
  }
  s.render=draw
  const openReceipt=()=>{if(root.isConnected&&s.report?.intake)showIntake(s.report)}
  const canReplace=()=>!dirty(s)||confirm('放弃当前未保存的方案和输入？')
  async function perform(label,fn){
    if(s.busy)return
    s.busy=label;s.error='';s.message='';draw()
    try{await fn()}catch(e){s.error=e.message||'处理失败，输入已保留。'}finally{s.busy='';s.render()}
  }
  const request=async(path,body)=>{
    const r=await api('/api/plans'+path,body)
    if(!r.ok)throw new Error(r.error||'未能完成核对。')
    return r
  }
  async function list(){s.plans=(await request('')).plans}
  async function loadRuns(){
    if(!s.saved||!s.input.aps)return
    s.runs=(await request('/exercises',{ticket:s.input.ticket})).runs
  }
  function openFlow(result){
    s.runId=result.run
    if(s.unconfirmed===result.run){s.pendingRuns.delete(s.input.ticket);s.unconfirmed=''}
    if(!s.runs.some(r=>r.run===result.run))s.runs.unshift({run:result.run,scene:result.scene})
    if(root.isConnected)showIntake(result,s.selected,'evidence')
  }
  function start(index,product){
    const schedules=model.operations[0].schedules
    s.edit={index,job:index>=0?structuredClone(s.input.jobs[index]):{id:'',schedule:schedules.length===1?schedules[0].id:'',part:product?.id||'',unit:product?.unit||'',recipe:'',qty:1,priority:10,earliest:0,due:''}}
    s.page='jobs';s.error='';draw('[name=id]')
  }
  root.oninput=e=>{
    const el=e.target
    if(el.hasAttribute('data-title')){
      s.input.title=el.value
      for(const b of root.querySelectorAll('[data-plan=save],[data-plan=review],[data-plan=trial]'))b.disabled=!el.value.trim()||!s.input.jobs.length||!!s.edit||!current()||b.dataset.plan==='trial'&&(!!s.input.windows.length||!!s.report?.pending)
      if(s.report){resetReport();const pos=el.selectionStart;draw('[data-title]');root.querySelector('[data-title]').setSelectionRange(pos,pos)}
    }else if(s.edit&&el.name)s.edit.job[el.name]=el.value
  }
  root.onchange=e=>{
    const el=e.target
    if(el.hasAttribute('data-exercise-scene')){s.scene=el.value;return draw('[data-exercise-scene]')}
    if(el.hasAttribute('data-flow-run')){s.runId=el.value;return draw('[data-flow-run]')}
    if(el.name==='recipe'){s.edit.job.recipe=el.value;return draw('[name=recipe]')}
    if(el.name==='part'){
      const p=model.parts.find(x=>x.id===el.value)
      Object.assign(s.edit.job,{part:el.value,unit:p?.unit||'',recipe:''});draw('[name=part]')
    }else if(el.hasAttribute('data-compare')){
      const ticket=el.value
      if(!ticket){s.reference=null;return draw('[data-compare]')}
      perform('读取对照方案…',async()=>{s.reference=await request('/read',{ticket})})
    }else if(el.hasAttribute('data-archive')&&el.value){
      const ticket=el.value
      if(!canReplace())return draw()
      perform('读取原方案…',async()=>{const r=await request('/read',{ticket});replace(r.input,r,true);await loadRuns()})
    }else if(el.files?.length){
      const file=el.files[0]
      if(!canReplace())return draw()
      perform('核对外部输入…',async()=>{
        if(file.size>512*1024)throw new Error('文件不能超过 512 KiB。')
        const input=JSON.parse(await file.text());input.ticket=crypto.randomUUID()
        const result=await request('/review',input);replace(result.input,result,false,true)
      })
    }
  }
  root.onsubmit=e=>{
    e.preventDefault()
    if(e.target.hasAttribute('data-blank')){
      const title=e.target.elements.title.value.trim()
      if(!title){s.error='请输入计划名称。';return draw('[name=title]')}
      replace({...empty(project),title});return draw('[data-plan=new]')
    }
    if(!s.edit||s.busy||!current())return
    const {job,index}=s.edit,values=Object.fromEntries(new FormData(e.target))
    const row={...job,...values}
    for(const k of ['qty','priority','earliest','due'])row[k]=Number(row[k])
    const input=structuredClone(s.input)
    input.jobs[index<0?input.jobs.length:index]=row
    perform('核对工单…',async()=>{
      const r=await request('/review',{...input,title:input.title||'未命名方案'})
      s.input=input;s.selected=row.id;s.edit=null;s.report=input.title?r:null
      s.message=input.title?'已加入当前方案。':'请填写方案名称，再核对或保存。'
    })
  }
  root.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||s.busy)return
    const {plan:a,job,productIndex,group,slot}=b.dataset
    if(group!=null){s.group=+group;return draw(`[data-group="${group}"]`)}
    if(slot!=null||job!=null){
      if(slot!=null){s.slot=+slot;s.selected=s.input.windows[s.slot].job;s.page='windows'}
      else{s.selected=s.input.jobs[+job].id;s.slot=s.input.windows.findIndex(w=>w.job===s.selected)}
      const key=slot!=null?`.bar[data-slot="${slot}"]`:`[data-job="${job}"]`
      draw(key);root.querySelector(key)?.scrollIntoView({block:'nearest',inline:'nearest'});focusDetail(root,key);return
    }
    if(productIndex!=null)return start(-1,catalog(model)[+productIndex])
    if(!a)return
    if(a==='method'){s.modal='method';return draw()}
    if(a==='dismiss'){
      const source=s.modal==='method'?'method':'blank'
      s.modal='';s.error='';return draw(`[data-plan=${source}]`)
    }
    if(a==='cloneJob'){s.edit={index:-1,job:{...s.input.jobs.find(x=>x.id===s.selected),id:''}};return draw('[name=id]')}
    if(a==='new')return start(-1)
    if(a==='edit')return start(s.input.jobs.findIndex(j=>j.id===s.selected))
    if(a==='openSchedule')return root.querySelector('[data-plan=windows]').click()
    if(a==='cancel'||a==='exitEdit'){s.edit=null;s.error='';return draw('[data-plan=new]')}
    if(a==='remove'){
      if(!confirm('将 '+s.selected+' 移出当前候选方案？'))return
      s.input.jobs=s.input.jobs.filter(j=>j.id!==s.selected);s.selected=null;resetReport();return draw()
    }
    if(a==='jobs'||a==='windows'){s.page=a;return draw(`[data-plan=${a}]`)}
    if(a==='blank'){if(canReplace()){s.modal='blank';draw('[name=title]')}return}
    if(a==='import')return root.querySelector('[data-file]').click()
    if(a==='receipt')return openReceipt()
    if(a==='refreshRuns')return perform('核对运行目录…',loadRuns)
    if(a==='evidence'||a==='resolveFlow')return perform('读取原运行…',async()=>{
      const run=a==='resolveFlow'?s.unconfirmed:s.runId
      openFlow(await request('/evidence',{ticket:s.input.ticket,run}))
    })
    if(a==='exercise')return perform('正在隔离运行…',async()=>{
      const run=crypto.randomUUID(),ticket=s.input.ticket,scene=s.scene
      const r=await api('/api/plans/exercise',{ticket,scene,run})
      if(!r.ok){if(r.offline){s.pendingRuns.set(ticket,run);s.unconfirmed=run;s.scene=''}throw new Error(r.error)}
      openFlow(r)
    })
    if(a==='copy'){
      const input=structuredClone(s.input),id=s.selected
      delete input.aps // A local alternative must not claim the source's revision.
      input.ticket=crypto.randomUUID();input.title='';replace(input);s.selected=id
      return draw('[data-title]')
    }
    if(a==='export'||a==='download'){
      const link=document.createElement('a'),raw=a==='download'
      link.href=URL.createObjectURL(new Blob([JSON.stringify(raw?s.input:s.report,null,2)],{type:'application/json'}));link.download=raw?'plan-input.json':'plan-review.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);return
    }
    if(a==='resolve')return perform('核对保存结果…',async()=>{
      const r=await request('/read',{ticket:s.input.ticket})
      if(!equalInput(r.input,s.input))throw new Error('原编号对应的输入不同，请保留当前输入并联系管理员。')
      s.saved=true;s.unknown=false;s.report=r;s.message='已核对保存结果。';await list();await loadRuns()
    })
    if(['save','trial','review'].includes(a))perform(a==='save'?'保存中…':'核对中…',async()=>{
      const r=await api('/api/plans/'+a,s.input)
      if(!r.ok){if(a==='save'&&r.offline)s.unknown=true;throw new Error(r.error)}
      s.report=r
      if(a==='trial')openReceipt()
      if(a==='save'){
        s.input=r.input;s.saved=true;s.unconfirmed=s.pendingRuns.get(r.input.ticket);s.message=r.duplicate?'同一 APS 修订已接收，已定位原单，未重复保存。':'方案已保存，未释放。'
        await list();await loadRuns()
      }
    })
  }
  if(!s.loaded&&!s.busy)perform('读取方案目录…',async()=>{
    await list();s.loaded=true
    const ticket=new URLSearchParams(location.search).get('plan')
    if(ticket&&!dirty(s)){
      const r=await request('/read',{ticket});replace(r.input,r,true);await loadRuns()
    }
  })
  else draw()
}
