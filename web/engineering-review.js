// The workbench key is a selector only. All edits use the server's scoped
// identity, expected generation and linked confirmation, never a text rewrite.
import {esc} from './ui.js'
import {workspace} from './projects.js'
import {languageClient} from './language-client.js'
import {btn,toolPanel,versions} from './engineering-tools.js'
import {sourceLocator} from './compile-diagnostic.js'
import {objectKey} from './workbench-model.js'

const tags={definition:'unit-definition',instance:'unit-instance',call:'invoke-unit'}
const kinds={typed:'对象引用',scoped:'限定引用',shared:'共享选择器'}
const changes={field:'字段',added:'新增',removed:'删除',position:'位置'}
const pathText=path=>path.map(([,key])=>typeof key==='number'?'第 '+key+' 项':key).join(' / ')

export function engineeringReview(run,key,modal,committed){
  const project=workspace(),{id:projectId,generation:expected}=project
  let [type,id,route]=JSON.parse(key),tag=tags[type]||type
  let path=type==='factory'?[]:type==='op'?[['recipe',route],['op',id]]:[[tag,id]]
  const schema=run.schema.entities,entity=k=>schema.find(x=>x.id===k)
  const label=(k,name)=>entity(k)?.fields.find(f=>f.key===name)?.label||name
  const location=p=>p.map(([kind,k])=>typeof k==='number'?`${entity(kind)?.label||kind} ${k}`:k).join(' / ')||run.model.name
  const form=modal(`工程核对　${pathText(path)||run.model.name}`,`<div class="eng-review">
    <div data-summary role="status">正在核对草稿第 ${expected} 代…</div>
    <div data-body></div>${toolPanel}<div data-result aria-live="polite"></div>
    <details data-code hidden><summary>工程源码</summary><textarea readonly rows="8" aria-label="工程源码"></textarea></details>
  </div>`,null,null,true)
  const dialog=form.closest('dialog'),el=q=>form.querySelector(q),body=el('[data-body]'),result=el('[data-result]')
  const error=el('[data-problem]')||el('#problem'),summary=el('[data-summary]')
  const client=languageClient(run,form),{call,current,slot}=client,repo=versions(el,client,projectId)
  const tools=el('[data-language-tools]'),group=new Map()
  let node,stamp=0,review=null,saving=false,steps=[],dirty=false,editing=false,catalog=[],lock=null,unconfirmed=null
  el('[data-generation]').value=expected||''
  function directory(){
    const q=el('[data-filter]').value.trim().toLowerCase(),list=el('[data-catalog]')
    list.replaceChildren(new Option('请选择工程对象',''))
    for(const item of catalog){
      const k=item.path.at(-1)?.[0]||'factory',text=`${entity(k).label} / ${location(item.path)}`
      if((text+' '+k).toLowerCase().includes(q))list.add(new Option(text,item.objectId))
    }
    if(list.options.length===1)list.options[0].textContent='没有匹配对象'
    el('[data-review=inspect]').disabled=true
  }
  function staged(){
    const entries=[...group.values()]
    el('[data-size]').textContent=entries.length?`（${entries.length}）`:''
    el('[data-staged]').innerHTML=entries.map(({name,left},i)=>`<li><span>${esc(name)} / ${left.length} 项</span>${btn('unstage','移出',`data-i="${i}"`)}</li>`).join('')
  }
  function inspect(record){
    node=record;path=node.path;tag=path.at(-1)?.[0]||'factory';id=path.at(-1)?.[1]
    type=Object.keys(tags).find(t=>tags[t]===tag)||tag;route=type==='op'?path[0][1]:''
    steps=[...(node.fields.steps||[])];editing=false;edges.length=0
    el('.panel-title b').textContent='工程核对　'+location(path)
    el('[data-code]').hidden=true
    draw();summary.scrollIntoView({block:'nearest'})
  }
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
    tools.remove()
    body.innerHTML=`${strip}<div class="er-columns"><section><h3>${esc(entity(tag).label)} · ${node.editable.length?'变更提案':'只读'}</h3>
      ${inputs}${structure}<div class="er-tools">${btn('preview','预审变更')}${node.editable.length?btn('stage','加入变更组'):''}${btn('check','检查规则')}${node.canUndo?btn('undo-preview','核对整组撤销'):''}${node.canRedo?btn('redo-preview','核对重做'):''}</div></section>
      <section><h3>引用与依据</h3>${ir?`<p>编译周期 ${esc(ir.cycle)} ms　返工目标 ${esc(node.fields.rework==='-'?'未设置':node.fields.rework)}</p>`:''}
      ${btn('source','定位源码',node.range?'':'disabled')}
      <details open><summary>引用此处（${node.incoming.length}）</summary>${links(node.incoming,'source')}</details>
      <details><summary>引用目标（${node.outgoing.length}）</summary>${links(node.outgoing,'target')}</details>
      ${r?`<p>需人工判断 ${r.unresolved.length} 处，保护异路线同名工序 ${r.protected.length} 道。</p>`:''}
      ${ir?`<details><summary>按发布窗口查派工</summary><label>发布版本 R<input type="number" min="1" data-release></label>${btn('released','查原记录')}</details>`:''}
      </section></div>`
    body.querySelector('section:last-child').append(tools)
    if(type==='recipe')sequence()
  }
  function proposal(onlyCurrent=false){
    if(!node)throw Error('请先读取工程对象。')
    const left=[]
    const add=(field,after)=>left.push({uid:node.objectId,field,before:node.fields[field],after})
    if(type==='recipe'){
      if(el('[data-copy]').value)throw Error('请先插入副本或清空新工序名。')
      if(JSON.stringify(steps)!==JSON.stringify(original()))add('steps',structuredClone(steps))
    }
    for(const field of form.querySelectorAll('[data-field]')){
      if(!field.reportValidity())throw Error('请核对字段类型和范围。')
      const k=field.dataset.field,x=field.type==='number'?field.valueAsNumber:field.value
      if(node.fields[k]!==x)add(k,x)
    }
    if(!onlyCurrent){
      if(left.length&&group.has(node.objectId))throw Error('本对象已有一组变更。请先移出，再核对替换内容。')
      for(const entry of group.values())left.push(...entry.left)
    }
    if(!left.length)throw Error('请先修改提案。')
    return {left}
  }
  function rules(){
    const data={}
    for(const [k,selector] of [['policies','[data-rules]'],['rulebook','[data-book]']]){
      const raw=el(selector).value.trim()
      if(raw)data[k]=JSON.parse(raw)
    }
    return data
  }
  function snapshot(requireLock){
    const mode=el('[data-format]').value,text=el('[data-snapshot]').value
    if(!text.trim())throw Error('请先提供完整提案。')
    if(mode==='bundle'&&requireLock&&!lock)throw Error('模块内容未锁定，请先独立核对。')
    return {[mode]:mode==='model'?JSON.parse(text):text,...(mode==='bundle'&&lock?{lock}:{})}
  }
  function readRequest(action,b){
    const first=el('[data-first]').value
    switch(action){
      case 'preview':return {...proposal(),...rules()}
      case 'check':return rules()
      case 'editor-preview':return {...proposal(),...snapshot(true),...rules()}
      case 'compare':return {...snapshot(false),...rules()}
      case 'inspect':return {object:el('[data-catalog]').value}
      case 'link':return {object:edges[+b.dataset.edge].objectId}
      case 'trace':return {generation:el('[data-generation]').valueAsNumber,uid:node.objectId}
      case 'released':return {revision:el('[data-release]').valueAsNumber,uid:node.objectId}
      case 'revision':return {revision:first}
      case 'merge-preview':{
        if(!first)throw Error('请先选择明确的分支版本。')
        if(editing||group.size||el('[data-snapshot]').value||el('[data-book]').value)throw Error('请先处理未保存的提案，再合并仓库版本。')
        return {versions:[first,el('[data-second]').value].filter(Boolean),...rules()}
      }
      default:return {}
    }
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
  function report(r,action){
    const undo=action==='undo-preview',redo=action==='redo-preview',c=r.compilation,a=r.analysis
    const rows=(r.diff||[]).map(d=>{
      const p=d.next||d.path,kind=p.at(-1)?.[0]||'factory'
      return `<tr><td>${esc(location(p))}<small>${esc(entity(kind)?.label||kind)} / ${esc(d.field?label(kind,d.field):changes[d.kind])}</small></td><td>${value(d.before,kind)}</td><td>${value(d.after,kind)}</td></tr>`
    }).join('')
    const issues=[...(r.diagnostics||[]),...(r.warnings||[]),...(a?.findings||[])]
    const products=r.impact?.products||[]
    const routes=[...new Set([...(r.impact?.before||[]),...(r.impact?.after||[])])]
    const title=({'undo-preview':'撤销当前整组变更','redo-preview':'重做上次撤销的变更','merge-preview':'合并核对',compare:'独立提案 · 不保存',trace:`草稿 ${r.generation} / 原变更 ${r.confirmation}`,revision:'原版本 / '+(r.record?repo.name(r.record):''),check:'当前草稿检查'})[action]||'核对变更'
    if(review)for(const d of tools.querySelectorAll('details[open]'))d.open=false
    show(`<h3>${esc(title)}</h3>
      ${c?`<details><summary>工艺重编 ${c.rebuilt.length} 条，复用 ${c.reused.length} 条，移除 ${c.removed.length} 条</summary><p>重编：${esc(c.rebuilt.join('、')||'无')}</p><p>变更前关联：${esc(c.before.map(location).join('、')||'无')}</p><p>变更后关联：${esc(c.after.map(location).join('、')||'无')}</p></details>`:''}
      ${a?`<p>静态核对 ${a.operations} 道工序、${a.forks} 处分流；不代表现场可用或已排程。</p>`:''}
      ${(r.conflicts||[]).map(({left,right})=>`<p>冲突：${esc(location(left.path))} / ${esc(left.field)}　${esc(JSON.stringify(left.after))} 与 ${esc(JSON.stringify(right.after))}。未合并。</p>`).join('')}
      ${r.origin?.modules?`<p>已锁定：${esc(r.origin.modules.map(m=>m.namespace+'@'+m.version).join('、'))}</p>`:''}
      ${r.parents?.length?`<p>原分支：${esc(r.parents.join('、'))}</p>`:''}
      ${r.scenario!==undefined&&r.scenario!==run.scenario?`<details><summary>同时更新当前试制场景</summary><textarea readonly rows="5">${esc(r.scenario)}</textarea></details>`:''}
      ${rows?`<table><thead><tr><th>工程对象与字段</th><th>原值</th><th>提案</th></tr></thead><tbody>${rows}</tbody></table>
      <p>复核产品：${esc(products.join('、')||'未列出')}　关联工艺：${esc(routes.join('、')||'未列出')}。仅保存草稿，不启用生产。</p>`:''}
      ${issues.map(d=>`<p>${esc(d.severity==='error'?'阻止保存':'提示')}：${d.path?.every(Array.isArray)?esc(location(d.path))+' / ':''}${esc(d.message||d.code)}</p>`).join('')}
      ${!rows&&!issues.length&&r.valid?'<p>本次检查未发现问题。</p>':''}
      ${review&&rows?btn('commit',undo?'确认撤销并保存':redo?'确认重做并保存':'确认保存草稿'):''}`)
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
      const proposal=review,reply=await client.save(proposal,()=>review===proposal)
      if(!form.isConnected||!dialog.open)return
      const rename=proposal.preview.diff.find(d=>d.field==='id'&&JSON.stringify(d.path)===JSON.stringify(path))
      const parent=proposal.preview.diff.find(d=>d.field==='id'&&JSON.stringify(d.path)===JSON.stringify(path.slice(0,-1)))
      reply.engineeringFocus=type==='factory'?key:objectKey(type,rename?.after??id,parent?.after??route)
      dirty=false;committed(reply)
    }catch(e){
      const confirmation=sessionStorage.getItem(slot)
      if(!confirmation)throw e
      unconfirmed={confirmation,stamp};return pending()
    }
    finally{saving=false;form.inert=false}
  }
  function pending(){
    review=null;show(`<p>草稿保存结果未知。请先核对原请求，不要重复提交。</p>${btn('resolve','核对保存结果')}`)
  }
  form.oninput=({target:t})=>{
    if(t.readOnly)return
    clear()
    if(t.matches('[data-filter]'))return directory()
    if(t.matches('[data-catalog]')){el('[data-review=inspect]').disabled=!t.value;return}
    if(t.matches('[data-format],[data-snapshot]'))lock=null
    if(t.matches('[data-field],[data-copy]'))editing=true
    if(editing||t.matches('[data-snapshot],[data-rules],[data-book]'))dirty=true
  }
  const warn=e=>{if(dirty||saving){e.preventDefault();e.returnValue=true}}
  window.addEventListener('beforeunload',warn)
  form.onsubmit=e=>{e.preventDefault();el('[data-review=preview]')?.click()}
  form.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('input')){e.preventDefault();if(!tools.contains(e.target))el(e.target.hasAttribute('data-release')?'[data-review=released]':'[data-review=preview]')?.click()}}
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
      if(['undo-preview','redo-preview'].includes(action)&&dirty)return message('请先关闭未保存的提案，再核对上一次整组变更。')
      if(action==='inspect'&&editing)return message('请先将当前输入加入变更组。')
      clear();const ticket=stamp
      if(action==='resolve'){
        const confirmation=sessionStorage.getItem(slot)
        if(!confirmation)return message('没有待核对的确认号，请刷新工程。')
        const ack=await client.resolve()
        if(ticket!==stamp||!current())return
        if(!ack)return pending()
        if(ack.state==='committed'&&unconfirmed?.confirmation===confirmation&&unconfirmed.stamp===ticket-1)dirty=false
        show(`<p>${ack.state==='committed'?`已保存至草稿第 ${esc(ack.generation)} 代`:'原确认已过期'}，请刷新工程核对。本次没有提交。</p>`);return
      }
      if(action==='fill'){
        const mode=el('[data-format]').value,text=el('[data-snapshot]')
        if(mode==='bundle')throw Error('请提供模块原文，无法从展开结果反推。')
        if(text.value&&!confirm('覆盖已输入的完整提案？'))return
        text.value=mode==='source'?run.source:JSON.stringify(run.model,null,2);lock=null;return
      }
      if(action==='stage'){
        if(group.has(node.objectId))throw Error('本对象已加入，请先移出旧提案。')
        group.set(node.objectId,{name:location(path),...proposal(true)})
        dirty=true;inspect(node);staged();el('[data-group]').open=true;return
      }
      if(action==='unstage'){
        group.delete([...group.keys()][i]);staged();return
      }
      if(['branch-save','baseline-save','confirm-version'].includes(action)){
        const branch=action==='branch-save'
        if(branch&&(el('[data-snapshot]').value||Object.keys(rules()).length))throw Error('分支只保存对象命令。请先处理独立提案或额外规则。')
        const linked=action==='baseline-save'&&el('[data-format]').value==='bundle'?snapshot(true):null
        saving=true;form.inert=true
        try{
          const name=await repo.save(action,branch?proposal().left:null,linked)
          if(current())show(`<p>工程版本已记录：${esc(name)}。草稿未改变。请读取版本后选择。</p>`)
        }finally{saving=false;form.inert=false}
        return
      }
      if(['copy','up','down','drop'].includes(action)){
        if(action==='copy'){
          const source=original()[+el('[data-origin]').value],name=el('[data-copy]')
          if(!name.value.trim()||!steps.includes(source))throw Error('请填写新名称并保留复制来源。')
          steps.splice(steps.indexOf(source)+1,0,{copy:source,id:name.value});name.value=''
        }else if(action==='drop')steps.splice(i,1)
        else steps.splice(i+(action==='up'?-1:1),0,...steps.splice(i,1))
        dirty=editing=true;sequence();el('[data-review=preview]').focus();return
      }
      if(action==='preview'&&el('[data-snapshot]').value)throw Error('请使用“核对提案与变更组”，或清空完整提案。')
      const data=readRequest(action,b)
      show('<p>正在核对…</p>')
      const r=await call(action==='link'?'inspect':action==='compare'&&data.bundle?'link':action,data)
      if(ticket!==stamp||!current())return
      result.replaceChildren()
      if(!r.ok){
        if(data.source)sourceLocator(el('[data-snapshot]'),data.source,r.diagnostic)?.()
        throw Error(r.error.replace(/^Exception in [^:]+: /,'').split(' with irritant')[0])
      }
      if(action==='catalog'){catalog=r.objects;directory();el('[data-filter]').focus();return}
      if(action==='inspect')return inspect(r)
      if(action==='repository'){repo.populate(r.versions);return show(`<p>已读取 ${r.versions.length} 个工程版本。</p>`)}
      if(action==='revision')return report(r.snapshot,action)
      if(action==='compare'&&data.bundle)lock=r.origin.lock
      if(action==='link')return locate(r)
      if(action==='released'){
        show(`<h3>R${esc(r.revision)} / 工程第 ${esc(r.generation)} 代 / 截至事件 #${esc(r.throughSeq)}</h3>
          <p>原发布工序：${esc(location(r.operation.path))}　模型 v${esc(r.manifest.model)}　工程确认号 ${esc(r.confirmation)}</p>`+
          (r.visits?r.visits.map(visit).join('')||'<p>该窗口无此工序的派工。</p>':'<p>该版本没有提供工单级运营记录。</p>'));return
      }
      if(r.valid&&r.diff?.length&&r.source&&(action==='preview'||action.endsWith('-preview')))review={action,data,preview:r}
      report(r,action)
    }catch(err){if(form.isConnected&&dialog.open)message(err.message)}
  }
  call('inspect',{object:path}).then(r=>{
    if(!current())return
    if(!r.ok){summary.textContent='无法读取对象';return message(r.error)}
    inspect(r)
    if(sessionStorage.getItem(slot))pending()
  }).catch(err=>{if(current())message(err.message)})
}
