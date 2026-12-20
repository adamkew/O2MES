import {objectKey} from '../../../web/workbench-model.js'
import {btn,icon,ib,tab,pick,badge,esc,by} from './ui.js'
import {engineering,initialize,engineeringAction,choose,move} from './engineering.js'
import {replay,align,prefix} from './replay.js'

const app=document.querySelector('#app'),dialog=document.querySelector('#help')
const models=JSON.parse(document.querySelector('#models').textContent)
Object.assign(models.p20,{model:models.s01.model,ir:models.s01.ir})
const plants=[['lydia','沈阳里达厂区'],['factory','精密传动组件工厂']]
const spaces=[['engineering','制造工程','Boxes'],['trial','仿真验证','Play'],['roles','制造运营','ClipboardList'],['monitor','运行监控','Activity'],['history','分析追溯','History']]
const s={space:'engineering',plane:'iso',labels:true,zoom:1,left:true,right:true,doc:'overview',dock:'0'}
const resetLog=()=>Object.assign(s,{term:'',category:'all',page:0,seq:0})
function load(run){
  const data=models[run],plant=['unit','base'].includes(run)?'lydia':'factory'
  Object.assign(s,{run,plant,data,through:plant==='lydia'?944:run==='p20'?194000:data.end,scope:null,lot:'',device:'',token:0,timeError:'',filter:'all',zoom:1})
  resetLog();initialize(s,data);align(s,true)
}
function clock(n){
  if(!/^\d+$/.test(String(n))||+n>s.data.end){s.timeError=`请输入 0 至 ${s.data.end} 的整数毫秒。`;return}
  if(+n===s.through){s.timeError='';return}
  Object.assign(s,{through:+n,timeError:'',page:0,seq:0,token:0});align(s,true)
}
function about(model){
  dialog.innerHTML=`<div class="heading"><h2>${model?'模型数据':'O2MES　C 2.0-B'}</h2>${ib('close','关闭','X')}</div>`+(model?`<p>${s.data.model.name} / ${s.data.title}，编译快照，不含位置提案。</p><pre>${esc(JSON.stringify(s.data.model,null,2))}</pre>`:`<h1>工业智能蓝橙</h1><p>离线交互原型。切换工厂后，可选择各自的教学场景。选择工序可核对设备和用料，选择设备可查看所属位置。</p><p>里达参考华晨宝马沈阳里达厂区及 BMW i3。布局、工艺、车序和试制参数均为教学设定，并非厂方内部数据。组合版来自 lydia-unit.inc.scm。</p><p>精密厂保留完整模型，提供 S01 整单生产和 P20 孔径复测两条记录。回放按所选毫秒显示内核事件前缀，并非生产状态快照。</p><p>轴测造型仅作示意。位置试排只做本页边界与重叠检查，不是安全校核。切换模型或刷新将丢弃位置提案。此页不保存、不发布、不向岗位下发指令。</p>`)
  dialog.showModal()
}
function updateFlow(){
  const line=app.querySelector('.strip')
  if(!line)return
  const back=app.querySelector('[data-go="flowBack"]'),next=app.querySelector('[data-go="flowNext"]')
  back.disabled=line.scrollLeft<=0
  next.disabled=Math.ceil(line.scrollLeft+line.clientWidth)>=line.scrollWidth
  back.parentElement.hidden=line.clientWidth>=line.scrollWidth
}
window.addEventListener('resize',updateFlow)
function render(keep=true){
  const {plant,run,data,space}=s,eng=space==='engineering'
  const focus=document.activeElement,selector=focus?.dataset
  const scroll=new Map(keep?[...app.querySelectorAll('[data-scroll],.table,.drafting,nav,.docs,.bar')].map(n=>[n.dataset.scroll||n.className||n.tagName,[n.scrollLeft,n.scrollTop]]):[])
  const range=focus?.type==='search'?[focus.selectionStart,focus.selectionEnd]:null
  const cases=(plant==='lydia'?['unit','base']:['s01','p20']).map(id=>[id,models[id].title])
  const logo=`<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 1 34 10 18 19 2 10Z M2 13.5 16.5 22v13L2 26.6Z M19.5 22 34 13.5v13L19.5 35Z"/><path class="cut" d="m11.4 10 6.6-3.7 6.6 3.7-6.6 3.7Z"/></svg>`
  const model=data.model
  app.innerHTML=`<header><div class="logo">${logo}O2MES</div><div class="plant">${icon('Factory')}${pick('plant','切换工厂',plants,plant)}</div><nav aria-label="工作空间">${spaces.map(([id,label,i])=>tab('workspace',id,label,space,i)).join('')}</nav><div class="help">${icon('Unplug')}离线原型${ib('help','原型说明','CircleHelp')}</div></header>
    <div class="sub">${ib('left','切换左栏','PanelLeft')}<b>${plant==='lydia'?'BMW i3 参考车型':'TA-001 精密传动组件'}</b><span class="muted">${plant==='lydia'?'教学模型':'完整模型'} v${model.version}</span>${icon('ChevronRight')}${pick('scenario','切换场景',cases,run)}<div class="end">${eng?badge('编译快照','ok'):badge('试制只读')}${ib('right','切换属性栏','PanelRight')}</div></div>
    <div class="workspace ${s.left?'':'hide-left'} ${s.right?'':'hide-right'}">${eng?engineering({s,data}):replay(s)}</div>
    <footer>${icon('ShieldCheck')} ${plant==='lydia'?'教学仿真，非厂方工程数据':'示例工厂，非生产数据'}<span>${eng?`${model.recipes.length} 条工艺　${data.ir.length} 道工序　${model.assets.length} 项资源`:`${data.title}　${s.through} ms`}</span>${s.undo.length||Object.keys(s.position).length?'<b>本页有位置提案</b>':''}<span>Factory v${data.manifest.metamodel}　/　C 2.0-B</span></footer>`
  for(const el of app.querySelectorAll('[data-scroll],.table,.drafting,nav,.docs,.bar')){
    const xy=scroll.get(el.dataset.scroll||el.className||el.tagName);if(xy)el.scrollTo(...xy)
  }
  if(selector){
    const next=[...app.querySelectorAll('[data-field],[data-go]')].find(n=>selector.field?n.dataset.field===selector.field:selector.go&&n.dataset.go===selector.go&&n.dataset.id===selector.id)
    if(next){next.focus({preventScroll:true});if(range)next.setSelectionRange(...range)}
    else if(focus!==document.body){const dest=app.querySelector('main');dest.tabIndex=-1;dest.focus({preventScroll:true})}
  }
  for(const node of app.querySelectorAll('.steps [aria-pressed=true],.strip [aria-pressed=true],nav [aria-pressed=true],.docs [aria-pressed=true]')){
    const p=node.parentElement;if(p.scrollWidth>p.clientWidth)p.scrollLeft+=node.getBoundingClientRect().left-p.getBoundingClientRect().left-(p.clientWidth-node.offsetWidth)/2
  }
  app.querySelector('.strip')?.addEventListener('scroll',updateFlow)
  updateFlow()
}
function act(go,id){
  let keep=true
  const data=s.data
  switch(go){
    case 'close':dialog.close();return
    case 'help':case 'model':about(go==='model');return
    case 'plant':case 'scenario':{
      if((s.undo.length||Object.keys(s.position).length)&&!confirm('切换后将丢弃本页位置提案及未应用坐标，继续？'))break
      const doc=s.doc
      load(go==='plant'?(id==='factory'?'s01':'unit'):id)
      engineeringAction(s,s.data,'doc',doc);keep=false;break
    }
    case 'left':case 'right':case 'labels':s[go]=!s[go];break
    case 'plane':s.plane=id;s.zoom=1;break
    case 'plus':s.zoom+=.25;break
    case 'minus':s.zoom-=.25;break
    case 'fit':s.zoom=1;break
    case 'workspace':s.space=id;s.timeError='';s.zoom=1;keep=false;break
    case 'jump':clock(id);break
    case 'end':clock(data.end);break
    case 'prev':clock(data.events.findLast(e=>e.time_ms<s.through).time_ms);break
    case 'next':clock(data.events.find(e=>e.time_ms>s.through).time_ms);break
    case 'actual':s.scope=[s.route,by(data.model.recipes,s.route).steps[s.step].id];s.lot='';s.filter='all';s.space='roles';align(s,true);keep=false;break
    case 'lot':case 'clear':s.lot=id;s.scope=null;s.filter='all';align(s,true);keep=false;break
    case 'filter':s.filter=id;align(s,true);break
    case 'flowBack':case 'flowNext':{
      const line=app.querySelector('.strip')
      line.scrollBy((go==='flowBack'?-1:1)*line.clientWidth*.8,0);return
    }
    case 'dispatch':s.token=+id;break
    case 'flow':case 'openDispatch':{
      s.space='roles'
      // Following a link back to the same evidence must not widen the operator's queue.
      if(s.token!==+id){s.scope=null;s.filter='all';if(go==='openDispatch')s.lot=''}
      s.token=+id;break
    }
    case 'category':s.category=id;s.page=0;s.seq=0;break
    case 'event':s.seq=+id;s.right=true;break
    case 'newer':case 'older':s.page+=go==='older'?-1:1;s.seq=0;keep=false;break
    case 'trace':s.space='history';resetLog();s.seq=+id;s.page=Math.floor((prefix(s).events.length-s.seq)/60);keep=false;break
    case 'design':{
      const a=prefix(s).dispatches.find(a=>a.token===+id)
      s.space='engineering';s.doc='overview';choose(s,data,objectKey('op',a.step,a.recipe));keep=false;break
    }
    case 'machine':if(s.space==='monitor'){s.device=id;s.right=true;break}
    // fall through to the engineering selection handler
    default:engineeringAction(s,data,go,id)
  }
  render(keep)
  if(['object','machine','event','dispatch','flow','step','route','design','category','filter','jump','end','prev','next','doc','openDispatch','trace'].includes(go))app.querySelector('.inside')?.scrollTo(0,0)
  if(['filter','category','jump','end','prev','next'].includes(go))app.querySelector('.table')?.scrollTo(0,0)
  if(['flow','openDispatch','trace'].includes(go))app.querySelector('tr.marked')?.scrollIntoView({block:'nearest'})
  if(['object','step','design','route','machine','doc'].includes(go)){
    const node=app.querySelector('.node.current'),tree=node?.closest('.tree')
    if(tree)tree.scrollTop+=Math.min(0,node.getBoundingClientRect().top-tree.getBoundingClientRect().top)+Math.max(0,node.getBoundingClientRect().bottom-tree.getBoundingClientRect().bottom)
  }
}
document.addEventListener('click',e=>{const el=e.target.closest('[data-go]');if(el&&!el.disabled)act(el.dataset.go,el.dataset.id)})
document.addEventListener('keydown',e=>{
  if(e.target.matches('g[data-go]')&&['Enter',' '].includes(e.key)){e.preventDefault();act(e.target.dataset.go,e.target.dataset.id)}
})
app.addEventListener('change',e=>{
  const {field}=e.target.dataset
  if(e.target.matches('select'))act(field,e.target.value)
  if(field==='time')act('jump',e.target.value)
})
function input(e){
  const el=e.target,{field,pos}=el.dataset
  if(pos){const b=[...s.layout.machines,...s.layout.racks].find(b=>(b.asset||b.bin)===s.index.nodes.get(s.key).obj.id);s.position[s.key]??={x:b.x,z:b.z};s.position[s.key][pos]=el.value;return}
  if(!e.isComposing&&['query','term'].includes(field)){
    s[field]=el.value;s.page=0;s.seq=0;render();app.querySelector('.tree')?.scrollTo(0,0)
  }
}
app.addEventListener('input',input);app.addEventListener('compositionend',input)
app.addEventListener('submit',e=>{
  e.preventDefault()
  if(e.target.id==='time')act('jump',e.target.elements.ms.value)
  if(e.target.id==='edit'){move(s);render()}
})
load('unit');render()
