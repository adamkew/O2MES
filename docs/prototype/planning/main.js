import {view} from './views.js'
import {openEditor,move} from './editor.js'
import {gestures,pointAt,showPlacement} from './gestures.js'
import {configure,mount,resume,supplement} from './configuration.js'
import {examples,project,selected,key,select,apply,undo,locationKey,geo,issues,unplaced,selectedSpan,cameraOf,focus} from './model.js'
const app=document.querySelector('#app'),dialog=document.querySelector('dialog'),live=document.querySelector('#status')
const all=examples.map(project)
let s=all[0],returnFocus,lastClick
const narrow=()=>matchMedia('(max-width:980px)').matches
const region=el=>el.closest('.tree,.catalog,.docs,.sheet,.inspector,.dock,.drafting,.sub')?.classList[0]
const focusOf=el=>el?.dataset.go?[el.dataset.go,el.dataset.id,region(el)]:null
function restoreFocus(pair){
  if(!pair)return
  const matches=[...app.querySelectorAll('button:enabled,[role=button]')].filter(b=>b.dataset.go===pair[0]&&b.dataset.id===pair[1]&&b.getClientRects().length)
  const target=matches.find(b=>region(b)===pair[2])||matches[0]||app.querySelector('.docs [aria-pressed=true]')
  target?.focus({preventScroll:true})
}
function areas(fn){
  for(const el of app.querySelectorAll('[data-scroll],.drafting,.routegraph,.assembly,.sheet .table')){
    const id=el.dataset.scroll||s.doc+'-'+el.className+'-'+[...app.querySelectorAll('.'+el.classList[0])].indexOf(el)
    fn(el,id==='details'?id+s.key:el.closest('.sheet,.drafting')?s.tab+id:id)
  }
}
function remember(){
  areas((el,id)=>s.scroll.set(id,[el.scrollLeft,el.scrollTop]))
  if(s.edit&&!s.edit.paused)s.edit.scroll=s.edit.host.querySelector('.inside').scrollTop
  const t=s.tabs.find(t=>t.key===s.tab)
  if(t){t.selection=focus(s);t.segment=s.segment}
}
function render({reveal=false,focus,search,form=false}={}){
  app.innerHTML=view(s,all);mount(s,app,form);showPlacement(app,s)
  areas((el,id)=>{const pos=s.scroll.get(id);if(pos)el.scrollTo(...pos)})
  if(reveal){
    for(const name of ['.node.current','.step[aria-pressed=true]','.block[aria-pressed=true]','.slot[aria-pressed=true]','.docs [aria-pressed=true]']){
      const el=app.querySelector(name)
      if(!el)continue
      if(!narrow())el.scrollIntoView({block:'nearest',inline:'nearest'})
      else if(el.matches('.step,.slot,.block')){
        const strip=el.parentElement
        strip.scrollLeft+=el.getBoundingClientRect().left-strip.getBoundingClientRect().left-(strip.clientWidth-el.offsetWidth)/2
      }
    }
    if(narrow())window.scrollTo(0,0)
  }
  if(search){const field=app.querySelector(`[data-field=${search}]`);field.focus();field.setSelectionRange(field.value.length,field.value.length)}
  else if(focus)restoreFocus(focus)
}
function report(message){
  const area=app.querySelector('.feedback');area.hidden=false;area.textContent=message;live.textContent=message
  if(narrow()){s.mobile='document';app.querySelector('.workspace').dataset.mobile='document';area.scrollIntoView({block:'nearest'})}
}
function close(){dialog.close();restoreFocus(returnFocus)}
function finish(result,parent){
  if(parent){s.edit=parent;render({form:true});return}
  apply(s,result);s.edit=null
  if(result.doc==='space'&&s.coords.has(result.k)){
    const id=selected(s).obj.id
    if(JSON.stringify(geo(s.history.at(-1).prior,id))!==JSON.stringify(geo(s.model,id)))s.coords.delete(result.k)
  }
  s.right=true
  if(dialog.open)dialog.close()
  live.textContent=result.summary+'，已加入本地提案。';render({reveal:true,focus:['dock','changes']})
}
function add(source){
  if(all.some(x=>x.source.name===source.name))throw Error('工程名称已存在，请换一个名称。')
  s=project(source);all.push(s);dialog.close();render({reveal:true});live.textContent='已新建空白工程。'
}
function open(kind,params={}){
  const origin=focusOf(document.activeElement)
  if(!dialog.open)returnFocus=origin
  try{
    if(['new','model','schema','help'].includes(kind))return openEditor(s,kind,finish,add,params)
    if(s.edit)return report('请先返回当前配置，确认或取消后再开始其他变更。')
    if(s.original)return report('基线仅供对照，请先返回提案。')
    if(['unit','deploy','rebind'].includes(kind))return openEditor(s,kind,finish,add,params)
    configure(s,kind,params,origin,finish);render({form:true})
  }catch(err){report(err.message)}
}
function cancel(){
  const {origin,parent}=s.edit
  s.edit=parent
  if(parent){s.mobile='details';s.right=true;render({form:true});return}
  s.mobile=['catalog','tree'].includes(origin?.[2])?'tree':'document'
  render({focus:origin||['doc',s.doc]});live.textContent='已取消，提案未改变。'
}
function pause(){if(s.edit)s.edit.paused=true}
function choose(k,doc){
  const before=s.key
  pause();select(s,k,doc);s.dock='route';s.right=true
  if(before!==s.key)s.scroll.delete('details'+s.key)
  if(narrow()&&s.doc==='space'&&(geo(s.model,selected(s).obj.id)||unplaced(s)))s.mobile='details'
}
function pin(k){
  let t=s.tabs.find(t=>t.key===k)
  if(!t){
    const n=s.idx.nodes.get(k),doc=({op:'ppr',recipe:'ppr',part:'ppr',definition:'unit',instance:'unit',call:'unit',asset:'space',place:'space'})[n.type]||'overview'
    choose(k,doc);t={key:k,camera:{...s.cameras[doc]},title:n.type==='op'?n.parent.label+' / '+n.label:n.label,selection:focus(s)};s.tabs.push(t)
  }else{
    const f=t.selection
    if(s.idx.nodes.has(f.key)){choose(f.key,f.doc);Object.assign(s,f);s.segment=t.segment}
    else choose(k)
  }
  s.mobile='document';s.tab=k
}
function range(k,extend=false,restart=false){
  const n=s.idx.nodes.get(k),before=selected(s),prior=restart?null:s.segment,tab=s.tab
  const anchor=prior?.recipe===n.parent.obj.id?prior.anchor:extend&&before.parent===n.parent?before.obj.id:n.obj.id
  choose(k,'ppr');if(!restart)s.tab=tab;s.segment={recipe:s.route,anchor,end:n.obj.id};s.picking=false
}
function editAt({kind,k,point,...params}){
  if(s.edit||s.original)return report('请先结束当前配置或返回提案。')
  if(k){choose(k,['move','placeObject'].includes(kind)?'space':undefined);render({reveal:true})}
  if(kind==='move'){
    if(point)s.coords.set(s.key,point)
    s.mobile='details';s.right=true;render();app.querySelector('#move input')?.focus();return
  }
  open(kind,{...params,point})
}
gestures(app,()=>s,next=>{remember();editAt(next)},report)
function act(el,event={}){
  const {go,id}=el.dataset
  if(go==='close')return close()
  if(go==='export'){
    const url=URL.createObjectURL(new Blob([JSON.stringify({status:'local-uncompiled',model:s.model},null,2)],{type:'application/json'}))
    const a=document.createElement('a');a.download='engineering-proposal.json';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return
  }
  remember()
  let reveal=false
  const camera=cameraOf(s)
  if(go!=='menu')s.menu=''
  if(!['object','range'].includes(go))s.picking=false
  switch(go){
    case 'create':return open(id)
    case 'template':return open('template',{template:id})
    case 'reuse':return open('deploy',{definition:id,...(s.segment?{range:selectedSpan(s),direct:true}:{})})
    case 'supplement':supplement(s,id,el.dataset.fill);render({form:true});return
    case 'cancel':return cancel()
    case 'reset-position':s.coords.delete(s.key);render();app.querySelector('#move input')?.focus();return
    case 'resume':resume(s);render({form:true});return
    case 'allocate':case 'quota':return open(go,{material:id})
    case 'fold':if(s.open.has(id))s.open.delete(id);else s.open.add(id);break
    case 'collapse':s.open.clear();s.query='';break
    case 'menu':s.menu=s.menu===id?'':id;break
    case 'context':{
      const k=el.dataset.key,source=s.idx.nodes.get(k)
      if(id==='pin'){pin(k);reveal=true;break}
      if(id==='range'){range(k,false,true);reveal=true;break}
      if(id==='material')return open('bom',{values:{material:source.obj.id}})
      if(id==='require')return open('editOp',{values:{pool:source.obj.id}})
      return editAt({kind:id,k})
    }
    case 'pinned':pin(id);reveal=true;break
    case 'unpin':s.tabs=s.tabs.filter(t=>t.key!==id);if(s.tab===id)s.tab='';break
    case 'object':{
      const inTree=!!el.closest('.tree'),now=performance.now(),tab=s.tab,priorDoc=s.doc
      if(el.matches('.block')&&(s.segment||s.picking||event.shiftKey))range(id,event.shiftKey)
      else if(inTree&&event.detail&&lastClick?.project===s&&lastClick.id===id&&now-lastClick.at<420)pin(id)
      else {choose(id);if(!inTree&&s.doc===priorDoc)s.tab=tab}
      lastClick=inTree&&event.detail?{id,at:now,project:s}:null
      reveal=true;break
    }
    case 'range':s.picking=!s.picking;break
    case 'clear-range':s.segment=null;break
    case 'extract':return open('unit',{range:selectedSpan(s),direct:true})
    case 'machine':{
      const {original,tab}=s
      choose(locationKey(s.model,id),s.doc==='space'?'space':'overview');s.original=original;s.tab=tab;reveal=true;break
    }
    case 'components':s.palette.expanded=true;s.palette.scope='all';s.palette.term='';s.mobile='tree';s.scroll.delete('catalog-all-'+s.doc);break
    case 'palette':s.palette.expanded=!s.palette.expanded;break
    case 'enlarge':s.palette.size=s.palette.size===66?42:66;break
    case 'right':s.right=!s.right;break
    case 'compare':pause();s.original=!s.original;break
    case 'undo':case 'redo':if(s.edit)return;undo(s,go==='redo');reveal=true;live.textContent=go==='undo'?'已撤销':'已重做';break
    case 'mobile':s.mobile=id;break
    case 'plane':camera.plane=id;break
    case 'doc':pause();s.doc=id;s.tab='';s.segment=null;s.original=false;s.mobile='document';reveal=true;break
    case 'minus':case 'plus':camera.zoom=Math.min(3,Math.max(1,camera.zoom+(go==='plus'?.25:-.25)));break
    case 'fit':camera.zoom=1;break
    case 'labels':camera.labels=!camera.labels;break
    case 'dock':s.dock=id;break
    case 'locate':choose(s.history[+id].after.key);reveal=true;break
    case 'check':s.mobile='document';s.dock='issues';break
    case 'issue':{
      const e=issues(s)[+id];choose(e.k);s.dock='issues';render({reveal:true});if(e.action)open(e.action,{focus:e.field});return
    }
    default:return
  }
  render({focus:focusOf(el),reveal})
  if(go==='check')app.querySelector('.dock').scrollIntoView({block:'nearest'})
  if(go==='components')app.querySelector('.catalog button')?.focus()
  if(go==='menu')app.querySelector('.context-list button')?.focus()
}
app.addEventListener('click',e=>{
  const el=e.target.closest('[data-go]')
  if(el)return act(el,e)
  const svg=e.target.closest('svg.plan')
  if(!svg||s.doc!=='space'||s.original||!e.target.matches('.floor'))return
  const point=pointAt(svg,e);remember()
  if(s.edit&&!s.edit.paused&&s.edit.host.querySelector('.geometry:not(:disabled)')){
    const form=s.edit.host.querySelector('form');form.elements.x.value=point.x;form.elements.z.value=point.z;showPlacement(app,s);form.elements.x.focus();return
  }
  editAt({kind:app.querySelector('#move')?'move':unplaced(s)?'placeObject':'asset',point})
})
app.addEventListener('contextmenu',e=>{
  const node=e.target.closest('.tree .node');if(!node)return
  e.preventDefault();act(node.querySelector('.node-tools'))
})
dialog.addEventListener('click',e=>{const el=e.target.closest('[data-go]');if(el)act(el)})
function search(e){
  const {field}=e.target.dataset
  if(!['query','term'].includes(field)||e.isComposing)return
  remember();s.menu=''
  if(field==='query'){s.query=e.target.value;s.scroll.delete('rail-tree')}
  else {s.palette.term=e.target.value;s.scroll.delete(`catalog-${s.palette.scope}-${s.doc}`)}
  render({search:field})
}
app.addEventListener('input',e=>{
  if(e.target.closest('#move'))s.coords.set(s.key,Object.fromEntries(new FormData(e.target.form)))
  if(e.target.closest('#move,.configuring'))showPlacement(app,s)
  search(e)
})
app.addEventListener('compositionend',search)
app.addEventListener('change',e=>{
  if(e.target.name==='defer')showPlacement(app,s)
  const {field}=e.target.dataset;if(!['project','route','scope'].includes(field))return
  remember()
  if(field==='project')s=all[+e.target.value]
  else if(field==='scope'){s.palette.scope=e.target.value;s.palette.term=''}
  else choose(e.target.value?key('recipe',e.target.value):s.idx.initial.key,e.target.value?'ppr':'overview')
  render({reveal:field!=='scope'});app.querySelector(`[data-field=${field}]`)?.focus({preventScroll:true})
})
app.addEventListener('submit',e=>{
  e.preventDefault();if(e.target.id!=='move')return
  if(s.edit)return report('请先处理待配置的变更。')
  remember();move(s,e.target,finish)
})
document.addEventListener('keydown',e=>{
  if(dialog.open||e.isComposing)return
  if(e.key==='Escape'){
    if(s.menu){const k=s.menu;s.menu='';render({focus:['menu',k]})}
    else if(s.edit&&!s.edit.paused)cancel()
    else if(s.segment||s.picking){s.segment=null;s.picking=false;render({focus:['range','']})}
    else if(s.coords.has(s.key)&&app.querySelector('#move'))act(app.querySelector('[data-go=reset-position]'))
    return
  }
  if(e.target.matches('input,select,textarea'))return
  if(e.shiftKey&&e.key==='F10'&&e.target.closest('.tree .node')){e.preventDefault();act(e.target.closest('.node').querySelector('.node-tools'));return}
  if(['Enter',' '].includes(e.key)&&e.target.getAttribute('role')==='button'){e.preventDefault();act(e.target);return}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
    e.preventDefault();app.querySelector(`[data-go=${e.shiftKey?'redo':'undo'}]`).click();return
  }
  const parent=e.target.closest('.tree,.catalog,.steps,.docs,.bar,.assembly,.routegraph')
  if(!parent||!e.key.startsWith('Arrow'))return
  const list=[...parent.querySelectorAll('button:enabled')];const i=list.indexOf(e.target)
  if(i>=0){e.preventDefault();list[i+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1)]?.focus()}
})
render({reveal:true})
