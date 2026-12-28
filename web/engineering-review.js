// The workbench key is a selector only. All edits use the server's scoped
// identity, expected generation and linked confirmation, never a text rewrite.
import {esc} from './ui.js'
import {api,request,workspace} from './projects.js'
import {sourceLocator} from './compile-diagnostic.js'
import {objectKey} from './workbench-model.js'

const tags={definition:'unit-definition',instance:'unit-instance',call:'invoke-unit'}
const kinds={typed:'对象引用',scoped:'限定引用',shared:'共享选择器'}
const changes={field:'字段',added:'新增',removed:'删除',position:'位置'}
const btn=(id,title,attrs='')=>`<button type="button" data-review="${id}" ${attrs}>${esc(title)}</button>`
const pathText=path=>path.map(([,key])=>typeof key==='number'?'第 '+key+' 项':key).join(' / ')

export function engineeringReview(run,key,modal,committed){
  const project=workspace(),{id:projectId,generation:expected,selected}=project
  const [type,id,route]=JSON.parse(key),tag=tags[type]||type
  const path=type==='factory'?[]:type==='op'?[['recipe',route],['op',id]]:[[tag,id]]
  const schema=run.schema.entities,entity=k=>schema.find(x=>x.id===k)
  const label=(k,name)=>entity(k)?.fields.find(f=>f.key===name)?.label||name
  const location=p=>p.map(([kind,k])=>typeof k==='number'?`${entity(kind)?.label||kind} ${k}`:k).join(' / ')||run.model.name
  const base={project:projectId,expected,selected},slot='mes-draft:'+projectId
  const form=modal(`工程核对　${pathText(path)||run.model.name}`,`<div class="eng-review">
    <div data-summary role="status">正在核对草稿第 ${expected} 代…</div>
    <div data-body></div><div data-result aria-live="polite"></div>
    <details data-code hidden><summary>工程源码</summary><textarea readonly rows="8" aria-label="工程源码"></textarea></details>
  </div>`,null,null,true)
  const dialog=form.closest('dialog'),el=q=>form.querySelector(q),body=el('[data-body]'),result=el('[data-result]')
  const error=el('[data-problem]')||el('#problem'),summary=el('[data-summary]')
  const current=()=>form.isConnected&&dialog.open&&workspace()===project&&project.generation===expected&&project.selected===selected&&run.source===project.source
  const call=(action,data={})=>api('/api/language',{project:projectId,expected,action,...data},projectId)
  let node,stamp=0,review=null,saving=false,steps=[],dirty=false
  const original=()=>node.fields.steps
  const clear=()=>{stamp++;review=null;result.replaceChildren();error.textContent=''}
  const message=text=>{error.textContent=text;error.scrollIntoView({block:'nearest'})}
  const show=html=>{result.innerHTML=html;result.scrollIntoView({block:'nearest'})}
  const edges=[]
  function links(list,side){
    return list.map(edge=>{
      const ref=edge[side],source=edge.source.path.at(-1)?.[0]||'factory'
      const title=`${kinds[edge.kind]} · ${label(source,edge.field)}　${location(ref.path)}`
      return btn('link',title,`data-edge="${edges.push(ref)-1}"`)
    }).join('')||'<p>没有已解析的直接关系</p>'
  }
  function sequence(){
    el('[data-sequence]').innerHTML=steps.map((item,i)=>`<li><span>${esc(typeof item==='string'?item:item.id+'（副本）')}</span>
      ${btn('up','上移',`data-i="${i}" ${i?'':'disabled'}`)}${btn('down','下移',`data-i="${i}" ${i+1<steps.length?'':'disabled'}`)}
      ${btn('drop','移除',`data-i="${i}" ${steps.length===1?'disabled':''}`)}</li>`).join('')
  }
  function draw(){
    const book=node.rulebook,ir=node.ir,r=node.renameReview
    summary.textContent=`${project.name}　/　草稿 ${expected}　/　模型 v${run.model.version}`+(book?`　/　${book.id} 第 ${book.revision} 版`:'')
    const line=ir?run.model.recipes.find(x=>x.id===route).steps.map(x=>x.id):[]
    const i=line.indexOf(id)
    const strip=ir?`<div class="er-chain">${line.slice(Math.max(i-1,0),i+2).map(x=>x===id?`<b>${esc(x)}</b>`:`<span>${esc(x)}</span>`).join('')}</div>`:''
    const inputs=node.editable.filter(k=>k!=='steps').map(k=>{
      const spec=entity(tag).fields.find(f=>f.key===k)
      return `<label>${esc(spec.label)}<input data-field="${k}" value="${esc(node.fields[k])}" ${spec.type==='integer'?`type="number" min="${spec.min}" max="${spec.max}"`:'maxlength="100"'} required></label>`
    }).join('')
    const structure=type==='recipe'?`<ol data-sequence></ol><div class="er-copy"><label>复制来源<select data-origin>${steps.map((x,i)=>`<option value="${i}">${esc(x)}</option>`).join('')}</select></label><label>新工序名<input data-copy maxlength="100"></label>${btn('copy','插入副本')}</div>`:''
    body.innerHTML=`${strip}<div class="er-columns"><section><h3>${esc(entity(tag).label)} · ${node.editable.length?'变更提案':'只读'}</h3>
      ${inputs}${structure}<div class="er-tools">${node.editable.length?btn('preview','预审变更'):''}${btn('check','检查规则')}${node.canUndo?btn('undo-preview','核对整组撤销'):''}</div></section>
      <section><h3>引用与依据</h3>${ir?`<p>编译周期 ${esc(ir.cycle)} ms　返工目标 ${esc(node.fields.rework==='-'?'未设置':node.fields.rework)}</p>`:''}
      ${btn('source','定位源码',node.range?'':'disabled')}
      <details open><summary>引用此处（${node.incoming.length}）</summary>${links(node.incoming,'source')}</details>
      <details><summary>引用目标（${node.outgoing.length}）</summary>${links(node.outgoing,'target')}</details>
      ${r?`<p>需人工判断 ${r.unresolved.length} 处，保护异路线同名工序 ${r.protected.length} 道。</p>`:''}
      ${ir?`<details><summary>按发布窗口查派工</summary><label>发布版本 R<input type="number" min="1" data-release></label>${btn('released','查原记录')}</details>`:''}
      </section></div>`
    if(type==='recipe')sequence()
  }
  function proposal(){
    if(!node)throw Error('请先读取工程对象。')
    const left=[]
    const add=(field,after)=>left.push({uid:node.uid,field,before:node.fields[field],after})
    if(type==='recipe'){
      if(el('[data-copy]').value)throw Error('请先插入副本或清空新工序名。')
      if(JSON.stringify(steps)!==JSON.stringify(original()))add('steps',structuredClone(steps))
    }
    for(const field of form.querySelectorAll('[data-field]')){
      if(!field.reportValidity())return null
      const k=field.dataset.field,x=field.type==='number'?field.valueAsNumber:field.value
      if(node.fields[k]!==x)add(k,x)
    }
    if(!left.length)throw Error('请先修改提案。')
    return {left}
  }
  function locate(record){
    const code=el('[data-code]'),text=code.querySelector('textarea');text.value=run.source
    const go=sourceLocator(text,run.source,record)
    if(!go)return message('找不到与原文一致的位置，未猜测跳转。')
    code.hidden=false;code.open=true;code.querySelector('summary').textContent='工程源码 / '+location(record.path)
    go();text.scrollIntoView({block:'nearest'})
  }
  function value(x,kind){
    if(!x?.fields)return x===false?'—':esc(x)
    return `<details><summary>第 ${esc(x.position)} 项</summary>${x.fields.map(([k,v])=>`<p>${esc(label(kind,k))}：${esc(v)}</p>`).join('')}</details>`
  }
  function report(r,undo){
    const rows=(r.diff||[]).map(d=>{
      const p=d.next||d.path,kind=p.at(-1)?.[0]||'factory'
      return `<tr><td>${esc(location(p))}<small>${esc(entity(kind)?.label||kind)} / ${esc(d.field?label(kind,d.field):changes[d.kind])}</small></td><td>${value(d.before,kind)}</td><td>${value(d.after,kind)}</td></tr>`
    }).join('')
    const issues=[...(r.diagnostics||[]),...(r.warnings||[])]
    const products=r.impact?.products||[]
    const routes=[...new Set([...(r.impact?.before||[]),...(r.impact?.after||[])])]
    show(`<h3>${undo?'撤销当前整组变更':rows?'核对变更':'规则检查'}</h3>
      ${rows?`<table><thead><tr><th>工程对象与字段</th><th>原值</th><th>提案</th></tr></thead><tbody>${rows}</tbody></table>
      <p>复核产品：${esc(products.join('、')||'未列出')}　关联工艺：${esc(routes.join('、')||'未列出')}。仅保存草稿，不启用生产。</p>`:''}
      ${issues.map(d=>`<p>${esc(d.severity==='error'?'阻止保存':'提示')}：${esc(d.message||d.code)}</p>`).join('')}
      ${!rows&&!issues.length?'<p>未发现问题；仅检查当前草稿和已绑定的规则。</p>':''}
      ${r.valid&&rows?btn('commit',undo?'确认撤销并保存':'确认保存草稿'):''}`)
  }
  function visit(v){
    const readings=v.measurements.map(m=>`<p>${esc(m.spec??m.characteristic)}：${esc(m.value)} ${esc(m.unit)}　${m.pass===true?'合格':m.pass===false?'不合格':'未提供判定'}</p>`)
    const decisions=v.decisions.map(d=>`<p>${esc(({accept:'接收',rework:'返工',scrap:'报废'})[d.action]||d.action)}：${esc(d.reason)}</p>`)
    return `<details><summary>${esc(v.job)} / ${esc(v.lot)}　派工 #${esc(v.token)}　${esc(v.machine)}　量测 ${readings.length} 条，处置 ${decisions.length} 条</summary>
      ${readings.join('')+decisions.join('')||'<p>本次派工没有关联量测或处置记录。</p>'}</details>`
  }
  async function commit(){
    if(!review||saving||!current())return
    if(sessionStorage.getItem(slot))return pending()
    saving=true;form.inert=true
    try{
      const {undo,data,preview}=review
      const r=await call(undo?'undo-prepare':'prepare',data)
      if(!current())return
      if(!r.ok)throw Error(r.error)
      if(!r.valid||!r.draft||r.source!==preview.source||r.draft.intent.source!==preview.source||
         r.draft.intent.scenario!==run.scenario||r.draft.intent.selected!==selected||r.manifest.digest!==preview.manifest.digest||
         JSON.stringify(r.diff)!==JSON.stringify(preview.diff))throw Error('复核结果变化，未提交。请重新预审。')
      const reply=await new Promise(done=>request('/api/draft',{base,intent:r.draft.intent,prepared:r.draft},done,current))
      if(!reply.ok){if(sessionStorage.getItem(slot))return pending();throw Error(reply.error)}
      if(!form.isConnected||!dialog.open)return
      const rename=preview.diff.find(d=>d.field==='id'&&JSON.stringify(d.path)===JSON.stringify(path))
      reply.engineeringFocus=rename?objectKey('op',rename.after,route):key
      reply.linkedPrior=run.source
      dirty=false;committed(reply)
    }finally{saving=false;form.inert=false}
  }
  function pending(){
    review=null;show(`<p>草稿保存结果未知。请先核对原请求，不要重复提交。</p>${btn('resolve','核对保存结果')}`)
  }
  form.oninput=e=>{if(!e.target.readOnly){clear();if(!e.target.hasAttribute('data-release'))dirty=true}}
  const warn=e=>{if(dirty||saving){e.preventDefault();e.returnValue=true}}
  window.addEventListener('beforeunload',warn)
  form.onsubmit=e=>{e.preventDefault();el('[data-review=preview]')?.click()}
  form.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('input')){e.preventDefault();el(e.target.hasAttribute('data-release')?'[data-review=released]':'[data-review=preview]')?.click()}}
  const canLeave=()=>!saving&&(!dirty||confirm('放弃本次未保存的提案？'))
  const cancel=e=>{if(!canLeave()){e.preventDefault();e.stopPropagation()}}
  dialog.addEventListener('cancel',cancel)
  dialog.addEventListener('close',()=>{stamp++;dialog.removeEventListener('cancel',cancel);window.removeEventListener('beforeunload',warn)},{once:true})
  el('[data-act=close]').addEventListener('click',cancel)
  form.onclick=async e=>{
    const b=e.target.closest('[data-review]');if(!b||saving||!node)return
    const action=b.dataset.review,i=+b.dataset.i
    if(!current())return message('工程依据已变化，请保留输入并刷新核对。')
    try{
      if(action==='commit')return await commit()
      if(action==='source')return locate(node)
      if(action==='undo-preview'&&dirty)return message('请先关闭未保存的提案，再核对上一次整组变更。')
      clear();const ticket=stamp
      if(action==='resolve'){
        const confirmation=sessionStorage.getItem(slot)
        if(!confirmation)return message('没有待核对的确认号，请刷新工程。')
        const ack=await api('/api/draft/status',{confirmation})
        if(ticket!==stamp||!current())return
        if(!ack.ok||ack.confirmation!==confirmation||ack.projectId!==projectId||!['stale','committed'].includes(ack.state))return pending()
        if(sessionStorage.getItem(slot)===confirmation)sessionStorage.removeItem(slot)
        if(ack.state==='committed')dirty=false
        show(`<p>${ack.state==='committed'?`已保存至草稿第 ${esc(ack.generation)} 代`:'原确认已过期'}，请刷新工程核对。本次没有提交。</p>`);return
      }
      if(['copy','up','down','drop'].includes(action)){
        if(action==='copy'){
          const source=original()[+el('[data-origin]').value],name=el('[data-copy]')
          if(!name.value.trim()||!steps.includes(source))throw Error('请填写新名称并保留复制来源。')
          steps.splice(steps.indexOf(source)+1,0,{copy:source,id:name.value});name.value=''
        }else if(action==='drop')steps.splice(i,1)
        else steps.splice(i+(action==='up'?-1:1),0,...steps.splice(i,1))
        dirty=true;sequence();el('[data-review=preview]').focus();return
      }
      const data=action==='preview'?proposal():action==='link'?{object:edges[+b.dataset.edge].path}:
        action==='released'?{revision:el('[data-release]').valueAsNumber,uid:node.uid}:{}
      if(!data)return
      show('<p>正在核对…</p>')
      const r=await call(action==='link'?'inspect':action,data)
      if(ticket!==stamp||!current())return
      result.replaceChildren()
      if(!r.ok)throw Error(r.error.replace(/^Exception in [^:]+: /,'').split(' with irritant')[0])
      if(action==='link')return locate(r)
      if(action==='released'){
        show(`<h3>R${esc(r.revision)} / 工程第 ${esc(r.generation)} 代 / 截至事件 #${esc(r.throughSeq)}</h3>
          <p>原发布工序：${esc(location(r.operation.path))}　模型 v${esc(r.manifest.model)}　工程确认号 ${esc(r.confirmation)}</p>`+
          (r.visits?r.visits.map(visit).join('')||'<p>该窗口无此工序的派工。</p>':'<p>该版本没有提供工单级运营记录。</p>'));return
      }
      const undo=action==='undo-preview'
      if(r.valid&&r.diff)review={data,preview:r,undo}
      report(r,undo)
    }catch(err){if(form.isConnected&&dialog.open)message(err.message)}
  }
  call('inspect',{object:path}).then(r=>{
    if(!current())return
    if(!r.ok){summary.textContent='无法读取对象';return message(r.error)}
    node=r;steps=[...(r.fields.steps||[])];draw()
    if(sessionStorage.getItem(slot))pending()
  }).catch(err=>{if(current())message(err.message)})
}
