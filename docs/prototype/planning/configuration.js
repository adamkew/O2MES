// A configuration is pinned to one project and one target. Supplementary
// definitions are staged on an isolated model, not written on each return.
import {apply,focus,selected,requireInput,select} from './model.js'
import {openEditor} from './editor.js'
import {esc} from '../c2-b/ui.js'

export function configure(s,kind,params,origin,finish,parent=null,fill=''){
  const base=parent?.work||s
  const work={...base,open:new Set(base.open),history:[],future:[],edit:null}
  const edit={work,kind,params,origin,parent,fill,finish,host:document.createElement('aside'),initial:focus(s),count:0}
  edit.host.className='inspector configuring'
  build(edit)
  s.edit=edit;s.right=true;s.mobile='details'
}
function build(edit){
  const {work,kind,params,host,parent,finish}=edit
  openEditor(work,kind,result=>{
    if(!parent)return finish({...result,summary:result.summary+(edit.count?`（含 ${edit.count} 项补建）`:'')})
    const next={...parent.work,open:new Set(parent.work.open),history:[],future:[]}
    apply(next,result)
    const added=selected(next).obj
    if(edit.fill==='material')requireInput(added.kind!=='finish','投入物料请选择自制件或外购物料。','kind')
    if(edit.fill==='product')requireInput(added.kind!=='buy','产品不能是外购物料。','kind')
    // Rebuild just the parent selector from the staged definitions, retaining
    // all entered fields (including disabled geometry and unchecked boxes).
    const values={}
    for(const el of parent.host.querySelectorAll('[name]'))values[el.name]=el.type==='checkbox'?el.checked:el.value
    values[edit.fill]=added.id
    parent.work={...parent.work,model:next.model,idx:next.idx}
    parent.params={...parent.params,values,focus:edit.fill}
    parent.count+=1+edit.count
    build(parent);finish(null,parent)
  },null,{...params,host,nested:!!parent})
  edit.title=host.querySelector('h2').dataset.title
  const message=parent?`补建后返回「${esc(parent.title)}」，随外层一起确认。`:edit.count?`含 ${edit.count} 项待确认的补建对象，取消将整组放弃。`:''
  if(message)host.querySelector('.fields').insertAdjacentHTML('afterbegin',`<small class="hint">${message}</small>`)
}
export function supplement(s,kind,fill){
  const parent=s.edit,params=fill==='material'?{values:{kind:'buy'}}:{}
  configure(s,kind,params,parent.origin,parent.finish,parent,fill)
}
export function resume(s){
  const {initial}=s.edit
  select(s,initial.key,initial.doc);Object.assign(s,initial)
  s.edit.paused=false;s.right=true;s.mobile='details';s.segment=s.edit.work.segment
}
export function mount(s,app,focus){
  const edit=s.edit
  if(!edit||edit.paused)return
  const {host,params}=edit
  app.querySelector('.configuring').replaceWith(host)
  host.querySelector('.inside').scrollTop=edit.scroll||0
  if(focus){
    const form=host.querySelector('form')
    ;(form.elements.namedItem(params.focus)||form.querySelector('input:not([type=hidden]),select,button'))?.focus()
  }
}
