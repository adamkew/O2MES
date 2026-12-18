// A standalone, read-only record. All images are actual Studio captures.
// The embedded evidence and screenshots can be opened without a running site.
import {cellReport} from './cell/report.mjs'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

export async function writeWalkthrough(dir){
  const evidence=JSON.parse(await readFile(join(dir,'evidence.json'),'utf8'))
  const {shots,job,manifest,revision,result,plant}=evidence
  const images=await Promise.all(shots.map(async s=>{
    if(!/^\d+\.png$/.test(s.image))throw Error('Unexpected screenshot name')
    return 'data:image/png;base64,'+await readFile(join(dir,s.image),'base64')
  }))
  const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const name={studio:'Studio',runtime:'Runtime',operations:'Operations'}
  const index=n=>String(n+1).padStart(2,'0')
  const links=shots.map((s,i)=>`<button data-step="${i}"><span>${index(i)}</span><div><small>${name[s.product]}</small>${esc(s.title)}</div></button>`).join('')
  const rows=result.events.map(e=>`<tr><td>${e.seq}</td><td>+${((e.time_ms-result.events[0].time_ms)/1000).toFixed(3)} s</td><td>${esc(e.event[0])}</td><td>${esc(e.event.slice(1).filter(x=>x!==''&&x!==false).join(' · '))}</td></tr>`).join('')
  const json=x=>JSON.stringify(x).replaceAll('<','\\u003c')
  const html=`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>O2MES · ${esc(job)} 工单回放</title>
<style>
*{box-sizing:border-box}body{font:15px/1.5 system-ui,"PingFang SC",sans-serif;background:#f4f7fc;color:#132743;margin:0}
body,main,aside,.walk{min-height:0}header,footer,nav,.actions{display:flex;align-items:center;gap:12px}
header{background:#102644;color:white;padding:13px 24px;justify-content:space-between}header b{letter-spacing:1px}header small{color:#b1c9e6}
button{cursor:pointer;border:1px solid #d3ddeb;border-radius:8px;background:white;padding:8px 15px;color:#164999;font:inherit}
button:hover{background:#e9f1ff}button:disabled{opacity:.45;cursor:default}button.primary{background:#1953c7;color:white;border-color:#1953c7}
main{display:grid;grid-template-columns:260px 1fr;height:calc(100dvh - 67px)}aside{background:white;padding:13px 11px;overflow:auto;border-right:1px solid #dae4f3}
aside button{display:flex;gap:15px;align-items:center;width:100%;border:0;text-align:left;color:#213957;padding:9px 13px;font-size:14px;margin-bottom:3px}
aside span,aside small{color:#647a98;font-variant-numeric:tabular-nums}aside small{display:block;font-size:11px}
aside button[aria-current=true]{background:#e6efff;color:#164cb8;font-weight:600}aside button[aria-current=true] span{color:#164cb8}
.walk{display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:12px;padding:18px 25px 15px;min-width:0}
h1{font-size:clamp(18px,2vw,25px);margin:0}p{margin:5px 0 0;color:#486283}
figure{display:grid;place-items:center;background:#e7edf6;margin:0;min-height:0;min-width:0;border-radius:10px;overflow:hidden;box-shadow:0 1px 8px #1a36551c}
img{width:100%;height:100%;object-fit:contain;min-width:0;min-height:0;cursor:zoom-in}footer{justify-content:space-between}
small{font-size:13px}nav{justify-content:flex-end}dialog{height:90dvh;width:min(970px,95vw);padding:20px;border:none;border-radius:10px;color:inherit}dialog::backdrop{background:#0a214877}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{padding:8px;text-align:left;border-bottom:1px solid #dfebfa}td:nth-child(2){white-space:nowrap}td{overflow-wrap:anywhere}th{background:#ecf3ff;position:sticky;top:0}details{margin:12px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere}summary{color:#164cb8;cursor:pointer}
body.zoom figure{position:fixed;inset:0;background:#14213b;border-radius:0;z-index:4}body.zoom img{cursor:zoom-out}
@media(max-width:850px){main{grid-template-columns:1fr;height:calc(100dvh - 96px)}aside,header small,footer small{display:none}.walk{padding:14px}.actions{gap:6px}button{padding:6px 9px}footer{justify-content:center}nav{flex-wrap:wrap}header{padding:12px}header b{font-size:14px}}
</style>
<header><div><b>O2MES　/　${esc(job)}</b>　<small>本机岗位演练 · 实际界面截图</small></div>
<div class="actions"><small>发布 R${revision} · v${manifest.model}</small>${plant?'<button id="samples">设备采样</button>':''}<button id="audit">${result.seq} 条事件</button></div></header>
<main><aside>${links}</aside><div class="walk"><div><h1></h1><p id="description"></p></div>
<figure><img id="screen" alt="工单现场画面"></figure>
<footer><small>可用左右键切换，点击画面放大</small><nav><button id="prev">上一步</button><span id="count"></span><button id="next" class="primary">下一步</button><button id="last">看完工结果</button></nav></footer></div></main>
${plant?cellReport(evidence,esc):''}
<dialog id="journal"><nav><button id="close">关闭</button></nav><h1>生产事件 · ${esc(job)}</h1>
<p>本机隔离库。${plant?'工单由 O2MES 创建并派工。岗位通过浏览器演练，设备状态和读数由 Docker 中的 SimFactory 回传。':'ERP、岗位与读数采用演练输入。'}归档与重启后的日志已逐条比对。</p>
<p>R${revision} · ${esc(manifest.digest)}</p><details><summary>查看发布工艺</summary><pre>${esc(evidence.model)}</pre></details>
<table><thead><tr><th>序号</th><th>距接单</th><th>事件</th><th>对象与回执</th></tr></thead><tbody>${rows}</tbody></table></dialog>
<script>
const shots=${json(shots)},images=${json(images)},names=${json(name)}
const el=id=>document.getElementById(id),dialog=el('journal')
if(el('cell')){
  el('samples').onclick=()=>el('cell').showModal()
  el('dismiss').onclick=()=>el('cell').close()
}
let current=0
function show(n){
  current=Math.max(0,Math.min(shots.length-1,n))
  const s=shots[current]
  document.querySelector("h1").textContent=names[s.product]+'　/　'+s.title
  el("description").textContent=s.detail
  el('screen').src=images[current]
  el('screen').alt=s.title
  el('count').textContent=(current+1)+' / '+shots.length
  el('prev').disabled=current===0
  el('next').textContent=current===shots.length-1?'从头查看':'下一步'
  document.querySelectorAll('[data-step]').forEach((b,i)=>{
    b.setAttribute('aria-current',String(i===current))
    if(i===current)b.scrollIntoView({block:'nearest'})
  })
}
document.querySelectorAll('[data-step]').forEach((b,i)=>b.onclick=()=>show(i))
el("prev").onclick=()=>show(current-1)
el("next").onclick=()=>show((current+1)%shots.length)
el("last").onclick=()=>show(shots.length-1)
el("screen").onclick=()=>document.body.classList.toggle('zoom')
el("audit").onclick=()=>dialog.showModal()
el("close").onclick=()=>dialog.close()
document.onkeydown=e=>{
  if(dialog.open||el("cell")?.open)return
  if(e.key==='ArrowRight')show(current+1)
  if(e.key==='ArrowLeft')show(current-1)
  if(e.key==='Escape')document.body.classList.remove('zoom')
}
show(0)
</script></html>`
  await writeFile(join(dir,'walkthrough.html'),html)
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)await writeWalkthrough(process.argv[2])
