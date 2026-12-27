import {esc} from './ui.js'

const field=(key,title,initial,number=false)=>`<label>${esc(title)}<input required name="${key}" value="${esc(initial)}"
  ${number?'type="number" step="1" min="1" max="2147483647"':'maxlength="80"'}></label>`
const row=(...fields)=>'<div class="derive-row '+(fields.length===3?'three':'')+'">'+fields.join('')+'</div>'
export function factoryFields(){
  return '<b>厂区与人员</b>'+row(field('enterprise','企业',''),field('workshop','车间',''),field('line','产线',''))+
    row(field('machine','设备编号',''),field('operator','操作工号',''),field('gauge','检验台编号',''))+
    row(field('inspector','检验员工号',''),field('lead','班长工号',''),field('keeper','仓管工号',''))+
    '<b>首件产品与原料</b>'+row(field('product','成品编码',''),field('productLabel','成品名称',''),field('recipe','工艺版本号',''))+
    row(field('material','原料编码',''),field('materialLabel','原料名称',''),field('sourceLot','试制原料批号',''))+
    row(field('operation','首道工序',''),field('cycle','单件用时（毫秒）',10000,true),field('station','安装位','A1'))+
    '<b>设备程序与首件验证</b>'+row(field('program','程序号',''),field('revision','版次',1,true),field('parameter','参数名',''))+
    row(field('unit','参数单位',''),field('setpoint','批准值（正整数）',100,true),field('job','试制工单号',''))+
    '<small>按单件建厂，生成含终检的工艺、全天班次和试制凭据。试制到料仅用于预演。现场库存从零开始，需由仓管登记收货。人员资质暂设至 2100 年，发布前请在主数据中核实。试制场景与现场记录分开。</small>'
}

// Construct a normal Studio project. Quoting every identifier prevents data
// entered in a form from becoming an expression in the model or scenario.
export function factoryProject(name,fields){
  const q=v=>JSON.stringify(String(v).trim())
  const {enterprise,workshop,line,machine,operator,gauge,inspector,lead,keeper,product,productLabel,
    material,materialLabel,sourceLot,recipe,operation,station,program,parameter,unit,job}=
    Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,q(v)]))
  const [cycle,revision,value]=['cycle','revision','setpoint'].map(k=>Number(fields[k]))
  const people=[[operator,'操作岗'],[inspector,'质检岗'],[lead,'班长'],[keeper,'仓管']]
  const source=`(factory ${q(name)} 1
    (place ${workshop} "shop" "@factory") (place ${line} "line" ${workshop})
    (place "仓库" "store" "@factory") (place "RM" "bin" "仓库") (place "FG" "bin" "仓库")
    (shift "全天" 86400000 0 86400000)
    (pool "加工设备" "machine") (pool "终检设备" "machine")
    (asset ${machine} "加工设备" ${line} "全天") (asset ${gauge} "终检设备" ${line} "全天")
    ${people.map(([id,role])=>`(pool "${role}" "skill") (asset ${id} "${role}" ${role==='仓管'?'"仓库"':line} "全天")`).join('\n    ')}
    (part ${material} ${materialLabel} "件" "buy" "RM" 1)
    (part ${product} ${productLabel} "件" "finish" "FG" 1 (need ${material} 1))
    (release-rule ${product} "required" "test")
    (recipe ${recipe} ${product}
      (op ${operation} "run" 0 ${cycle} 1 "-" 0 (require "加工设备") (require "操作岗")
          (identify "单件号") (feed ${material} ${station})
          (program ${program} ${revision} (setting ${parameter} ${unit} ${value} ${value}))
          (control "确认" "-" "恢复"))
      (op "终检" "test" 0 1000 1 ${operation} 1 (require "终检设备") (require "质检岗")
          (control "确认" "缺陷数" "恢复")))
    (operations ${q(name)} ${enterprise} "仓管" (area "制造区" ${workshop}) (area "物流区" "仓库")
      (physical "EQ-1" ${machine} ${machine}) (physical "EQ-2" ${gauge} ${gauge})
      ${people.map(([id,role],i)=>`(person ${id} ${id} "${role}") (certificate "C-${i+1}" ${id} "${role}" 0 4102444800000)`).join('\n      ')}
      (schedule "ERP"))
    (execution "-" ${inspector} ${lead} "缺陷数"
      (strategy "确认" "-" "confirmed" 300000)
      (standard "缺陷数" "-" 1 "件" 0 0 ${gauge}) (applies "缺陷数" ${product} "终检" ${recipe})
      (policy "恢复" "-" "unavailable" "delay" 60000 (alternative "resume" 0) (alternative "restart" 1))))`
  const act=(i,what,args='')=>`(at ${i} "step-${i}" (for-run ${job} ${operation} "${what}" ${args}))`
  const scenario=`(scenario
    (at 0 "lab" (samples "缺陷数" 0 "件"))
    (at 0 "trial-supply" (receive ${sourceLot} ${material} 1))
    (at 1 "start" (order ${job} ${product} 1 10 4102444800000))
    ${act(2,'bind-unit',`"TRIAL-1" ${operator} "LABEL-1"`)}
    ${act(3,'fit-input',`1 ${station} ${sourceLot} "PART-1" ${operator} "SCAN-1"`)}
    ${act(4,'prove-program',`${machine} ${program} ${revision} "READ-1" ${parameter} ${value} ${unit}`)}
    ${act(5,'begin-work')})`
  return {name,source,selected:'main',cases:[{id:'main',title:'首件装配及终检',scenario}]}
}
