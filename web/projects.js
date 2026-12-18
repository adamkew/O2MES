import {startProject,derivationSummary} from './derivation.js'
import {$,esc,svg} from './ui.js'

const params=new URLSearchParams(location.search)
const id=location.hash==='#factory'?'factory':params.get('project')||'factory'
let project
export const workspace=()=>project
export const isFactory=()=>project?.family==='factory'
export const scene=()=>project.cases.find(c=>c.id===project.selected)
export const projectId=id
// Keep transport timing outside the model, receipts and stored result.
const observations=new WeakMap()
export const observedAt=reply=>observations.get(reply)
export async function api(path,body,projectKey=id) {
  const root='/api/projects/'+encodeURIComponent(projectKey)
  // The URL pins the project for this tab, even during navigation or a late poll.
  const url=path==='/api/projects'||(path==='/api/shadow'&&!body)?path:root+path.slice(4)
  try {
    const response=await fetch(url, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
    const received=performance.now()
    const reply=await response.json()
    if(path==='/api/live'&&body?.query&&reply.ok){
      // Local Studio builds predating the timing header share the browser host.
      const local=location.hostname==='127.0.0.1'||location.hostname==='localhost'
      const server=Number(response.headers.get('X-O2MES-Time-Ms'))||(local?performance.timeOrigin+received:0)
      if(server>0)observations.set(reply,{server,received})
    }
    return reply
  } catch {
    return {ok:false,offline:true,error:'无法连接内核。执行结果未知时请先核对事件。'}
  }
}
export async function request(path,body,callback){
  if(path==='/api/draft'){
    body={...body,expected:project.generation,selected:body.selected||project.selected}
  }
  if(path==='/api/simulate')body={...body,selected:project.selected}
  const r=await api(path,body)
  if(r.ok&&path==='/api/workspace'){
    project=r.project
    project.production=r.production
    delete r.project
  }
  if(r.ok&&path==='/api/draft'){
    const {generation,cases,selected,source}=r
    Object.assign(project,{generation,cases,selected,source})
  }
  if(r.ok&&(path==='/api/workspace'||path==='/api/simulate')){
    r.cases=project.cases
    r.selected=project.selected
  }
  callback(r)
}

function enter(id) {
  const url=new URL(location.href)
  url.hash=''
  for(const name of ['view','job','shadow','check','source','at','record','generation','machine','page','focus'])url.searchParams.delete(name)
  url.searchParams.set('project',id)
  if(url.href===location.href)location.reload()
  else location.assign(url)
}
const button=(key,label,icon)=>`<button type="button" class="btn" data-project="${key}">${svg(icon)}${label}</button>`
const nameField=(name='')=>`<label>项目名称<input required name="projectName" maxlength="100" value="${esc(name)}" placeholder="输入唯一的项目名称"></label>`
const download=(name,text)=>{
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([text],{type:'application/octet-stream'}))
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
const basic=name=>({
  source:`(plant ${JSON.stringify(name)} 1
    (resource "M-01" 1)
    (route "主路线" (step "加工" "M-01" 10000)))`,
  selected:'main',cases:[{id:'main',title:'主场景',scenario:'(scenario (at 0 "start" (release "WO-001" "主路线")))'}]
})
const bundle=()=>({format:'o2mes-project/1',name:project.name,source:project.source,asset:project.template||undefined,
                    selected:project.selected,cases:project.cases,derivation:project.derivation||undefined})
export async function projects(modal,fail,run,startFactory=false) {
  const {name,family,source,selected,cases}=project
  const picker=$('dialog')
  const error=message=>{if(picker.open)$('problem').textContent=message}
  async function save(body,path='/api/projects'){
    const submit=picker.querySelector('[type=submit]')
    if(submit?.disabled)return
    if(submit)submit.disabled=true
    const response=await api(path,body)
    if(!response.ok){if(submit)submit.disabled=false;return error(response.error)}
    enter(response.id)
  }
  const form=(title,body,ok,handler)=>modal(title,body+'<p>已有项目的生产数据和历史记录会保留。</p>',ok,
    data=>{const name=data.projectName.trim();if(name)handler(name,data);else error('请输入项目名称')})
  async function create(){
    const catalog=await api('/api/templates')
    if(!catalog.ok)return error(catalog.error)
    startProject({modal,nameField,project,projects:data.projects,templates:catalog.templates,api,save,error,basic})
    if(startFactory)picker.querySelector('[name=start][value=new-factory]').click()
  }
  function importFile(){
    form('导入制造项目',nameField()+`<label>项目包或模型文件<input name="file" type="file" accept=".json,.scm" required></label>
      <label id="scene-file" hidden>与模型配套的仿真场景<input name="script" type="file" accept=".scm"></label>
      <p>项目包包含制造模型、应用模型与场景。导入参考工厂项目会重新绑定本机的验收标准。导入单独的 SCM 模型时请同时选择场景文件。</p>`,'校验并导入',
      async(name,d)=>{
        try{
          const text=await d.file.text()
          if(/\.scm$/i.test(d.file.name)){
            return save({name,source:text,selected:'main',cases:[{id:'main',title:'导入场景',scenario:await d.script.text()}]})
          }
          const pkg=JSON.parse(text)
          if(pkg.format!=='o2mes-project/1')return error('无法识别项目包格式')
          return save({name,source:pkg.source,cases:pkg.cases,selected:pkg.selected,application:pkg.application,
                       asset:pkg.asset,derivation:pkg.derivation})
        }catch{error('无法读取文件，请检查格式与编码')}
      })
    picker.querySelector('[name=file]').onchange=e=>{
      const scm=/\.scm$/i.test(e.target.files[0]?.name)
      $('scene-file').hidden=!scm
      picker.querySelector('[name=script]').required=scm
    }
  }
  const data=await api('/api/projects')
  if(!data.ok)return fail(data.error)
  if(startFactory)return create()
  const origin=project.derivation
  const lineage=origin?`<p id="derived-from">建厂来源 · ${esc(origin.name)} v${origin.version} / ${esc(origin.route)} · ${origin.generation?'草稿第 '+origin.generation+' 代':'初始草稿'}
    <br>${origin.steps.map(step=>esc(step.id)).join(' → ')}${origin.inspection==='append'?' → '+esc(origin.test):''} → ${esc(origin.pack)}
    ${origin.flows.length?'（仅提取正常完工路径）':''}</p>${derivationSummary(origin)}`:''
  modal('制造项目',`${lineage}<div class="project-tools">
      ${button('new','新建项目','Plus')}${button('import','导入项目','FolderOpen')}
      ${button('copy','复制当前项目','Copy')}${button('rename','重命名','SquarePen')}
      ${button('package','导出项目','ArrowDownToLine')}</div>
    <input id="project-filter" type="search" aria-label="筛选项目" placeholder="按项目名称筛选">
    <div class="projects">${data.projects.map(p=>`<button type="button" data-open="${esc(p.id)}"
      class="project-row ${p.id===id?'picked':''}">${svg(p.family==='factory'?'Boxes':'Workflow')}
      <span><b>${esc(p.name)}</b><small>${p.family==='factory'?'制造工厂':'工艺路线'} · ${p.runs} 次仿真</small></span>
      ${p.id===id?'当前项目':svg('ChevronRight')}</button>`).join('')}</div>
    <div class="project-tools"><small>当前视图 · ${esc(run.model.name)} v${run.model.version}</small>
     ${button('model','导出模型','FileCode2')}${button('scenario','导出场景','SlidersHorizontal')}</div>
    <p>复制和导出项目使用已保存的草稿与全部场景。独立生产日志、发布记录和历史仿真留在原项目。</p>`,null,null,true)
  $('project-filter').oninput=e=>{
    let found=0
    for(const b of picker.querySelectorAll('[data-open]')){
      b.hidden=!b.querySelector('b').textContent.toLowerCase().includes(e.target.value.toLowerCase())
      if(!b.hidden)found++
    }
    error(found?'':'没有匹配的项目')
  }
  $('modal-form').onclick=async e=>{
    const b=e.target.closest('button')
    if(!b)return
    if(b.dataset.open)return b.dataset.open===id?picker.close():enter(b.dataset.open)
    switch(b.dataset.project){
      case 'new':return create()
      case 'import':return importFile()
      case 'rename':return form('重命名项目',nameField(name)+'<p>只修改项目显示名称，模型名称保持不变。</p>',
        '保存名称',name=>save({name,expected:project.generation},'/api/rename'))
      case 'copy':return form('复制制造项目',nameField(name+' · 副本'),'复制并打开',name=>save({name,copy:id}))
      case 'package':{
        const application=await api('/api/application')
        if(!application.ok)return error(application.error)
        return download(name+'.o2mes.json',JSON.stringify({...bundle(),application:application.model},null,2))
      }
      case 'model':return download(family+'.scm',run.source)
      case 'scenario':return download('scenario.scm',run.scenario)
    }
  }
}
