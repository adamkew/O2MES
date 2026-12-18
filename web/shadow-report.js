import {esc} from './ui.js'
import './shadow.css'

const title = {
  synthetic:'Synthetic Fab Simulator', pyscfab:'PySCFabSim',
  machining:'SimFactory · 机加工', industrial:'Swish Industrial'
}
const sourceTitle=r=>title[r.source]||r.source
const labels = {
  'machine-mismatch':'未回到原机','wait-exceeded':'等待期限超限','invalid-return':'缺少有效返工依据',
  'activity-rejected':'占用、访问或搬运不符',
  'explicit-skip':'有跳步记录', 'possible-sampling':'可能抽检跳步', 'initial-wip':'期初在制品',
  'route-gap':'路线不连续', 'unpaired-finish':'缺少对应开工', 'tool-or-step':'工序或设备族不符',
  'member-without-transport':'缺少搬运证据', 'incomplete-batch':'批次到位证据不完整',
  'invalid-entry':'接管信息不符','invalid-skip':'跳步证据不符','batch-member':'批成员不符',
  'invalid-load':'装载不符','invalid-batch':'组合批不兼容','rework-limit':'超出返工上限',
  'unverified-unload':'卸货证据不符', unmapped:'未映射事件'
}
const num = n => Number(n || 0).toLocaleString('zh-CN')
const metric = (label, value) => `<div><small>${label}</small><b>${value}</b></div>`
function detail(r) {
  const c = r.counts
  const gap = Object.entries(r.issues)
  const metrics = [metric('原始观测',num(r.observations))]
  let note
  if (r.routes.length) {
    metrics.push(metric('在制 LOT',num(r.wip)),
      metric('设备族匹配 / 开工',`${num(c['route-match'])} / ${num(c.start)}`),
      metric('内核推进 / 配对完成',`${num(c.native)} / ${num(c.paired)}`))
    if(r.projection>=4){
      for(const [label,match,bad,unknown] of [['等待期限','wait-met','wait-exceeded','wait-unknown'],['专机继承','machine-match','machine-mismatch','machine-unknown']]){
        const checked=(c[match]||0)+(c[bad]||0)
        metrics.push(metric(label+' · 符合 / 可核对',checked?num(c[match])+' / '+num(checked):'无完整履历'),
          metric(label+' · 缺上游凭据',num(c[unknown])))
      }
      if(c['released-after-finish'])metrics.push(metric('完工后设备释放',num(c['released-after-finish'])))
    }
    if (r.projection>=2) {
      metrics.push(metric('组批通过 / 声明',`${num(c['native-batch'])} / ${num(c.batch)}`),
        metric('整批完成 / 仍开放',`${num(c['batch-closed'])} / ${num(r.open_groups)}`),
        metric('选做执行 / 有据跳过',`${num(c['optional-run'])} / ${num(c['optional-skipped'])}`),
        metric('期初接管 / 中途接入',`${num(c['adopted-wip'])} / ${num(c['mid-route'])}`))
      note = `${num(c['mixed-batch'])} 批跨工艺路线，${num(c['native-rework'])} 次返工，${num(c['native-exit'])} 个 LOT 完整出站。${
        r.source==='synthetic' ? `已核对 ${num(c['verified-move'])} 次搬运、${num(c['verified-batch'])} 次整批到位。`
        : '完成依据为实际放行，可能含搬运时间。'}内核推进只统计配对后通过工艺校验的完成记录。`
    } else note = `每个 LOT 单独对照顺序路线，首次偏离后保留观测并停止该 LOT 的内核推进。${
      r.source==='synthetic' ? `已核对 ${num(c['verified-move'])} 次搬运、${num(c['verified-batch'])} 次整批到位。`
      : '以 LOT 实际放行回调作为完成依据，可能含搬运时间。'}`
  } else if(r.source==='machining') {
    metrics.push(metric('序列号',num(c.serials)),metric('返修事件',num(r.events.rework)),metric('返修后入库',num(c['rework-stored'])))
    if(r.activity) metrics.push(metric('确认到料后开工',num(c['inbound-start'])),metric('已交接件次',num(r.activity.delivered_members)))
    note='按序列号追踪铸造、加工、检验及入库。工序访问统计覆盖机加工段。'
  } else note=esc(JSON.stringify(r.point))
  if(r.activity){
    const a=r.activity, pair=(x,y)=>`${num(x)} / ${num(y)}`
    metrics.push(metric('占用 / 已释放',pair(a.claims,a.releases)),metric('当前占用 / 峰值',pair(a.occupied,a.peak)),
      metric('访问完成 / 开始',pair(a.closed,a.opened)),metric('仍在访问',num(a.visiting)))
    if(a.loads) metrics.push(metric('已卸 / 已装车次',pair(a.deliveries,a.loads)),metric('在途件批',num(a.in_transit)))
    if(a.units) metrics.push(metric('逐件加工完成',num(a.units)))
    if(c['released-before-finish'])metrics.push(metric('放行前设备已释放',num(c['released-before-finish'])))
    note+=' 占用含搬运设备，组批共用一次设备占用，每个成员分别记录访问。'
  }
  return `<div class="shadow-stats">${metrics.join('')}</div>
    <p>${note}</p>
    <section class="shadow-source">
      ${r.routes.map(([sku,n])=>`<span>${esc(sku)} · ${num(n)} 步</span>`).join('')}
      <span>末条源时间 ${esc(r.time_us)} µs</span><span>${esc(r.last)}</span>
    </section>
    <div class="shadow-gaps"><b>对照差异</b>
      ${gap.length?gap.map(([k,v])=>`<span>${esc(labels[k]||k)} × ${num(v)}</span>`).join(''):'<small>未记录差异</small>'}
    </div>
    ${r.samples.length?`<table><thead><tr><th>源序号</th><th>类型</th><th>对象与证据 · 前 10 条</th></tr></thead>
      <tbody>${r.samples.map(([n,k,s])=>`<tr><td>${num(n)}</td><td>${esc(labels[k]||k)}</td><td>${esc(s)}</td></tr>`).join('')}</tbody></table>`:''}
    <details><summary>源事件分布 · ${Object.keys(r.events).length} 类</summary>
      <div class="shadow-types">${Object.entries(r.events).sort((a,b)=>b[1]-a[1])
        .map(([k,v])=>`<div>${esc(k)}<b>${num(v)}</b></div>`).join('')}</div></details>`
}

export {detail,sourceTitle,labels,num,metric}
