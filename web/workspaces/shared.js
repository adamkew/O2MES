// operations/shared.js + c2-b/ui.js: view primitives only. No offline catalog or archive.
import {createElement,Factory,ShieldCheck,TriangleAlert,Info,Inbox,Warehouse,Wrench,Network,BookOpen,LayoutDashboard,InspectionPanel,ListFilter,FileDown} from 'lucide'
import {svg,esc} from '../ui.js'
export {esc}
const icons={Factory,ShieldCheck,TriangleAlert,Info,Inbox,Warehouse,Wrench,Network,BookOpen,LayoutDashboard,InspectionPanel,ListFilter,FileDown}
export const icon=name=>icons[name]?createElement(icons[name],{class:'icon','aria-hidden':true,'stroke-width':1.85}).outerHTML:svg(name).replace('<svg ','<svg class="icon" ')
export const btn=(go,id,html,cls='',attrs='')=>`<button type="button" data-${go}="${esc(id)}" class="${cls}" ${attrs}>${html}</button>`
export const action=(go,label,i='Plus',cls='primary',id='',attrs='')=>btn(go,id,icon(i)+label,cls,attrs)
export const choice=(go,id,label,selected,cls='')=>btn(go,id,label,cls,`aria-pressed="${String(id)===String(selected)}"`)
export const switches=(go,list,selected)=>`<div class="switches">${list.map((s,i)=>choice(go,i,s,selected)).join('')}</div>`
export const note=(txt,mode='')=>`<p class="note ${mode}">${icon(mode?'TriangleAlert':'Info')}<span>${txt}</span></p>`
export const head=(s,tools='',level=1)=>`<div class="line"><h${level}>${s}</h${level}>${tools}</div>`
export const block=(s,content,tools='')=>`<section>${head(s,tools,2)}${content}</section>`
export const table=(labels,rows,cls='')=>`<div class="grid"><table class="${cls}"><thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
export const row=(cells,selected=false)=>`<tr class="${selected?'selected':''}">${cells.map(s=>`<td>${s}</td>`).join('')}</tr>`
export const split=(body,side,cls='')=>`<div role="main" class="workspace ${cls}"><article class="pl-main" data-scroll="main">${body}</article><aside data-scroll="side">${btn('back-list','','返回列表','sub back-list')}${side}</aside></div>`
export const strip=(title,subtitle)=>`<div class="strip"><strong>${title}</strong><small>${subtitle}</small></div>`
export const flow=labels=>`<div class="flow">${labels.map(x=>`<span>${esc(x)}</span>`).join('')}</div>`
export const stamp=ms=>Number.isFinite(ms)?Number((ms/1000).toFixed(3)).toLocaleString('zh-CN',{maximumFractionDigits:3})+' s':'未提供'
export const props=items=>`<dl>${items.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v===false||v==null?'未提供':v)}</dd>`).join('')}</dl>`
export const badge=(text,cls='cool')=>`<span class="badge ${cls}">${cls==='wait'?icon('Clock3'):''}${esc(text)}</span>`
export const toolbar=(tabs,tools='')=>`<div class="toolbar"><div class="tabs">${tabs}</div><div class="actions">${tools}</div></div>`
export const pick=(key,label,options,value)=>`<label class="picklist"><select data-${key} aria-label="${esc(label)}">${options.map(([id,name])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(name)}</option>`).join('')}</select>${icon('ChevronDown')}</label>`
export const positions=root=>[...root.querySelectorAll('[data-scroll],.grid,.chart,.stations,.wb-scroll')].map(el=>[el.scrollLeft,el.scrollTop])
export function restore(root,points=[]){root.querySelectorAll('[data-scroll],.grid,.chart,.stations,.wb-scroll').forEach((el,i)=>{if(points[i])el.scrollTo(...points[i])})}
export function focusDetail(root,selector){
  const side=root.querySelector('[data-scroll=side]');if(!side)return
  side.scrollTop=0
  if(matchMedia('(max-width:900px)').matches){root.dataset.origin=selector;side.querySelector('[data-back-list]')?.focus();side.scrollIntoView({block:'start'})}
}
