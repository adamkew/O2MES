// Offline evidence viewer. Use only the local Chrome captures and the
// successful Swish traces from the ten acceptance stages.
import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
const dir='test-results/ux/'
const files=await readdir(dir)
const read=async file=>JSON.parse(await readFile(dir+file,'utf8'))
const inventory=await read('inventory.json')
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const title=['入口与动作盘点','来源与演练隔离','导航与岗位切换','操作风险与回执','工序编辑与生产基线','投放与跨岗位交接','回执到期与现场核实','仿真、存档与三维观察','交付与异常看板','丢失回执与追溯恢复']
const notes=(await readFile('docs/ux.md','utf8')).split('\n').filter(x=>/^\| \d+ \| UX/.test(x)).map(row=>row.split('|').slice(1,4).map(x=>x.trim()))
assert.equal(notes.length,17)
assert.equal(inventory.length,22)
const label=id=>id==='factory'?'精密厂':id==='smt'?'SMT 厂':'隔离项目 '+id.slice(0,8)
const subt={archive:'生产归档',trace:'追溯恢复',edited:'编辑保留',period:'双时点',offline:'断线',expired:'回执到期',quality:'轴套质检'}
const stages=[]
for(const [i,name] of title.entries()){
  const {stage,passed,trace}=await read('ux'+i+'.json')
  assert.ok(stage===i&&passed&&trace.some(x=>x.id==='factory')&&trace.some(x=>x.id==='smt'))
  const pictures=[]
  for(const f of files.filter(x=>x.startsWith('ux'+i+'-')&&x.endsWith('.png')&&!x.includes('failure')).sort()){
    const [id,type]=f.slice(4,-4).split('-')
    const title=[subt[id]||label(id),subt[type]||type].filter(Boolean).join(' · ')
    const data=await readFile(dir+f)
    pictures.push({title,src:'data:image/png;base64,'+data.toString('base64')})
  }
  assert.ok(pictures.length>=2)
  stages.push({name,trace,pictures})
}
const count=stages.reduce((n,s)=>n+s.pictures.length,0)
const ids=stages.map((_,i)=>i)
const summaries=stages.map(({trace,pictures},i)=>{
  const matches=notes.filter(r=>r[1].split('、').includes('UX'+i))
  const rows=trace.map(t=>`<tr><td>${esc(label(t.id))}</td><td>R${t.revision}</td><td>#${t.seq}</td><td>${t.jobs?.length??'—'}</td><td>${t.wip}</td><td><code>${esc(t.digest||'—')}</code></td></tr>`).join('')
  const captions=pictures.map((p,j)=>`<button role="tab" aria-selected="${!j}" data-index="${j}">${esc(p.title)}</button>`).join('')
  const images=pictures.map((p,j)=>`<a href="#" class="photo" ${j?'hidden':''}><img loading="lazy" alt="${esc(p.title)}" src="${p.src}"></a>`).join('')
  return `<section id="ux${i}" ${i?'hidden':''}>
  <div class="line"><h2>UX${i}　${title[i]}</h2><strong>通过</strong></div>
  ${matches.map(([n,,desc])=>'<p><b>'+n.padStart(2,'0')+'</b> '+esc(desc)+'</p>').join('')||'<p>共盘点 22 个视图。切换产品和岗位没有写入生产事件或仿真存档。</p>'}
  <div role="tablist" aria-label="证据截图">${captions}</div>${images}
  <h3>按读取顺序核对后台快照</h3><div class="table"><table><thead><tr><th>项目</th><th>发布</th><th>事件</th><th>工单</th><th>在制批</th><th>模型清单摘要</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`
})
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>O2MES · 操作与业务状态验收</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6fa;color:#142741;font:15px/1.65 system-ui,"PingFang SC",sans-serif}
header{background:#142e50;color:white;padding:28px max(4vw,calc((100vw - 1360px)/2))}
h1,h2,h3,p{margin:0}h1{font-size:clamp(23px,3vw,32px)}header small{letter-spacing:2px;color:#9fe0ce}header p{color:#c4d6ec}
main{max-width:1430px;margin:22px auto;display:grid;grid-template-columns:228px minmax(0,1fr);gap:20px;padding:0 3vw}
nav{display:flex;flex-direction:column;align-self:start;position:sticky;top:12px}
button,a{font:inherit;cursor:pointer;border:0;border-radius:7px;color:#36506b;text-decoration:none;background:transparent;padding:10px}
button[aria-selected=true],nav a[aria-current=true]{color:#154ba8;background:#dfebff;font-weight:650}a:hover,button:hover{background:#e6eefb}
nav b{margin-right:10px;font:600 13px ui-monospace,monospace}section{padding:24px;background:white;border-radius:12px;border:1px solid #dce5ef;min-width:0}
.line{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}strong{background:#e0f6ef;color:#12674e;padding:4px 12px;border-radius:20px}
section p{margin:5px 0;color:#405571}section p b{padding-right:8px;color:#1f5ea7}
[role=tablist]{display:flex;gap:4px;flex-wrap:wrap;margin:20px 0 10px}button{padding:6px 12px}
.photo{display:block;padding:0;cursor:zoom-in}img{display:block;width:100%;border:1px solid #cad6e6;border-radius:7px}
[hidden]{display:none!important}h3{margin:18px 0 6px}.table{overflow:auto}table{width:100%;border-collapse:collapse;text-align:left;white-space:nowrap;font-size:14px}
td,th{padding:7px 12px;border-bottom:1px solid #e1e7ee}th{background:#f4f7fa}footer{padding:0 4vw 24px;color:#5a6c82;text-align:center;font-size:13px}
dialog{max-width:98vw;max-height:98vh;border:0;border-radius:7px;padding:0;cursor:zoom-out}dialog::backdrop{background:#102238cc}
@media(max-width:870px){main{grid-template-columns:1fr;margin:12px 0;gap:10px}nav{position:static;flex-direction:row;overflow:auto;white-space:nowrap}section{padding:12px}h2{font-size:19px}}
</style>
<header><small>O2MES　/　MOM　·　浏览器验收</small><h1>操作与业务状态核对</h1><p>2 家参考工厂　·　10 个阶段　·　17 项问题　·　${count} 张浏览器截图</p></header>
<main><nav aria-label="验收阶段">${ids.map(i=>'<a href="#ux'+i+'"><b>UX'+i+'</b>'+title[i]+'</a>').join('')}</nav>
${summaries.join('')}</main>
<footer>各阶段使用独立的本机 SQLite 测试数据。表格为生产日志截面，仿真事件另行显示。未连接真实工厂设备。</footer>
<dialog aria-label="放大截图"><img alt="截图详情"></dialog>
<script>
function show(){
 const id=/^#ux[0-9]$/.test(location.hash)?location.hash:'#ux0'
 for(const s of document.querySelectorAll('section'))s.hidden='#'+s.id!==id
 for(const a of document.querySelectorAll('nav a'))a.setAttribute('aria-current',String(a.hash===id))
 window.scrollTo(0,0)
}
addEventListener('hashchange',show)
show()
const dialog=document.querySelector('dialog')
dialog.onclick=()=>dialog.close()
document.onclick=e=>{
 const a=e.target.closest('.photo')
 if(a){e.preventDefault();dialog.querySelector('img').src=a.querySelector('img').src;dialog.showModal()}
 const b=e.target.closest('button[data-index]')
 if(b){
 const s=b.closest('section')
 s.querySelectorAll('[role=tab]').forEach(x=>x.setAttribute('aria-selected',String(x===b)))
 s.querySelectorAll('.photo').forEach((x,i)=>x.hidden=i!==Number(b.dataset.index))
 }
}
</script></html>`
await writeFile(dir+'index.html',html)
console.log('UX0–UX9 · '+count+' screenshots · '+dir+'index.html')
