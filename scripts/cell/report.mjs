// Illustrate recorded values only. The irregular sampling times include
// program changes. Never infer peak RPM or load between samples.
export function cellReport({plant,result},esc){
  const {records}=plant
  const rows=records.map(r=>r.data)
  const [cnc,deb,ins]=result.device_cycles
  const samples=rows.filter(x=>x.machine===cnc.machine&&x.kind==='state')
  const maxT=cnc.elapsed_ms
  const points=samples.map(x=>({
    t:x.elapsed_ms,op:x.tags['Production/ActiveProgram/Step'].slice(0,4),
    tool:x.tags['Tools/ActiveTool'],speed:x.tags['Monitoring/Spindle/ActualSpeed'],
    load:x.tags['Monitoring/Spindle/Load'],rms:x.tags['Monitoring/Vibration/RMS'],power:x.power_kw}))
  const x=p=>62+810*p.t/maxT
  function series(name,key,color,baseline){
    const max=Math.max(1,...points.map(p=>p[key]))
    const y=p=>baseline-78*p[key]/max
    return `<g><text x="62" y="${baseline-94}" fill="${color}" font-size="14">${name}</text>
      <text x="55" y="${baseline-73}" text-anchor="end">${esc(max)}</text>
      <text x="55" y="${baseline+4}" text-anchor="end">0</text>
      <path d="M62 ${baseline-78}h810 M62 ${baseline}h810" stroke="#cdd8e9"/>
      <polyline points="${points.map(p=>x(p)+','+y(p)).join(' ')}" stroke-width="2" stroke="${color}" fill="none"/>
      ${points.map(p=>`<circle cx="${x(p)}" cy="${y(p)}" r="3.5" fill="${color}"><title>${esc([p.op,p.t/1000+' s',name+' '+p[key]].join(' · '))}</title></circle>`).join('')}</g>`
  }
  const changes=points.filter((p,i)=>p.op&&points[i-1]?.op!==p.op)
  const native=rows.find(x=>x.kind==='part'&&x.event==='machined')
  return `<dialog id="cell"><nav><button id="dismiss">关闭</button></nav>
    <h1>SimFactory　/　${esc(cnc.piece)}</h1>
    <p>${[cnc,deb,ins].map(c=>esc(c.machine+' '+c.elapsed_ms/1000+' s')).join('　→　')}　·　仿真计时</p>
    <svg viewBox="0 0 910 288" role="img" aria-label="CNC 主轴转速和负载采样" style="margin-top:12px;background:#f6f9ff;border-radius:10px;font:12px system-ui;fill:#4b6283">
    ${changes.map(p=>`<path d="M${x(p)} 37v201" stroke="#d5dfef" stroke-dasharray="4,4"/><text x="${x(p)}" y="28">${esc(p.op)}</text>`).join('')}
    ${series('转速 rpm','speed','#1b57ba',115)}
    ${series('负载 %','load','#007763',238)}
    ${[0,100,200,300,400].map(n=>`<text x="${62+810*n*1000/maxT}" y="262" text-anchor="middle">${n} s</text>`).join('')}
    </svg>
    <p>曲线连接 ${points.length} 个采样点。悬停可读数。模型加工尺寸 ${esc(native.data.bore)} mm，质检采用测头读数 ${esc(cnc.value/1e6)} mm。</p>
    <p>${esc(deb.detail)}　·　${esc(ins.detail)}</p>
    <details><summary>工步和传感器明细</summary>
      <table><thead><tr>${['秒','程序','刀号','转速 rpm','负载 %','振动 mm/s','功率 kW'].map(s=>'<th>'+s+'</th>').join('')}</tr></thead>
      <tbody>${points.map(p=>'<tr>'+[p.t/1000,p.op||'上下料',p.tool||'—',p.speed,p.load,p.rms,p.power].map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('')}</tbody></table>
    </details>
    <details><summary>核对 ${plant.denied.length} 次被拒绝的请求</summary>
    ${plant.denied.map(x=>'<p>'+esc(x.command)+'　'+esc(x.error)+'</p>').join('')}</details>
    <details><summary>Docker 实例与 ${records.length} 条双向原始记录</summary><pre>${esc(JSON.stringify(plant,null,2))}</pre></details>
  </dialog>`
}
