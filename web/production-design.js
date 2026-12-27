import {esc} from './ui.js'
import './production-design.css'

const labels={batch:'按批判定',sample:'抽样',all:'逐件全检',fixed:'指定检验员',pool:'合格人员轮岗',
  run:'加工',pack:'包装',test:'试验',inspect:'检验',first:'首件',heat:'合炉',any:'不限',required:'必须',optional:'可选',
  report:'报工释放',signal:'报工前确认释放',lot:'按批访问',unit:'逐件确认',
  finish:'完工确认',begin:'确认开工',dispatch:'签发派工',scan:'扫码确认',auto:'按容量拆批',forbid:'禁止拆批',
  priority:'工单优先级',qty:'在制批量',orderQty:'订单数量',retry:'返工次数',ge:'大于等于',lt:'小于',eq:'等于',
  linked:'共用图纸公差',independent:'独立内控与验收公差',open:'加班 / 恢复工作',closed:'停机 / 请假'}
const menu=(key,label,values,current='',empty='')=>`<label>${esc(label)}<select name="${key}">
  ${empty?`<option value="">${esc(empty)}</option>`:''}
  ${values.map(v=>`<option value="${esc(v)}" ${current===v?'selected':''}>${esc(key==='releasePolicy'&&v==='independent'?'释放可晚于报工':Object.hasOwn(labels,v)?labels[v]:v)}</option>`).join('')}</select></label>`
const field=(key,label,initial='',numeric=false,required=true)=>`<label>${esc(label)}<input name="${key}" ${required?'required':''}
  ${numeric?'type="number" step="1"':'maxlength="100"'} value="${esc(initial)}"></label>`
const group=(label,html)=>`<fieldset class="sem-fields plan-fields"><legend>${esc(label)}</legend>${html}</fieldset>`
const checkbox=(key,label,checked)=>`<label class="plan-check"><input type="checkbox" name="${key}" ${checked?'checked':''}>${esc(label)}</label>`
const message=msg=>{document.getElementById('problem').textContent=msg}
const ids=xs=>xs.map(x=>x.id)
const available=(exec,recipe,op)=>exec.standards.filter(s=>exec.scopes.some(x=>
  x.part===recipe.part&&x.step===op.id&&s.id===x.standard&&(x.recipe===recipe.id||x.recipe==='-')))

export function operationFields(model,recipe,index){
  const op=recipe.steps[index],control=op.controls[0],plan=op.inspections[0],exec=model.executions[0]
  const forward=ids(recipe.steps.slice(index+1)),parts=op.branches,parallel=op.parallels[0]
  const approved=control&&control.standard!=='-'?available(exec,recipe,op):[]
  const pools=ids(model.pools)
  const seen=new Set(),extras=[]
  const keys=op.requires.map(x=>{
    const k=model.pools.find(p=>p.id===x.pool).kind
    if(seen.has(k)){
      extras.push(x)
      return 'slot'+(extras.length-1)
    }
    seen.add(k)
    return k
  })
  const slot=(x,i)=>menu('slot'+i,'协作资源 '+(i+1),pools,x?.pool,'无')
  const feature=op.features[0]
  const before=recipe.steps.slice(0,index).filter(s=>s.bindings.length)
  const batch=op.batches?.[0]
  const trackable=op.kind!=='first'
  const policies=[
    trackable&&menu('releasePolicy','主设备释放',approved.length?['report']:['report','signal','independent'],op.occupancies?.[0]?.release,'沿用原派工'),
    trackable&&menu('visitPolicy','工序访问',approved.length?['lot']:['lot','unit'],op.visits?.[0]?.granularity,'沿用原派工'),
    op.kind==='run'&&field('batchKey','组批兼容组',batch?.key,false,false),
    op.kind==='run'&&field('batchMin','最小装载量',batch?.minimum,true,false),
    !approved.length&&index>0&&forward.length>0&&['run','inspect'].includes(op.kind)&&
      field('choicePolicy','选做策略',op.choices?.[0]?.policy,false,false),
    !exec&&!model.operations.length&&field('wipSource','在制接管来源',op.entries?.[0]?.source,false,false)
  ].filter(Boolean).join('')
  const fields=group('协作与投料',
    menu('splitMode','设备容量不足',['forbid','auto'],op.splitting[0]?.mode)+
    (control?menu('consume','投料时点',['dispatch','begin',...(index===0||op.feeds?.length||op.doses?.length?['scan','finish']:[])],op.consumption[0]?.mode,'随启动策略'):'')+
    (control&&op.kind==='run'&&model.applications?.length?menu('appBinding','工位应用',ids(model.applications),op.applicationBindings?.[0]?.application,'标准操作'):'')+
    extras.map(slot).join('')+slot(null,extras.length))+
    (policies?group('组批与路线决策',policies+
      '<p>独立释放需要主设备回执，逐件访问需逐一开工和完工。组批使用工序容量作为上限，节拍按整批计算。选做工序等待带证据的决策。</p>'):'')+
    (approved.length?group('质量放行',
      menu('standard','主检验规范',ids(approved),control.standard)+
      menu('sampling','检验方式',['batch','sample','all'],plan?.mode)+
      field('sampleCount','抽样件数（抽样时使用）',plan?.count??1,true)+
      (model.qualityRules?.length?menu('qualityBinding','抽检升级规则',ids(model.qualityRules),op.qualityBindings?.[0]?.rule,'沿用标准处置'):'')+
      menu('inspectBy','检验岗位',['pool','fixed'],plan?.inspector)+
      (approved.length>1?approved.map((s,i)=>checkbox('extra'+i,'同时检验 '+s.id,plan?.checks.some(c=>c.standard===s.id))).join(''):'')+
      (before.length?menu('sourceStep','尺寸来源',ids(before),feature?.step,'独立规范')+
        menu('coupling','图纸关联',['independent','linked'],feature?.mode):'')):'')+
    (forward.length?group('条件与并行',
      `<p>按顺序匹配条件。没有命中时流向下一道。并行加工将一批拆为两路，在汇合工序前合并。</p>`+
      [...parts,null].map((x,i)=>menu('condition'+i,'依据',['priority','qty','orderQty','retry'],x?.field)+
        menu('cmp'+i,'比较',['ge','lt','eq'],x?.operator)+field('threshold'+i,'条件值',x?.value??0,true)+
        menu('target'+i,'命中后流向',forward,x?.to,'不设条件')).join('')+
      (forward.length>=3?menu('second','并行第二路从',forward.slice(1,-1),parallel?.second,'不拆分')+
        menu('join','汇合至',forward.slice(2),parallel?.join,'不汇合'):'')
    ):'')
  function save(d,draft,recipe,roles){
    const op=recipe.steps[index],exec=draft.executions[0]
    op.requires=[...new Set([...keys,...Object.keys(roles),'slot'+extras.length])]
      .map(k=>d[k]).filter(Boolean).map(pool=>({pool}))
    op.consumption=d.consume?[{mode:d.consume}]:[]
    if('appBinding' in d)op.applicationBindings=d.appBinding?[{application:d.appBinding}]:[]
    if('qualityBinding' in d)op.qualityBindings=d.qualityBinding?[{rule:d.qualityBinding}]:[]
    op.splitting=d.splitMode==='auto'?[{mode:d.splitMode}]:[]
    if(policies){
      if(!!d.batchKey!==!!d.batchMin){message('请同时指定组批兼容组和最小装载量');return false}
      op.occupancies=d.releasePolicy?[{release:d.releasePolicy}]:[]
      op.visits=d.visitPolicy?[{granularity:d.visitPolicy}]:[]
      op.batches=d.batchKey?[{key:d.batchKey,minimum:+d.batchMin}]:[]
      op.choices=d.choicePolicy?[{policy:d.choicePolicy}]:[]
      op.entries=d.wipSource?[{source:d.wipSource}]:[]
    }
    if(approved.length){
      // A timing edit must not reorder the approved, ordered inspection plan.
      const selected=new Set(approved.filter((s,i)=>d['extra'+i]&&s.id!==d.standard).map(s=>s.id))
      const checks=(plan?.checks||[]).filter(c=>selected.delete(c.standard))
      for(const standard of selected)checks.push({standard})
      op.inspections=plan||checks.length||d.sampling!=='batch'||d.inspectBy!=='pool'
        ?[{mode:d.sampling,count:+d.sampleCount,inspector:d.inspectBy,checks}]:[]
      op.features=d.sourceStep?[{step:d.sourceStep,mode:d.coupling}]:[]
    }
    op.branches=[...parts,null].flatMap((_,i)=>d['target'+i]?
      [{field:d['condition'+i],operator:d['cmp'+i],value:+d['threshold'+i],to:d['target'+i]}]:[])
    if(!!d.second!==!!d.join){message('请同时指定并行第二路和汇合工序');return false}
    op.parallels=d.second?[{second:d.second,join:d.join}]:[]
    for(const next of recipe.steps){
      const source=next.features.find(x=>x.mode==='linked'&&(x.step===op.id||next===op))
      if(source){
        const dim=recipe.steps.find(s=>s.id===source.step).bindings[0],scale=dim.unit==='mm'?1000:1
        const standard=exec.standards.find(x=>x.id===next.controls[0].standard)
        const lo=(dim.diameter-dim.tolerance)*scale,hi=(dim.diameter+dim.tolerance)*scale
        if(standard.lower!==lo||standard.upper!==hi){
          Object.assign(standard,{lower:lo,upper:hi,revision:standard.revision+1})
        }
      }
    }
    return true
  }
  return {fields,save}
}

export function releaseRule(model,p,modal,apply){
  const rule=model.releaseRules.find(x=>x.part===p.id)
  const routes=model.recipes.filter(x=>x.part===p.id)
  const render=()=>modal('工艺流转 · '+p.label,
    group('入库条件',menu('test','成品测试',['required','optional'],rule?.test||'optional')+
      menu('terminal','末工序',['any','inspect','test','pack'],rule?.terminal))+
    routes.map((r,i)=>group(r.id,r.steps.map((s,j)=>
      `<div class="plan-step"><b>${j+1} · ${esc(s.id)}</b>${menu('kind'+i+'-'+j,'行为',['run','first','heat','inspect','test','pack'],s.kind)}
        ${checkbox('remove'+i+'-'+j,'移除',false)}</div>`).join('')+
      menu('copy'+i,'追加工序，沿用配置',ids(r.steps),'','不追加')+field('id'+i,'新工序名称','',false,false))).join('')+
    '<p>修改同时校验所有工艺版本。检验工序必须绑定本产品的规范，修改不影响已发布工单。</p>',
    '校验并应用',d=>{
      const draft=structuredClone(model)
      draft.releaseRules=draft.releaseRules.filter(x=>x.part!==p.id)
      draft.releaseRules.push({part:p.id,test:d.test,terminal:d.terminal})
      for(const [i,r] of draft.recipes.filter(x=>x.part===p.id).entries()){
        const template=r.steps.find(s=>s.id===d['copy'+i])
        r.steps=r.steps.filter((s,j)=>{
          s.kind=d['kind'+i+'-'+j]
          return !d['remove'+i+'-'+j]
        })
        if(template){
          const id=d['id'+i].trim()
          if(!id)return message('请填写新工序名称')
          r.steps.push({...structuredClone(template),id})
        }
      }
      apply(draft)
    },true)
  render()
}

// Personnel, equipment and site exceptions are edited in the same draft
// that is compiled and simulated. Never patch a live dispatch from here.
export function resourceDesign(model,i,modal,apply){
  const a=model.assets[i],org=model.operations[0],exec=model.executions[0]
  const person=org?.people.find(x=>x.resource===a.id)
  const physical=org?.physicalAssets.find(x=>x.equipment===a.id)
  const certificates=org?.certificates.filter(x=>x.person===person?.id)||[]
  const skills=ids(model.pools.filter(p=>p.kind==='skill'))
  const slot=exec?.calibrations.find(c=>c.gauge===a.id)
  const windows=model.shiftOverrides.filter(w=>w.asset===a.id)
  const certFields=person?group('资格与有效期',
    certificates.map((c,i)=>field('from'+i,c.skill+' · 生效 ms',c.validFrom,true)+field('until'+i,c.id+' · 到期 ms',c.validUntil,true)).join('')+
    menu('skill','增加岗位资格',skills,'','不添加')+field('certId','新证书编号','',false,false)+
    field('certStart','生效 ms',0,true)+field('certEnd','截止 ms',certificates[0].validUntil,true)):''
  const duplicate=org?group('按当前能力新增同类资源',
    field('copyId','新资源编号','',false,false)+field('realId',person?'新工号':'新资产号','',false,false)+
    field('identity',person?'新员工姓名':'新设备序列号','',false,false)+
    (person?field('copyCert','新岗位证书编号','',false,false):'')+
    '<p>填写新资源编号后生成新记录。沿用所选班次和能力，人员须提供自己的证书，设备使用独立序列号。</p>'):''
  modal('工厂配置 · '+a.id,
    group('工作位置与日历',menu('place','所在位置',ids(model.places),a.place)+menu('shift','正常班次',ids(model.shifts),a.shift)+
      windows.map((w,i)=>checkbox('remove'+i,(labels[w.mode]||w.mode)+' '+w.start+' – '+w.until+' · 移除',false)).join('')+
      menu('override','临时例外',['open','closed'],'','不添加')+
      field('start','开始 ms','',true,false)+field('until','结束 ms','',true,false)+
      (exec&&physical?field('calibrate','校准有效截止 ms',slot?.until??'',true,false):''))+
    certFields+duplicate,'校验并应用',d=>{
      const draft=structuredClone(model),asset=draft.assets[i],ops=draft.operations[0],execution=draft.executions[0]
      const copy=d.copyId?.trim()
      if(copy&&(!d.realId.trim()||!d.identity.trim()||(person&&!d.copyCert.trim())))return message('请补齐独立的身份和证书信息')
      if(copy&&model.assets.some(x=>x.id===copy))return message('资源编号已存在')
      const next=copy?{...asset,id:copy}:asset
      Object.assign(next,{place:d.place,shift:d.shift})
      if(copy){
        draft.assets.push(next)
        if(person){
          ops.people.push({id:d.realId.trim(),name:d.identity.trim(),resource:copy})
          ops.certificates.push({id:d.copyCert.trim(),person:d.realId.trim(),skill:a.pool,validFrom:+d.certStart,validUntil:+d.certEnd})
        }else ops.physicalAssets.push({id:d.realId.trim(),serial:d.identity.trim(),equipment:copy})
      }else{
        certificates.forEach((c,i)=>Object.assign(ops.certificates.find(x=>x.id===c.id),
          {validFrom:+d['from'+i],validUntil:+d['until'+i]}))
        draft.shiftOverrides=draft.shiftOverrides.filter(w=>w.asset!==a.id)
        draft.shiftOverrides.push(...windows.filter((_,i)=>!d['remove'+i]))
      }
      if(d.skill){
        if(!d.certId.trim())return message('请录入岗位证书编号')
        ops.certificates.push({id:d.certId.trim(),person:copy?d.realId.trim():person.id,skill:d.skill,validFrom:+d.certStart,validUntil:+d.certEnd})
      }
      if(d.override){
        if(!d.start||!d.until)return message('请选择完整的日历例外区间')
        draft.shiftOverrides.push({asset:next.id,mode:d.override,start:+d.start,until:+d.until})
      }
      if(execution&&physical){
        execution.calibrations=execution.calibrations.filter(c=>c.gauge!==next.id)
        if(d.calibrate)execution.calibrations.push({gauge:next.id,until:+d.calibrate})
      }
      apply(draft)
    },true)
}

export function qualityDesign(model,modal,apply){
  const exec=model.executions[0]
  const steps=model.recipes.flatMap(r=>r.steps.filter(s=>s.controls[0]&&s.controls[0].standard!=='-')
    .map(s=>({part:r.part,recipe:r.id,step:s.id,control:s.controls[0]})))
  const station=x=>[x.part,x.recipe==='-'?'全部路线（含新增）':x.recipe,x.step].join(' / ')
  const choices=steps.map((x,i)=>`${i+1}. ${station(x)}`)
  const sections=exec.standards.map((s,i)=>group(s.id+' · '+s.unit+' · v'+s.revision,
    field('min'+i,'下限',s.lower,true)+field('max'+i,'上限',s.upper,true)+
    field('revision'+i,'规范版本',s.revision,true)+menu('gauge'+i,'量具 / 试验台',model.assets.filter(a=>model.pools.some(p=>p.id===a.pool&&p.kind==='machine')).map(a=>a.id),s.gauge)+
    `<p>适用工序 · ${exec.scopes.filter(x=>x.standard===s.id).map(x=>esc(station(x))).join('、')||'未指定'}</p>`))
  modal('质量设计 · 检验规范',sections.join('')+group('新增检验特性',
    menu('scope','适用工序',choices,'','不新增')+
    field('characteristic','新特性编号','',false,false)+field('unit','单位','',false,false)+field('lo','下限',0,true)+field('hi','上限',0,true)+
    '<p>新特性沿用该工序的量测工位。添加后可在工序中把它选为主检验或同时检验。</p>'),
    '校验并应用',d=>{
      const draft=structuredClone(model),config=draft.executions[0]
      for(const [i,s] of config.standards.entries()){
        const changed=s.lower!==+d['min'+i]||s.upper!==+d['max'+i]||s.gauge!==d['gauge'+i]
        Object.assign(s,{lower:+d['min'+i],upper:+d['max'+i],gauge:d['gauge'+i],
          revision:Math.max(s.revision+(changed?1:0),+d['revision'+i])})
      }
      if(d.scope){
        if(!d.characteristic.trim()||!d.unit.trim())return message('请填写特性编号和单位')
        const target=steps[choices.indexOf(d.scope)]
        if(!target)return message('请重新选择适用工序')
        const std=config.standards.find(x=>x.id===target.control.standard)
        const id=d.characteristic.trim()
        config.standards.push({id,type:std.type,gauge:std.gauge,unit:d.unit.trim(),lower:+d.lo,upper:+d.hi,revision:1,files:[]})
        config.scopes.push({part:target.part,recipe:target.recipe,step:target.step,standard:id})
      }
      apply(draft)
    },true)
}
