(() => {
'use strict'
const $=id=>document.getElementById(id), data=JSON.parse($('records').textContent)
const esc=x=>String(x??'未记录').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const views={plan:'制造规划',work:'制造执行',analysis:'制造分析'}
const initial=(id)=>({view:'plan',id,time:id==='unit'?944:350000,route:data[id].route,step:0,doc:'route',token:null,record:null,problem:id==='unit'?'deviation':'correction',scope:'tasks',back:null,original:null})
let s=initial('unit')
const btn=(act,value,label,{selected=null,kind='',off=false}={})=>`<button type="button" data-act="${act}" data-val="${esc(value)}"${selected===null?'':` aria-pressed="${selected}"`}${off?' disabled':''}${kind?` class="${kind}"`:''}>${esc(label)}</button>`
const number=n=>String(n).replace(/\B(?=(\d{3})+(?!\d))/g,' ')
const ms=n=>number(n)+' ms', unit=r=>r.unit==='um'?'µm':r.unit, measure=r=>r.value+' '+unit(r)
const onTime=x=>x.time_ms<=s.time
const table=(head,rows)=>`<div class="table-scroll" role="region" aria-label="${esc(head.join('、'))}" tabindex="0"><table><thead><tr>${head.map(x=>`<th scope="col">${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(x=>`<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
const heading=(label,title,sub)=>`<header class="page-head"><div><p class="kicker">${esc(label)}</p><h1>${esc(title)}</h1><p>${esc(sub)}</p></div></header>`
const empty=text=>`<p class="empty" role="status">${esc(text)}</p>`
function context(){const d=data[s.id];return {d,events:d.events.filter(onTime),readings:d.readings.filter(onTime),visits:d.visits.filter(x=>x.time<=s.time)}}
function plan({d,readings}){
  const route=d.routes.find(r=>r.id===s.route),step=route.steps[s.step],record=readings.find(r=>r.recipe===route.id&&r.step===step)
  return `${heading('制造规划','制造定义与验证','从对象或需求出发。这里展示原制品定义，不编辑当前草稿。')}${s.original?btn('original','','返回原证据',{kind:'secondary'}):''}
  <div class="seg" aria-label="规划文档">${btn('doc','route','工程对象',{selected:s.doc==='route'})}${btn('doc','demand','生产需求',{selected:s.doc==='demand'})}</div>
  ${s.doc==='demand'?`<section class="paper"><h2>生产需求</h2>${table(['工单','数量','指定路线','工序排程'],[[esc(d.job),esc(d.qty)+' '+esc(d.unit),esc(d.route),'未提供']])}<p>已有订单不等于已形成工序级排程。本原型不生成候选派工。</p></section>`:
  `<div class="planning"><aside class="rail"><h2>工艺路线</h2><p>按路线身份区分工序</p>${d.routes.map(r=>btn('route',r.id,r.id,{selected:r===route})).join('')}</aside>
  <section class="paper drawing"><div class="panel-head"><div><p class="kicker">规定工艺</p><h2>${esc(route.id)}</h2></div><span class="tag">定义 · v${esc(d.version)}</span></div><p>产品 ${esc(route.part)}　${route.steps.length} 道工序</p>
  <ol class="line definition">${route.steps.map((name,i)=>`<li>${btn('step',i,String(i+1).padStart(2,'0')+'　'+name,{selected:s.step===i})}</li>`).join('')}</ol><p class="note">连接表示定义顺序，不代表实际已派工或已经完工。</p></section>
  <aside class="paper inspector"><h2>${esc(step)}</h2><p>${esc(route.id)} / 工序 ${s.step+1}</p><dl><dt>前序</dt><dd>${esc(route.steps[s.step-1]??'无')}</dd><dt>后序</dt><dd>${esc(route.steps[s.step+1]??'无')}</dd><dt>原制品</dt><dd>模型 v${esc(d.version)}</dd></dl>${record?`<p>本次记录引用的检验范围 ${esc(record.lower)}–${esc(record.upper)} ${esc(unit(record))}。这不是可编辑字段。</p>`:''}<p class="note">离线查看，不保留编辑或发布入口。</p></aside></div>`}`
}
const names={'reading':'实测','quality-decision':'质量处置','waiting':'等待','rework-authorized':'返工用料复核','reported':'报工','dispatched':'派工'}
function work({d,events,visits,readings}){
 const waiting=s.id==='unit'?events.find(e=>e.seq===88):null, authorized=s.id==='unit'?events.find(e=>e.seq===89):null
 const task=waiting&&!authorized, visit=visits.find(v=>v.token===s.token), first=events.find(e=>s.id==='unit'&&e.seq===83), reading=readings.find(r=>r.token===(visit?.token??(task?79:null)))
 const missing=s.token!==null&&!visit
 return `${heading('制造执行','先接班，再沿工序查证','计划员教学视角 · 历史回放不授予资格。')}
 <div class="execution"><section class="paper queue"><div class="panel-head"><h2>责任与工单</h2><span class="tag">回放示例</span></div><div class="seg">${btn('scope','tasks','当时待决',{selected:s.scope==='tasks'})}${btn('scope','visits','实际派工',{selected:s.scope==='visits'})}</div>
 ${s.scope==='tasks'?(task?`<div class="task"><span class="badge">待复核</span><h3>返工用料待复核</h3><p>${esc(d.job)} / @B1　计划员</p><p>质检已判返工，需核对是否追加用料。</p>${btn('task',79,'查看本事项依据',{selected:s.token===79})}</div>`:authorized?`<p class="empty">已在 ${ms(authorized.time_ms)} 记录本次用料复核。未自动改选下一事项。</p>`:empty('此样本当前没有列出的待决事项；实际派工可单独查看。')):`<p>按本次运行与所选时点显示实际访问。</p>`}</section>
 <aside class="paper requirement"><h2>当前要求</h2>${missing?empty('原访问不在当前时点，未替换选择。'):reading?`<p class="metric">${esc(measure(reading))}</p><p>${esc(reading.characteristic)} · 范围 ${esc(reading.lower)}–${esc(reading.upper)} ${esc(unit(reading))}</p><p>${task&&reading.token===79?'本模型未配置追加用料；此处只核对当时依据。':'仅显示此访问实测，不以其他访问补齐。'}</p>${btn('trace',reading.seq,'在分析中核对证据',{kind:'primary'})}`:empty('本次未选实测，或该派工尚无读数。')}<p class="note">无生产办理入口。查看不是认领。</p></aside>
 <section class="paper flow"><div class="panel-head"><h2>随工线 · 实际访问</h2><span>${visits.length} 次</span></div>
 ${visits.length?`<ol class="line actual">${visits.map(v=>`<li>${btn('visit',v.token,(v.token===79&&s.id==='unit'?'首检':v.token===94&&s.id==='unit'?'复检':v.step)+' #'+v.token,{selected:s.token===v.token})}<small>${esc(v.machine)}</small></li>`).join('')}</ol>`:empty('该时点无派工。')}
 <div class="proof"><h3>本次凭据</h3>${task&&first&&(!visit||visit.token===79)?`<p>#83 首检实测　→　#84 返工判定　→　#88 等待用料复核</p>`:reading?`<p>派工 #${reading.token} / 实测 #${reading.seq} / ${esc(reading.reference)}</p>`:'<p>无关联实测凭据。</p>'}</div></section></div>`
}
function analysis({d,readings,events}){
 const target=readings.find(r=>r.seq===s.record), req=s.problem==='deviation', rows=req?readings.filter(r=>!r.pass):readings
 const evid=target&&events.find(e=>e.seq===target.seq), superseded=r=>readings.some(x=>x.supersedes===r.reference)
 const selected=target&&rows.includes(target)
 return `${heading('制造分析','从偏差回到原始凭据','先固定问题和范围，再选择一笔证据。只读，不推断根因。')}${s.back?btn('back','','返回原执行事项',{kind:'primary'}):''}
 <div class="analysis"><section class="paper question"><p class="kicker">调查问题</p><h2>${req?'哪一次实测超出了标准？':'同一检验访问有哪些原值与更正？'}</h2><div class="seg">${btn('problem','deviation','超差事实',{selected:req})}${btn('problem','correction','读数与更正',{selected:!req})}</div><p>范围：${esc(d.job)} · 截至 ${ms(s.time)} · 原模型 v${esc(d.version)}</p></section>
 <section class="paper differences"><div class="panel-head"><h2>读数差异</h2><span>${rows.length} 条记录 / ${new Set(rows.map(r=>r.token)).size} 次访问</span></div>
 ${rows.length?table(['检验访问','实测','当时范围','凭据及状态'],rows.map(r=>[esc('#'+r.token+' / '+r.lot),esc(measure(r)),esc(r.lower+'–'+r.upper+' '+unit(r)),btn('record',r.seq,'#'+r.seq+' '+(superseded(r)?'已被替代':r.supersedes!=='-'?'有效更正':r.pass?'范围内':'超差'),{selected:s.record===r.seq})])):empty('该时点、该问题范围内暂无匹配读数。')}</section>
 ${selected&&evid?`<aside class="paper evidence"><p class="kicker">原始记录 #${target.seq}</p><h2>${esc(target.characteristic)}</h2><p class="metric">${esc(measure(target))}</p><dl><dt>派工 / 批次</dt><dd>#${target.token} / ${esc(target.lot)}</dd><dt>发生时点</dt><dd>${ms(evid.time_ms)}</dd><dt>凭据</dt><dd>${esc(target.reference)}</dd><dt>替代关系</dt><dd>${target.supersedes==='-'?(superseded(target)?'原值，已被后续更正替代':'无更正前置'):`更正 ${esc(target.supersedes)}`}</dd></dl><p class="note">已确认：当时读数与标准。尚不能确认：偏差根因。</p>${btn('definition',target.seq,'核对当时工艺定义',{kind:'secondary'})}</aside>`:s.record!==null?empty('原证据不在当前范围，未替换成其他记录。'):''}</div>`
}
function render(focus){
 const c=context(), d=c.d
 $('nav').innerHTML=Object.entries(views).map(([k,n])=>btn('view',k,n,{selected:s.view===k})).join('')
 $('plant').value=s.id;$('time').innerHTML=d.times.map(t=>`<option value="${t}"${s.time===t?' selected':''}>${ms(t)}</option>`).join('')
 $('source').textContent=`${d.test} ｜ 模型 v${d.version} ｜ ${d.runtime}`
 $('main').innerHTML=({plan,work,analysis})[s.view](c)
 if(focus){const [a,v]=focus;const target=[...document.querySelectorAll('[data-act]')].find(b=>b.dataset.act===a&&b.dataset.val===String(v));(target??$('main')).focus({preventScroll:true})}
}
$('plant').onchange=e=>{const view=s.view;s=initial(e.target.value);s.view=view;render()}
$('time').onchange=e=>{s.time=Number(e.target.value);render()}
document.addEventListener('click',e=>{
 const b=e.target.closest('button[data-act]');if(!b)return
 const {act,val}=b.dataset;let focus=[act,val]
 switch(act){
  case 'view':s.view=val;break
  case 'doc':s.doc=val;break
  case 'route':s.route=val;s.step=0;break
  case 'step':s.step=Number(val);break
  case 'scope':s.scope=val;break
  case 'task':case 'visit':s.token=Number(val);break
  case 'trace':s.back={id:s.id,time:s.time,token:s.token,scope:s.scope,scroll:scrollY};s.view='analysis';s.problem='correction';s.record=Number(val);focus=['record',val];break
  case 'back':{const back=s.back;if(!back||back.id!==s.id)return;s.time=back.time;s.token=back.token;s.scope=back.scope;s.view='work';s.back=null;render([back.scope==='tasks'&&back.token===79?'task':'visit',back.token]);scrollTo(0,back.scroll);return}
  case 'problem':s.problem=val;break
  case 'record':s.record=Number(val);break
  case 'definition':{const r=context().readings.find(x=>x.seq===Number(val));if(!r)return;s.original={record:s.record,problem:s.problem,time:s.time};s.route=r.recipe;s.step=data[s.id].routes.find(x=>x.id===r.recipe).steps.indexOf(r.step);s.doc='route';s.view='plan';focus=['step',s.step];break}
  case 'original':s.record=s.original.record;s.problem=s.original.problem;s.time=s.original.time;s.original=null;s.view='analysis';focus=['record',s.record];break
 }
 render(focus)
})
render()
})()
