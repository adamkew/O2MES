import {esc} from './ui.js'

export const btn=(id,title,attrs='')=>`<button type="button" data-review="${id}" ${attrs}>${esc(title)}</button>`
const option=(id,title)=>`<option value="${esc(id)}">${esc(title)}</option>`
export const toolPanel=`<div data-language-tools>
  <details data-group><summary>全部对象与变更组 <span data-size></span></summary>
    ${btn('catalog','读取对象目录')}<label>查找名称、路径或类型<input type="search" data-filter></label>
    <label>工程对象<select data-catalog></select></label>${btn('inspect','打开对象','disabled')}
    <ol data-staged></ol><p>先将修改加入变更组，再打开其他对象。预审包括组内变更与当前输入。</p>
  </details>
  <details><summary>源码、模块与规则</summary>
    <label>完整提案<select data-format>${option('source','Factory 源码')+option('model','模型 JSON')+option('bundle','模块包')}</select></label>
    <div class="er-tools">${btn('fill','载入当前定义')}${btn('compare','独立核对')}</div>
    <label>提案内容<textarea data-snapshot rows="6" spellcheck="false"></textarea></label>
    <p>独立核对不保存。要保留身份，请同时申报对象变更并核对一致性。模块须先独立链接。</p>
    ${btn('editor-preview','核对提案与变更组')}
    <label>附加规则（JSON 数组，可选）<textarea data-rules rows="2"></textarea></label>
    <label>企业规则集（JSON，可选）<textarea data-book rows="2"></textarea></label>
  </details>
  <details data-repository><summary>工程版本与合并</summary>
    <p>基线只保存当前草稿。分支每版提交相对基线的全部变更，不修改草稿。</p>
    ${btn('repository','读取版本')}${btn('confirm-version','核对保存票据','hidden')}
    <label>基线或分支名称<input maxlength="100" data-name></label>
    ${btn('baseline-save','保存当前基线')}
    <label>提案所用基线<select data-base></select></label>
    <label>续版依据<select data-parent></select></label>${btn('branch-save','保存整组到分支')}
    <label>查阅或合并版本<select data-first></select></label>${btn('revision','查阅版本')}
    <label>另一分支（可选）<select data-second></select></label>${btn('merge-preview','预审合并')}
  </details>
  <details><summary>对象变更历史</summary><label>已确认代次<input data-generation type="number" min="1"></label>${btn('trace','查原变更')}</details>
</div>`

// Repository writes have their own receipts; they cannot be submitted as a
// draft or retried by the draft resolver. Never infer a head from list order.
export function versions(el,client,projectId){
  const pending='mes-engineering:'+projectId
  const resolve=el('[data-review=confirm-version]')
  const choose=k=>el(`[data-${k}]`)
  const refresh=()=>{resolve.hidden=!sessionStorage.getItem(pending)}
  const name=r=>`${r.name} / ${r.version?'分支 v'+r.version:'基线'} / 草稿 ${r.generation} / ${r.revision}`
  function populate(rows){
    for(const k of ['base','parent','first','second']){
      const select=choose(k),old=select.value
      const list=rows.filter(r=>k==='first'||(k==='base'?r.version===0:r.version>0))
      select.innerHTML=option('',({parent:'新分支',second:'不合并第二版'})[k]||'请选择版本')+list.map(r=>option(r.revision,name(r))).join('')
      if(list.some(r=>r.revision===old))select.value=old
    }
  }
  populate([]);refresh()
  async function save(action,left,linked){
    const ticket=sessionStorage.getItem(pending)
    let r,record
    if(action==='confirm-version'){
      if(!ticket)throw Error('没有待核对的工程票据。')
      r=await client.call('revision',{ticket});record=r.snapshot?.record
    }else{
      if(ticket)throw Error('请先核对上一次保存票据。')
      const data={ticket:crypto.randomUUID(),name:choose('name').value.trim()}
      if(!data.name)throw Error('请输入名称。')
      if(left)Object.assign(data,{left,base:choose('base').value,previous:choose('parent').value||false})
      if(linked)Object.assign(data,linked)
      sessionStorage.setItem(pending,data.ticket);refresh()
      r=await client.call(action,data);record=r.record
      if(r.ok===false&&!r.offline)sessionStorage.removeItem(pending)
    }
    if(record?.ticket&&record.ticket===sessionStorage.getItem(pending)&&r.ok&&r.project===projectId){
      sessionStorage.removeItem(pending);refresh()
      return name(record)
    }
    refresh();throw Error(resolve.hidden?r.error:'保存结果待核对，请使用原票据查询，不要重复保存。')
  }
  return {save,populate,name}
}
