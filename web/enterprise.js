import {esc,$} from './ui.js'
import {api,workspace} from './projects.js'

const collection={asset:'assets',pool:'pools',place:'places'}
const option=(v,label)=>`<option value="${esc(v)}">${esc(label)}</option>`
const text=(name,label,value='')=>`<label>${esc(label)}<input name="${name}" value="${esc(value)}" required maxlength="100"></label>`
const phase={draft:'待审批',approved:'已批准',rejected:'已拒绝',withdrawn:'已撤回',qualified:'已验证待复核',
  failed:'验证未通过',superseded:'草稿已变更',applied:'已生效'}

export function adoptionModel(model,standard,locals){
  const next=structuredClone(model)
  next.operations[0].standardAdoptions=[{id:standard.id,revision:standard.revision,
    bindings:standard.bindings.map((b,i)=>({kind:b.kind,logical:b.logical,local:locals[i]}))}]
  return next
}

export async function enterpriseGovernance(run,modal,fail,apply){
  const [catalog,engineering]=await Promise.all([api('/api/enterprise-standards'),api('/api/engineering-changes')])
  if(!catalog.ok||!engineering.ok)return fail(catalog.error||engineering.error)
  const model=run.model,org=model.operations?.[0]
  if(!org?.assuranceStandards?.length)return modal('企业标准与工程变更','请先在运营保障主数据中绑定制造运营保障标准。')
  const bindings=Object.entries(collection).flatMap(([kind,key])=>model[key].map(x=>({kind,logical:x.id,local:x.id})))
  const refresh=()=>enterpriseGovernance(run,modal,fail,apply)
  const post=async body=>{const result=await api('/api/enterprise-standards',body);if(!result.ok)return fail(result.error);refresh()}
  const changes=engineering.changes.filter(c=>c.pass&&c.generation===workspace().generation)
  const form=modal('企业标准与工程变更',`
    <p>${esc(catalog.enterprise)} · ${esc(org.id)}。企业定义受控；本站只映射设备、技能与位置。采用后仍须经过本站完整流程验证和独立发布复核。</p>
    <button type="button" class="btn" data-enterprise="propose" ${changes.length?'':'disabled'}>从当前已验证模型提议企业标准</button>
    ${changes.length?'':'<p>先在发布入口运行当前草稿的工程变更验证。</p>'}
    <h3>企业标准版本</h3>${catalog.standards.map((s,i)=>`<article class="release-row"><div><b>${esc(s.id)} · R${s.revision}</b>
      <small>${phase[s.phase]} · ${esc(s.sites.join('、'))} · 最新凭据 ${esc(s.prior)}</small></div>
      ${s.phase==='approved'?`<button type="button" class="btn" data-enterprise="adopt" data-index="${i}">映射并采用</button>
        <button type="button" class="btn" data-enterprise="withdraw" data-index="${i}">撤回后续采用</button>`:''}
      ${s.phase==='draft'?`<button type="button" class="btn" data-enterprise="revise" data-index="${i}" ${changes.length?'':'disabled'}>修改草案</button>
        <button type="button" class="btn" data-enterprise="approve" data-index="${i}">独立批准</button>
        <button type="button" class="btn" data-enterprise="reject" data-index="${i}">拒绝草案</button>`:''}</article>`).join('')||'<p>尚无企业标准。</p>'}
    <h3>各厂实际采用回执</h3>${catalog.adoptions.map(a=>`<p>${esc(a.site)} · ${esc(a.id)} R${a.revision} → 生产 R${a.applied_revision} · ${esc(a.gate)}</p>`).join('')||'<p>尚无已生效回执。</p>'}
    <h3>本站工程变更</h3>${engineering.changes.map(c=>`<details><summary>${phase[c.phase]} · ${esc(c.note)} · ${esc(c.id)}</summary>
      <p>申请 ${esc(c.author)} · 影响产品 ${esc(c.reviewScope?.products?.join('、')||'首次投产')} · 生效版本 ${c.applied_revision||'待复核'}</p>
      <p>验证 ${c.results.filter(x=>x.pass).length} / ${c.results.length} · 在制策略 ${esc(c.wip)}</p>
      <p>独立复核 ${esc(c.release_evidence?.qualification?.reviewer||'尚未复核')}</p></details>`).join('')||'<p>尚未申请工程变更验证。</p>'}`,null,null,true)
  form.addEventListener('click',e=>{
    const b=e.target.closest('[data-enterprise]');if(!b)return
    const action=b.dataset.enterprise,s=catalog.standards[+b.dataset.index]
    if(['propose','revise'].includes(action))return modal(action==='revise'?'修改企业标准草案':'提议企业制造标准',text('id','标准编号',s?.id||'')+
      `<label>版次<input name="revision" type="number" min="1" max="2147483647" value="${s?.revision||1}" required></label>`+
      `<label>当前模型资格验证<select name="gate">${changes.map(c=>option(c.id,c.note+' / '+c.id)).join('')}</select></label>`+
      text('employee','工程申请人工号')+text('sites','适用站点，使用逗号分隔',s?.sites.join('、').replaceAll('、',',')||'')+text('reference','提议凭据')+text('reason','标准化依据')+
      `<details><summary>企业逻辑角色（本站对象作为初始名称）</summary>${bindings.map((x,i)=>
        `<label>${esc(x.kind+' / '+x.local)}<input name="role${i}" value="${esc(s?.bindings.find(b=>b.kind===x.kind&&b.local===x.local)?.logical||x.logical)}" required maxlength="100"></label>`).join('')}</details>`,
      '记录标准草案',d=>post({...d,action,revision:+d.revision,sites:d.sites.split(/[,，]/).map(x=>x.trim()).filter(Boolean),
        ...(action==='revise'?{id:s.id,revision:s.revision,prior:s.prior}:{}),
        bindings:bindings.map((x,i)=>({...x,logical:d['role'+i].trim()}))}))
    if(action==='adopt')return modal('本站角色映射 · '+s.id,`<p>企业版次 R${s.revision}。本站必须在适用范围内；字段表单不会修改企业受控定义。</p>`+
      s.bindings.map((x,i)=>`<label>${esc(x.kind+' / '+x.logical)}<select name="local${i}" required>${model[collection[x.kind]].map(v=>option(v.id,v.id)).join('')}</select></label>`).join(''),
      '写入待验证草稿',d=>apply(adoptionModel(model,s,s.bindings.map((x,i)=>d['local'+i]))))
    if(['approve','reject','withdraw'].includes(action))return modal((action==='withdraw'?'撤回后续采用 · ':'独立复核 · ')+s.id,
      `<p>R${s.revision} · 最新凭据 ${esc(s.prior)}。申请人 ${esc(s.author)}。${action==='withdraw'?'已经生效的工厂回执保留；禁止继续采用和发布。':''}</p>`+
      text('employee','独立复核人工号')+text('reference','本次凭据')+text('reason','复核依据'),
      '提交复核',d=>post({...d,action,id:s.id,revision:s.revision,prior:s.prior}))
  })
}
