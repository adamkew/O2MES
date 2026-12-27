import {action,btn,choice,esc,head,icon,note,props,rawEvent,row,show,stamp,table,unique,racks,materials,exercise} from './shared.js'
import {portrait} from '../c2-b/drawing.js'

const tabs={all:'库存查询',issued:'备料配送',consumed:'生产实耗',received:'入库记录'}
const label=x=>({issued:'领料',received:'入库',consumed:'实耗'})[x.action]
const quantity=x=>`${x.qty} ${x.unit}`
const part=x=>materials[x.part].label
const target=x=>x.action==='received'?(materials[x.part].kind==='finish'?'成品':'自制件'):x.wip
export const serials=(a,x)=>x.action==='received'?a.events.filter(({event:e})=>e[0]==='serialized'&&e[2]===x.lot&&e[3]===a.job.id):[]
export const stockRecord=(a,id)=>a.job.material_actuals.find(x=>x.seq===id)||a.issues.find(x=>x.seq===id)
const matches=(a,x,term)=>[x.part,part(x),x.lot,x.wip,x.step,x.bin,'#'+x.seq,x.token&&'#'+x.token,...serials(a,x).map(y=>y.event[1])].some(v=>v&&v.toLowerCase().includes(term.toLowerCase()))
function bins(s,items){
  const all=choice('stockBin','',`${icon('Warehouse')}<span>全部库位<small>${items.length} 笔</small></span>`,s.stockBin,'bin')
  return `<div class="bins" aria-label="按凭据库位筛选">${all}${racks.map(r=>choice('stockBin',r.bin,`${portrait(r)}<span>${r.bin}<small>${items.filter(x=>x.bin===r.bin).length} 笔</small></span>`,s.stockBin,'bin')).join('')}</div>`
}
function register(s,items,hasIssues){
  const tab=s.stockTab
  const tail={all:['凭据','库位'],consumed:['派工 / 工序','用料批'],received:['类别','库位'],issued:['用料批','时间']}[tab]
  const lines=items.map(x=>{
    const last={all:[label(x),x.bin],consumed:[`#${x.token}　${x.step}`,x.wip],received:[target(x),x.bin],issued:[x.wip,stamp(x.time_ms)]}[tab]
    const first=choice('movement',x.seq,`#${x.seq}　${part(x)}`,s.move,'entry')
    return row([first,x.part,x.lot,...last,quantity(x)],x.seq===s.move)
  })
  if(!items.length&&tab==='issued')return note(hasIssues?'没有匹配的领料凭据。请清空查询。':'本单未提供领料凭据。')
  return items.length?table(['记录 / 物料','物料编码',tab==='received'?'入库批':'物料批',...tail,'数量'],lines,'register'):note('没有匹配的凭据。请更换库位或清空筛选。')
}
export function stockDesk(s,a,x){
  const tab=s.stockTab,kit=tab==='issued'
  const entries=kit?a.issues:a.job.material_actuals.filter(y=>tab==='all'||y.action===tab)
  const filtered=entries.filter(y=>matches(a,y,s.stockQuery))
  const items=filtered.filter(y=>kit||!s.stockBin||s.stockBin===y.bin)
  const nav=Object.entries(tabs).map(([k,v])=>choice('stockTab',k,v,tab)).join('')
  const intro=kit?`<div class="kit-info"><span>本单未提供备料和送达回执，领料不代表已送达。</span>${action('kitExample','配送输入示例','BookOpen','link')}</div>`:bins(s,filtered)
  const form=`<form id="find" class="actions"><input name="query" value="${esc(s.stockQuery)}" aria-label="查找物料凭据" placeholder="${kit?'物料、原批或用料批':'物料、批次、库位或序列号'}"><button class="sub">查找</button>${btn('stockClear','','清空','link')}</form>`
  const caption={all:'实耗及入库',issued:'领料记录',consumed:'生产实耗',received:'入库记录'}[tab]
  const retained=x&&!items.includes(x)?`<span>筛选外保留：${label(x)} #${x.seq}　${x.lot}</span>${btn('stockLocate',x.seq,'定位原记录','link')}`:''
  const foot=retained||({all:'按库位统计凭据笔数，不代表现存量或可用量。',issued:'选择领料记录，按来源批核对同批实耗。',received:'按入库批查序列号。入库记录不代表仓管已实点接收。',consumed:'按物料原批和实际用料批核对，可由派工查看作业。'})[tab]
  return `<section class="ledger stock" data-stock="${tab}"><div class="ledger-tabs">${nav}<small>${a.job.id} · 只读</small></div>${intro}<div class="line stock-filter"><b>${caption}　${items.length} 笔</b>${form}</div>${register(s,items,a.issues.length)}<div class="stock-foot">${foot}</div></section>`
}
export function stockContext(a,x){
  const items=a.job.material_actuals
  if(!x)return head('制造上下文','<small>档案期末</small>',2)+props([['工单',a.job.id],['本单物料',unique(items.map(y=>y.part)).length+' 种'],['实耗',items.filter(y=>y.action==='consumed').length+' 笔'],['入库',items.filter(y=>y.action==='received').length+' 笔'],['现存 / 可用','未提供']])+note('选择一笔凭据核对物料批次。货架为模型示意，不表示实际占用。')
  const rack=racks.find(r=>r.bin===x.bin),ids=serials(a,x)
  const image=rack?`<div class="blueprint">${portrait(rack)}<small>${x.path.join(' / ')} · 示意</small></div>`:''
  return head('制造上下文','<small>试制档案</small>',2)+image+head(part(x),`<small>${label(x)} #${x.seq}</small>`,2)+props([['物料编码',x.part],['工单',a.job.id],['库位',x.bin||'领料凭据未列明'],[x.action==='received'?'入库批':'来源批',x.lot],x.wip&&['用料批',x.wip],['凭据数量',quantity(x)],['记录时间',stamp(x.time_ms)],x.token&&['派工 #'+x.token,x.step],ids.length&&['同批序列号',ids.length+' 个']])+action('stockSheet','核对原始凭据','FileCode2','sub',x.seq)
}
export function batchHistory(a,x){
  const family=[...a.job.material_actuals,...a.issues].filter(y=>y.part===x.part&&y.lot===x.lot).sort((u,v)=>u.seq-v.seq)
  const history=family.map(y=>choice('stockRelated',y.seq,`<b>${label(y)} #${y.seq}</b><span>${quantity(y)}</span><small>${y.wip?'用料批 '+y.wip:y.bin}</small>`,x.seq,'stock-event')).join('')
  const ids=serials(a,x)
  const serialList=ids.length?`<details class="serial-list"><summary>同批序列号 · ${ids.length} 个</summary><div>${ids.map(y=>btn('evidence',y.seq,y.event[1],'link')).join('')}</div></details>`:''
  const reason=x.action==='received'?'入库未直接关联派工，不据此推断仓管实收。':'领料未直接关联派工，不能据此认定已送达。'
  return `<section class="batch-history">${head(`批次履历　${x.lot}`,`<small>${x.part}　${a.job.id}</small>`,2)}<div class="stock-events" data-scroll="stockLot" aria-label="同物料批的领料、实耗与入库记录">${history}</div>${serialList}${x.token?'':note(reason)}</section>`
}
export function stockDialog(a,go,id){
  if(go==='kitExample'){
    const names={'prepare-kit':'备料','deliver-input':'配送','return-input':'退料','exchange-input':'换料'}
    const lines=exercise.map(x=>{
      const change=x.verb==='exchange-input'?` → ${x.target}`:''
      const detail=x.verb==='return-input'?x.target:x.reason||''
      return row([`${names[x.verb]} ${x.ref}<small>${x.time} ms</small>`,`${x.lot}<small>${x.step}</small>`,x.prior||'—',x.source?`${x.source}　${quantity(x)}${change}<small>${x.verb==='deliver-input'?x.target:detail}</small>`:'按工序要求'])
    })
    show('备料与配送 · 独立输入示例',note('无锡阀套 WX-1 的试验输入，未运行。编号是请求中的引用，不是本单回执。','warn')+table(['请求','用料批','前置','来源批与数量 / 交接点'],lines)+note('来源：examples/business/kitting-trial.scm。仅列备料、配送、退料与换料请求，不表示执行结果。'))
  }else{
    const x=stockRecord(a,+id)
    show(`${label(x)}凭据 #${x.seq}`,props([['物料',`${part(x)} / ${x.part}`],['工单',a.job.id],['物料批',x.lot],x.wip&&['用料批',x.wip],['数量',quantity(x)],x.bin&&['位置',x.path.join(' / ')],x.token&&['派工',`#${x.token}　${x.step}`]])+rawEvent(a.events[x.seq-1]))
  }
  return 'modal'
}
