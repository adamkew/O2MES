import {action,btn,choice,esc,head,icon,note,split,toolbar} from './shared.js'
import {analysisTabs} from './analysis.js'
import {labTabs,labPage} from './lab.js'
import {rail} from './execution.js'
import registry from '../../adapters/operations.json' with {type:'json'}
const pages={engineering:['制造工程','Boxes'],plan:['生产计划','ChartGantt'],roles:['制造执行','ClipboardList'],history:['制造分析','Activity'],trial:['制造推演','GitBranch']}
const menu=(go,labels,index)=>labels.map((l,i)=>choice(go,i,l,index)).join('')
const wrap=body=>`<div class="single${body.includes('class="wb-report"')?'':' wb-report'}" data-scroll="main">${body}</div>`
export function frame({state:s,active,project,run,sample,picker,body,task,inspecting,partial,loading}){
  const nav=Object.entries(pages).map(([id,[name,i]])=>btn('tab-name',id,icon(i)+name,'',`aria-pressed="${active===id}" ${active===id?'aria-current="page"':''}`)).join('')
  const header=`<header><div class="logo">${icon('Box')}O2MES</div><div class="source"><button type="button" data-act="project" aria-label="选择与管理制造项目">${icon('Factory')}<span>${esc(project.name)}</span>${icon('ChevronDown')}</button></div><nav class="wb-tabs" aria-label="专业工作区">${nav}</nav>${btn('help-open','',icon('CircleHelp'),'ib','aria-label="使用说明与技术入口"')}</header>`
  const role=`<select data-pick="role" aria-label="预览岗位">${Object.entries(registry.roles).map(([k,v])=>`<option value="${esc(k)}" ${k===s.role?'selected':''}>${esc(v.name)}</option>`).join('')}</select>`
  const facts=action('facts',inspecting?'返回原记录':'按工单核对凭据',inspecting?'ArrowLeft':'Network','sub')
  const back=action('fx-back','返回原任务','ArrowLeft','sub')
  let bar='',context='试制档案 · 只读',version=run.model.version
  if(active==='engineering'){
    context='工程草稿 · 未发布'
    bar=toolbar(choice('eng-return','engineering','制造工程',s.tab)+choice('tab-name','assets','单元资产',s.tab)+choice('tab-name','standards','标准与治理',s.tab),task('back','工艺图','',true)+task('mode','预演草稿','sim',true)+task('mode','历史回放','history')+(s.tab==='engineering'?action('to-lab','带入推演','GitBranch','sub','',partial||loading?'disabled':''):'')+task('new-factory','新建工程'))
    if(s.tab!=='engineering')body=wrap(body)
  }else if(active==='plan')context='生产计划 · 未释放'
  else if(active==='roles'){
    bar=toolbar(choice('tab-name','station','岗位工作台',s.tab==='roles'?'station':'')+choice('tab-name','runtime','运行监控',s.tab),picker+(s.tab==='roles'?role+(inspecting?facts:''):'')+action('to-lab','在线推演','GitBranch','primary','',partial||loading?'disabled':''))
    if(loading)body=`<div class="single">${body}</div>`
    else if(s.tab==='runtime')body=split(head('运行监控')+body,head('监控范围','',2)+note('当前为试制截面，不是实时占用。切换时点查看该截面活动派工。'),'study')
    else if(inspecting)body=`<div role="main" class="workspace workbench evidence-desk">${rail(s.facts.area)}<article data-scroll="main">${body}</article></div>`
    else if(s.role==='manager')body=wrap(body)
  }else if(active==='history'){
    bar=toolbar(menu('study-tab',analysisTabs,s.study.tab),(s.returnRow?back:'')+picker+facts+action('to-lab','带入推演','GitBranch','sub','',partial||loading?'disabled':''))
    if(loading)body=`<div class="single">${body}</div>`
    else if(!body.includes('class="workspace '))body=wrap(body)
  }else{
    context='仿真环境 · 不影响现场'
    if(s.tab==='trial'){
      bar=toolbar(menu('lab-tab',labTabs,s.lab.tab),(s.fromLab?action('lab-back','返回'+pages[s.fromLab.tab==='runtime'?'roles':s.fromLab.tab][0],'ArrowLeft','sub'):'')+picker+action('lab','新建场景','Plus','primary','edit',partial||loading||s.lab.busy?'disabled':''))
      body=loading?`<div class="single">${body}</div>`:labPage(s.lab,sample,body,partial,s.fromLab?.origin)
    }else{
      if(s.tab==='flow')version=s.flow.report.manifest.model
      bar=toolbar('<h2>'+(s.tab==='flow'?'工单履约推演':'计划接单试算')+'</h2>')
      body=wrap(body)
    }
  }
  return header+bar+body+`<footer>${icon('ShieldCheck')}${esc(project.name)}　/　${context}<span>模型 v${esc(version)}　${picker&&!loading?'#'+sample.status.seq:''}</span></footer>
  <dialog aria-label="使用说明与技术入口" data-workspace-help>${head('工作区与技术入口',btn('help-close','',icon('X'),'ib','aria-label="关闭"'))}${note('从工厂名称切换项目。当前为开发环境，切换岗位只改变核对视角；试制、推演均非现场实绩。')}<div class="actions"><button data-act="help" type="button" class="sub">使用帮助</button><button type="button" class="sub" data-act="desk" data-arg="engine">Runtime</button><button type="button" class="sub" data-act="desk" data-arg="floor">Operations</button></div></dialog>`
}
