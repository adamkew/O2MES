import {esc} from './ui.js'
import {labels} from './actions.js'

const forms={
  order:['工单号','产品编码','数量','优先级','交期 ms'],activate:['工艺版本'],receive:['批号','物料','数量','到期 ms'],
  'schedule-job':['生产计划','工单号','产品','单位','数量','优先级','最早投放 ms','交期 ms','工艺版本'],
  'release-job':['工单号'],'bind-unit':['单件号','人员','凭据'],'fit-input':['安装位','站位','来源批号','实物号','人员','凭据'],
  'prove-program':['设备','实际程序','回读版次','凭据'],quality:['质检员','处置','原因','读数凭据'],
  reading:['特性','版本','实测值','单位','量具','人员','超差数','凭据','更正来源','单件序号'],
  'prepare-kit':['在制批','工序','仓管工号','备料凭据'],
  'deliver-input':['在制批','工序','仓管工号','送达凭据','上一凭据','来源批','实点数量','交接点'],
  'exchange-input':['在制批','工序','仓管工号','换批凭据','上一凭据','原来源批','实点数量','新来源批','原因'],
  'return-input':['在制批','工序','仓管工号','退料凭据','上一凭据','来源批','实点数量','原因'],
  'for-first':['工单号','首件工序','确认人','整改说明','整改凭据'],
  'app-step':['应用','版次','单据号','上一凭据','动作','人员','岗位','凭据','办理说明','工单号','明细行数'],
  'case-step':['案号','成品序列号','上一凭据','审理节点','人员','本次凭据','装配版本','返工凭据'],
  'for-processed':['工单号','工序','接收人','接收凭据','复扫条码','实收件数'],
  'for-workflow':['工单号','流程','节点序号','办理人','结果','凭据','上次暂缓凭据'],
  'workflow-step':['流程实例','节点序号','办理人','结果','凭据','上次暂缓凭据'],divert:['人员','原因','凭据']
}
const verbs={...labels,'for-first':'首件整改',samples:'检验样本',feedback:'预设处置',order:'下达工单',activate:'启用工艺'}
const title=x=>verbs[x]||x
const argLabel=(k,i)=>{
  if(k==='samples')return ['特性','检验值','单位'][i%3]
  if(k==='prove-program'&&i>=4)return ['参数名','实参','参数单位'][(i-4)%3]
  return forms[k]?.[i]||'参数 '+(i+1)
}
export const trialArgument=(row,i)=>row.verb==='case-step'&&i>=8?
  (row.args[3]==='measure'?['特性','版本','实测值','单位','量具'][(i-8)%5]:['propose','review'].includes(row.args[3])?
    ['处置决定','处置依据','独立让步授权号'][i-8]:'调查、返工或结案依据'):row.verb==='for-run'?
  ['工单号','工序','动作'][i]||argLabel(row.args[2],i-3):argLabel(row.verb,i)
const command=row=>row.verb==='for-run'?row.args[2]:row.verb

export function trialSource(items){
  const quote=x=>JSON.stringify(x)
  return '(scenario\n'+items.map(x=>'  (at '+x.time+' '+quote(x.request)+' ('+x.verb+' '+x.args.map(quote).join(' ')+'))').join('\n')+')'
}

// The Scheme reader supplies the types. Only rewrite a changed simulation.
// Its action names and argument types cannot be altered through free text.
export function trialFields(run,box,update){
  const source=run.trial_inputs
  if(!Array.isArray(source)||!source.length||source.some(r=>!/^[-a-z0-9]+$/.test(r.verb))){
    return {changed:()=>false,input:()=>run.scenario}
  }
  const items=structuredClone(source),before=JSON.stringify(source)
  const changed=()=>before!==JSON.stringify(items)
  box.innerHTML=`<details><summary>联动修改当前试制场景 · ${source.length} 项输入</summary>
    <p>更改工艺、物料或程序版次时，可以同时修改对应的试制读数。试制输入只用于预演与验收，不会生成现场库存或生产记录。</p>
    <select id="trial-row" aria-label="试制输入">${items.map((row,i)=>
      `<option value="${i}">${row.time} ms · ${esc(title(command(row)))} · ${esc(row.request)}</option>`).join('')}</select>
    <div class="eng-grid"></div></details>`
  const selector=box.querySelector('select'),grid=box.querySelector('.eng-grid')
  function draw(){
    const row=items[+selector.value]
    grid.innerHTML=row.args.map((v,i)=>{
      const fixed=row.verb==='for-run'&&i===2
      const number=typeof source[+selector.value].args[i]==='number'
      return `<label>${esc(trialArgument(row,i))}<input id="trial-arg-${i}" data-arg-index="${i}" value="${esc(v)}" required
        ${fixed?'readonly':''} ${number?'type="number" step="1" min="-9007199254740991" max="9007199254740991"':'maxlength="100"'}></label>`
    }).join('')
  }
  selector.onchange=draw
  grid.oninput=e=>{
    if(e.target.readOnly)return
    items[+selector.value].args[+e.target.dataset.argIndex]=e.target.type==='number'?e.target.valueAsNumber:e.target.value
    update()
  }
  draw()
  function input(){
    if(!changed())return run.scenario
    for(const [i,row] of items.entries()){
      const j=row.args.findIndex(v=>typeof v==='number'?!Number.isSafeInteger(v):!v.trim())
      if(j>=0){
        box.querySelector('details').open=true
        selector.value=i
        draw()
        box.querySelector('#trial-arg-'+j).focus()
        document.getElementById('problem').textContent='请检查试制输入的「'+trialArgument(row,j)+'」'
        return null
      }
    }
    return trialSource(items)
  }
  return {changed,input}
}
