import {icon,esc,btn,ib,pick,badge,props} from '../c2-b/ui.js'
export {icon,esc,btn,ib,pick,badge,props}
export const {archives,catalogs,products,units,machines,racks,materials,exercise,equipment,serviceExamples,ide}=JSON.parse(document.querySelector('#sources').textContent)
export const dialog=document.querySelector('dialog')
export function show(title,content){
  dialog.innerHTML=`<div class="line"><h2 id="caption">${title}</h2>${ib('close','关闭','X')}</div>${content}`
  dialog.showModal();dialog.scrollTop=0
}
export function download(name,value){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));a.download=name+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1200)
}
export const action=(go,label,i='Plus',cls='primary',id='')=>btn(go,id,icon(i)+label,cls)
export const choice=(go,id,label,selected,cls='')=>btn(go,id,label,cls,`aria-pressed="${String(id)===String(selected)}"`)
export const switches=(go,list,selected)=>`<div class="switches">${list.map((s,i)=>choice(go,i,s,selected)).join('')}</div>`
export const note=(txt,mode='')=>`<p class="note ${mode}">${icon(mode?'CircleAlert':'Info')}<span>${txt}</span></p>`
export const head=(s,tools='',level=1)=>`<div class="line"><h${level}>${s}</h${level}>${tools}</div>`
export const block=(s,content,tools='')=>`<section>${head(s,tools,2)}${content}</section>`
export const table=(labels,rows,cls='')=>`<div class="grid"><table class="${cls}"><thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
export const row=(cells,selected=false)=>`<tr class="${selected?'selected':''}">${cells.map(s=>`<td>${s}</td>`).join('')}</tr>`
export const split=(body,side,cls='')=>`<main class="${cls}"><article data-scroll="main">${body}</article><aside data-scroll="side">${side}</aside></main>`
export const strip=(title,subtitle)=>`<div class="strip"><strong>${title}</strong><small>${subtitle}</small></div>`
export const flow=labels=>`<div class="flow">${labels.map(x=>`<span>${x}</span>`).join('')}</div>`
export const stamp=ms=>Number.isFinite(ms)?Number((ms/1000).toFixed(3)).toLocaleString('zh-CN')+' s':'未提供'
export const rawEvent=x=>`<div class="raw"><b>#${x.seq}　${stamp(x.time_ms)}</b><code>${esc(JSON.stringify(x.event))}</code><small>请求 ${esc(x.request_id)}</small></div>`
export const archiveSelect=idx=>pick('archive','选择试制档案',archives.map((a,i)=>[String(i),a.test.split('/')[1]+'　'+a.job.id]),String(idx))
export const eventsFor=(a,t)=>a.events.filter(({event:e})=>e[0]==='dispatched'?e[2]===t:['reading','quality-decision'].includes(e[0])?e[2]===t:['work-completed','reported','accepted','started','inspection-required','loaded'].includes(e[0])&&e[1]===t)
export const archiveLabel='精密传动组件厂 · 试制档案'
export const unique=list=>Array.from(new Set(list))
