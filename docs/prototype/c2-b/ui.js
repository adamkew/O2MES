import {Factory,Boxes,Box,Workflow,LayoutDashboard,Layers,Map,GitBranch,History,ChartGantt,ScanLine,Activity,Monitor,ClipboardList,InspectionPanel,Timer,Play,ChevronDown,ChevronRight,ChevronLeft,ChevronsRight,Search,PanelLeft,PanelRight,Tag,Minus,Plus,Maximize,RotateCcw,SquareStack,Info,ArrowRight,ArrowLeft,MoveRight,Package,Component,CircleHelp,SlidersHorizontal,Clock,Check,Inbox,ShieldCheck,CircleCheck,CircleAlert,TriangleAlert,Settings2,Unplug,Undo2,Redo2,X,FileCode2,Wrench,ListFilter,Microscope,Route,Network,SquareDashed,Table2,MousePointer2,Warehouse,Cpu,Focus,LocateFixed,BookOpen,FolderOpen,Folder,Waypoints} from 'lucide'
const icons={Factory,Boxes,Box,Workflow,LayoutDashboard,Layers,Map,GitBranch,History,ChartGantt,ScanLine,Activity,Monitor,ClipboardList,InspectionPanel,Timer,Play,ChevronDown,ChevronRight,ChevronLeft,ChevronsRight,Search,PanelLeft,PanelRight,Tag,Minus,Plus,Maximize,RotateCcw,SquareStack,Info,ArrowRight,ArrowLeft,MoveRight,Package,Component,CircleHelp,SlidersHorizontal,Clock,Check,Inbox,ShieldCheck,CircleCheck,CircleAlert,TriangleAlert,Settings2,Unplug,Undo2,Redo2,X,FileCode2,Wrench,ListFilter,Microscope,Route,Network,SquareDashed,Table2,MousePointer2,Warehouse,Cpu,Focus,LocateFixed,BookOpen,FolderOpen,Folder,Waypoints}
export const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
export const icon=name=>name?`<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[name].map(([tag,attrs])=>`<${tag} ${Object.entries(attrs).map(([k,v])=>`${k}="${v}"`).join(' ')}/>`).join('')}</svg>`:''
export const btn=(go,id,content,cls='',extra='')=>`<button type="button" data-go="${go}" data-id="${esc(id)}" class="${cls}" ${extra}>${content}</button>`
export const ib=(go,title,i,disabled=false)=>btn(go,'',icon(i),'ib',`title="${title}" aria-label="${title}" ${disabled?'disabled':''}`)
export const tab=(go,id,label,current,i='')=>btn(go,id,icon(i)+label,'tab',`aria-pressed="${id===current}"`)
export const pick=(field,label,pairs,current,cls='')=>`<label class="picklist ${cls}"><select data-field="${field}" aria-label="${label}">${pairs.map(([k,v])=>`<option value="${esc(k)}" ${k===current?'selected':''}>${esc(v)}</option>`).join('')}</select>${icon('ChevronDown')}</label>`
export const search=(field,label,value)=>`<label class="search">${icon('Search')}<input data-field="${field}" type="search" aria-label="${label}" placeholder="${label}" value="${esc(value)}"></label>`
export const props=rows=>`<dl>${rows.filter(Boolean).map(([k,v])=>`<dt>${k}</dt><dd>${v??'未记录'}</dd>`).join('')}</dl>`
export const section=(title,content)=>`<section class="section"><h3>${title}</h3>${content}</section>`
export const empty=text=>`<p class="empty">${icon('Inbox')}${text}</p>`
export const badge=(text,cls='')=>`<span class="badge ${cls}">${icon(({ok:'CircleCheck',fail:'CircleAlert',wait:'Clock'})[cls])}${text}</span>`
export const panel=(name,body,action='',i='SlidersHorizontal')=>`<aside class="inspector"><h2>${icon(i)}${name}</h2><div class="inside" data-scroll="details">${body}</div>${action?`<div class="actions">${action}</div>`:''}</aside>`
export const num=i=>String(i+1).padStart(2,'0')
export const ms=n=>n>=1000&&n%1000===0?`${n/1000} s`:`${n} ms`
export const val=(n,u)=>`${n} ${u==='um'?'µm':u}`
export const by=(items,id)=>items.find(a=>a.id===id)
export const table=(head,rows)=>`<div class="table"><table><thead><tr>${head.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
export const tr=(cells,marked=false)=>`<tr class="${marked?'marked':''}">${cells.map(c=>`<td>${c}</td>`).join('')}</tr>`
export const findGeo=(layout,id)=>[...layout.machines,...layout.racks].find(b=>(b.asset||b.bin)===id)
export function mapTools(s,edit=false){
  return `<div class="tools">${edit?ib('undo','撤销位置变更','Undo2',!s.undo.length)+ib('redo','重做位置变更','Redo2',!s.redo.length):''}<div class="switch">${tab('plane','iso','轴测',s.plane,'Box')}${tab('plane','flat','平面',s.plane,'Map')}</div>${btn('labels','',icon('Tag'),'ib',`title="切换图签" aria-label="切换图签" aria-pressed="${s.labels}" ${s.plane==='flat'?'disabled':''}`)}${ib('minus','缩小','Minus',s.zoom<=1)}<span class="scale">${s.zoom*100}%</span>${ib('plus','放大','Plus',s.zoom>=3)}${ib('fit','适合画布','Maximize')}</div>`
}
