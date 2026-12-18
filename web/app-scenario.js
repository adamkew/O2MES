import {esc} from './ui.js'
import {trialArgument} from './trial-fields.js'

// The editor never evaluates source. Parsed rows retain their wire types;
// new manufacturing actions take their inputs from the site's model.
export function scenarioTimeline(box,{steps,model,apps,components,append,replace,fail}){
  if(!steps){box.textContent='正在手工编辑场景。恢复原场景或试制通过后可继续使用时间线。';return}
  const menu=(items,selected)=>items.map((v,i)=>`<option value="${i}" ${i===selected?'selected':''}>${esc(v)}</option>`).join('')
  const input=(label,value='',numeric=false,locked=false)=>`<label>${esc(label)}<input ${numeric?'type="number" step="1"':'maxlength="100"'} ${locked?'readonly':''} value="${esc(value)}"></label>`
  const field=(label,numeric=false)=>({label,numeric})
  const fixed=(label,value)=>({label,value,locked:true})
  const job=field('工单号'),step=field('工序'),n=field('数量',true)
  const commands=[
    {label:'投放工单',verb:'order',args:[job,field('成品编码'),n,field('优先级',true),field('交期 ms',true)]},
    {label:'检验试制读数',verb:'samples',args:[field('特性'),field('试制值',true),field('单位')]},
    ...['begin-work','finish-work'].map((cmd,i)=>({label:i?'工序完工':'工序开工',verb:'for-run',args:[job,step,fixed('动作',cmd)]})),
    ...components.filter(c=>['operation','standard'].includes(c.kind)).map(c=>{
      const a=model.actions.find(x=>x.id===c.action&&x.revision===c.revision)
      if(!a)return null
      const captions=model.recipes.find(r=>r.id===c.recipe)?.steps.find(s=>s.id===c.step)?.stationStandards?.[0]?.panels.find(p=>p.id===c.action)?.captions||[]
      return {verb:'for-run',label:`${c.recipe} / ${c.step} / ${c.action} v${c.revision}`,
        args:[job,fixed('工序',c.step),fixed('命令','invoke-operation'),fixed('动作',c.action),field('执行资源'),
          ...a.inputs.map(f=>field(captions.find(x=>x.id===f.id)?.label||f.label,f.type==='positive'))]}
    }).filter(Boolean)
  ]
  const describe=s=>s.verb==='app-step'?`${s.args[0]} · ${s.args[2]} · ${s.args[4]} / ${s.args[7]}`:
    s.verb==='for-run'?`${s.args[0]} · ${s.args[1]} / ${s.args[2]==='invoke-operation'?s.args[3]:s.args[2]}`:
    ({order:'投放工单',samples:'检验试制读数',restart:'重启检查'})[s.verb]||s.verb
  box.innerHTML=`<h3>场景时间线 · ${steps.length} 步</h3><select aria-label="选择场景步骤" data-sequence>${menu(steps.map(s=>`${s.time} ms · ${describe(s)}`),steps.length-1)}<option value="add">＋ 新增制造步骤</option></select><div data-step-editor></div>`
  const selector=box.querySelector('[data-sequence]'),editor=box.querySelector('[data-step-editor]')
  function draw(choice=0){
    const index=+selector.value,s=steps[index],cmd=commands[choice]
    let args
    if(s){
      const a=s.verb==='app-step'&&apps.find(a=>a.id===s.args[0])
      const t=a&&a.tasks.find(t=>t.id===a.edges.find(e=>e.id===s.args[4])?.task)
      const columns=a&&a.objects[0].fields.filter(f=>f.scope==='line')
      const extra=t&&(s.args[3]==='-'?['工单号','明细行数',...a.objects[0].fields.filter(f=>f.scope==='header').map(f=>f.label),
        ...Array.from({length:Math.min(32,Math.max(0,Number(s.args[10])||0))},(_,i)=>columns.map(f=>`明细 ${i+1} · ${f.label}`)).flat()]:t.entries.map(f=>f.label))
      const action=s.verb==='for-run'&&s.args[2]==='invoke-operation'&&model.actions.find(x=>x.id===s.args[3])
      args=s.args.map((value,i)=>({value,label:extra?.[i-9]||(action&&(i===3?'动作':i===4?'执行资源':action.inputs[i-5]?.label))||trialArgument(s,i),
        numeric:typeof value==='number',locked:s.verb==='app-step'&&[0,1,4,6,10].includes(i)&&!(i===10&&s.args[3]!=='-')||s.verb==='for-run'&&(i===2||i===3&&action)}))
    }else args=cmd.args
    editor.innerHTML=(s?'':`<label>制造步骤<select data-new-step>${menu(commands.map(c=>c.label),choice)}</select></label>`)+
      `<div class="ba-fields">${input('时刻 ms',s?s.time:(steps.at(-1)?.time||0)+1,true)}${args.map(x=>input(x.label,x.value,x.numeric,x.locked)).join('')}</div>`+
      `<button type="button" class="btn" data-step-apply>${s?'更新此步':'加入时间线'}</button> `+
      (s?'<button type="button" class="btn" data-step-drop>移除此步</button>':'')
    if(s)editor.querySelector('[data-step-drop]').onclick=()=>replace(index,null)
    else editor.querySelector('[data-new-step]').onchange=e=>draw(+e.target.value)
    editor.querySelector('[data-step-apply]').onclick=()=>{
      const [time,...vs]=[...editor.querySelectorAll('input')].map(e=>e.type==='number'?e.valueAsNumber:e.value.trim())
      if(!Number.isSafeInteger(time)||time<0||vs.some(v=>typeof v==='number'?!Number.isSafeInteger(v):!v))return fail('请输入有效时刻，并完整填写试制参数。')
      if(s)replace(index,{...s,time,args:vs});else append(cmd.verb,vs,time)
    }
  }
  selector.onchange=()=>draw();draw()
}
