// operations/scenarios.js with kernel previews, not the prototype replay clock.
import {action,block,btn,esc,head,note,props,row,split,stamp,strip,table} from './shared.js'
export const labTabs=['推演场景','虚拟运行','结果对比']
export const newLab=()=>({tab:0,editing:false,scenario:null,result:null,busy:false,error:'',draft:{name:'',asset:'',start:0,duration:60000}})
export function labPage(lab,run,tools,partial,origin){
  const {tab,editing,scenario:c,result:r,draft:d}=lab,base=run.status,jobs=base.operations?.jobs||[]
  const basis=head(labTabs[tab])+strip('如果制造条件改变，哪些安排需要复核？','以当前工程和独立试制输入为基准。分支只在内存试算，不影响现场。')
  const msg=(lab.error?`<p role="alert">${esc(lab.error)}</p>`:'')+(lab.busy?'<p role="status">正在读取内核预演结果…</p>':'')
  const sources=block('选择推演基准',table(['基准','范围','用途'],[row([esc(run.model.name)+' v'+esc(run.model.version),jobs.length+' 张工单　/　#'+base.seq,partial?'当前试制截面':'完整试制输入'])]))
  const editor=`<form data-lab-edit><div class="fields"><label>场景名称<input name="name" maxlength="80" required value="${esc(d.name)}"></label><label>停机设备<select name="asset" required><option value="">选择设备</option>${run.model.assets.filter(x=>run.model.pools.some(p=>p.id===x.pool&&p.kind==='machine')).map(x=>`<option value="${esc(x.id)}" ${x.id===d.asset?'selected':''}>${esc(x.id+'　'+(x.label||''))}</option>`).join('')}</select></label>${['start','duration'].map((k,i)=>`<label>${i?'停机时长':'停机开始'} ms<input name="${k}" required type="number" min="${i}" max="2147483647" value="${esc(d[k])}"></label>`).join('')}</div><div class="actions">${btn('lab','cancel','取消','sub')}<button type="submit" class="primary">建立场景</button></div></form>`
  const launch=action('lab',c?'修改条件':'创建第一个场景','Plus','primary','edit',partial||lab.busy?'disabled':'')
  const side=head('实验边界','',2)+note(partial?'当前是历史截面。请先选择期末，本页不会自动切到未来。':'只验证当前试制输入，不能推断现场产能或交付承诺。','warn')+(c&&!partial?block('实验条件',strip(esc(c.name),esc(c.asset))+props([['停机开始',stamp(c.start)],['时长',stamp(c.duration)]])+action('lab','运行隔离分支','Play','primary','run',lab.busy||editing?'disabled':'')+launch):block('开始实验',launch))
  const references=origin&&!partial?Object.entries({工程对象:origin.object,工单:origin.job,生产批:origin.lot,派工:origin.token?'#'+origin.token:null,设备:origin.asset}).filter(([,v])=>v):[]
  const context=references.length?block('带入的核对对象',props(references)+note('这些对象用于定位问题，不替换基准输入或已有场景条件。')):''
  let body=context+sources+block('准备推演条件',editing&&!partial?editor:c&&!partial?note('当前场景：'+esc(c.name)+'，可运行或修改条件。'):note('核对工单与工艺后，再改变一个设备停机条件。'))
  if(tab&&!partial){
    if(!r)body=note('本场景还没有运行结果。请先建立并运行独立分支。')
    else if(tab===1)body=block('分支记录 · '+esc(c.name),props([['截至',stamp(r.status.time_ms)],['事件序号','#'+r.status.seq]])+table(['序号','时点','请求','原始事件'],r.events.map(x=>row(['#'+x.seq,stamp(x.time_ms),esc(x.request_id),esc(JSON.stringify(x.event))]))))
    else{
      const changed=r.status.operations?.jobs||[],ids=new Set([...jobs,...changed].map(j=>j.id))
      const value=j=>j?`${j.good??'未提供'} / ${j.qty} ${j.unit}　${stamp(j.end_ms)}`:'未列入'
      body=(c.start>=base.time_ms?note('停机不在基准试制期内，不能据此判断交付影响。','warn'):'')+block('工单产出与结束时间',table(['工单','基准','分支','结束时间变化'],[...ids].map(id=>{
        const a=jobs.find(x=>x.id===id),b=changed.find(x=>x.id===id)
        const comparable=a&&b&&['part','recipe','unit','qty','due'].every(k=>a[k]===b[k])&&Number.isFinite(a.end_ms)&&Number.isFinite(b.end_ms)
        return row([esc(id),esc(value(a)),esc(value(b)),comparable?stamp(b.end_ms-a.end_ms):'不可比'],id===origin?.job)
      })) +note('差异为分支减基准。未结束或需求不一致时不计算收益。'))
    }
  }
  return split(basis+msg+body+`<details><summary>基准试制 · 内核预演与工程工具</summary>${tools}</details>`,side,'lab wb-report')
}
export async function runBranch(lab,run,api,draw){
  if(!lab.scenario||lab.busy||lab.editing)return
  lab.busy=true;lab.error='';lab.result=null;draw()
  const {asset,start,duration}=lab.scenario
  try{
    const r=await api('/api/preview',{source:run.source,scenario:run.scenario,outage:{asset,start,duration}})
    if(!r.ok||r.source!==run.source||!r.status||!r.events)throw Error(r.error||'未取得匹配的工程预演结果。')
    lab.result=r;lab.tab=1
  }catch(e){lab.error=e.message}finally{lab.busy=false;draw()}
}
