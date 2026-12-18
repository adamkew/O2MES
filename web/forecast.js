import {$,esc} from './ui.js'
import {api,scene,workspace} from './projects.js'

const ms=n=>n===false?'样本不足':Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2})+' ms'
const duration=n=>n>=60000?Math.floor(n/60000)+' 分 '+Number(((n%60000)/1000).toFixed(3))+' 秒':ms(n)
const row=(label,value)=>`<tr><th>${label}</th><td>${value}</td></tr>`
function report(x){
  const c=x.calibration
  const longest=Math.max(x.baseline.elapsed_ms,x.candidate.elapsed_ms,1)
  const line=(label,v)=>`<tr><th>${label}</th><td>${v.fulfilled?'已完成':'未完成'}</td><td>${duration(v.elapsed_ms)}<meter value="${v.elapsed_ms}" max="${longest}"></meter></td>
    <td>${v.added}</td><td>${v.open}</td><td>${v.events}</td></tr>`
  const gain=x.gain_ms
  return `<table><thead><tr><th>方案</th><th>需求</th><th>推演时长</th><th>新增成品</th><th>在制批</th><th>新增事件</th></tr></thead>
    <tbody>${line('基准',x.baseline)}${line('候选',x.candidate)}</tbody></table>
    <p><b>${gain===false?'需求不同或有未完成订单，暂不比较耗时':gain===0?'两个方案耗时相同':(gain>0?'候选提前 ':'候选延后 ')+duration(Math.abs(gain))}</b></p>
    <details><summary>历史校准 · 训练 ${c.train} 次，留出验证 ${c.holdout} 次</summary>
    <table>${row('标称平均绝对误差',ms(c.baseline_mae_ms))}${row('校准后平均绝对误差',ms(c.mae_ms))}</table></details>`
}
export async function forecast(modal,fail){
  const state=await api('/api/live',{query:'status'})
  if(!state.ok)return fail(state.error)
  const initial=state.seq?'(scenario)':scene().scenario
  const input=(key,label)=>`<label>${label}<textarea spellcheck="false" name="${key}" rows="7" required>${esc(initial)}</textarea></label>`
  modal('在线推演 · R'+state.revision+' / #'+state.seq,`
    <p>从当前生产日志派生两个独立分支。在制 ${state.wip.length} 批，累计成品序列号 ${state.serial} 个。输入相对毫秒数，推演不会写入现场日志或下发指令。</p>
    ${state.seq?'':`<label>载入两边的起始场景<select id="forecast-scene">
      ${workspace().cases.map(c=>`<option value="${esc(c.id)}" ${c.id===scene().id?'selected':''}>${esc(c.title)}</option>`).join('')}</select></label>`}
    <div class="forecast-inputs">${input('scenario','基准场景')}${input('candidate','候选场景')}</div>
    <p>${state.seq?'仅追加后续的来料、检验或故障事件，避免重复下单。没有实测值的检验将保持待检。':'已载入项目当前场景。修改候选的到料时间或数量后比较结果。'}</p>
    <label><select name="calibrated"><option value="no">按模型标称工时</option><option value="yes">用历史完成记录校准</option></select></label>
    <div id="forecast-report" aria-live="polite"></div>`,'对比方案',async d=>{
      const reportArea=$('forecast-report')
      const btn=$('modal-form').querySelector('[type=submit]')
      btn.disabled=true
      const submitted=JSON.stringify([...new FormData($('modal-form'))])
      $('problem').textContent=''
      reportArea.textContent='正在重放现场并推演两个方案…'
      const result=await api('/api/forecast',{...d,expected:state.revision,seq:state.seq,calibrated:d.calibrated==='yes'})
      if(!reportArea.isConnected)return
      btn.disabled=false
      if(JSON.stringify([...new FormData($('modal-form'))])!==submitted)return
      if(!result.ok){reportArea.textContent='';return fail(result.error)}
      reportArea.innerHTML=report(result)
      reportArea.scrollIntoView({block:'nearest'})
    },true)
  const form=$('modal-form')
  // Keep old predictions from appearing to describe changed inputs.
  form.oninput=()=>{ $('forecast-report').replaceChildren(); $('problem').textContent='' }
  if($('forecast-scene'))$('forecast-scene').onchange=e=>{
    const text=workspace().cases.find(c=>c.id===e.target.value).scenario
    for(const k of ['scenario','candidate'])form.elements.namedItem(k).value=text
  }
}
