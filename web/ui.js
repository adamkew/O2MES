import { createElement, Workflow, MonitorDot, ChartNoAxesCombined, History, Layers,
  ChevronDown, ChevronRight, ChevronLeft, ChevronUp, CircleHelp, Search, Route, Clock3,
  PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, SlidersHorizontal,
  Undo2, Redo2, CodeXml, Play, Pause, Plus, Minus, Maximize2, StepForward, RotateCcw,
  MousePointer2, Hand, Scan, LayoutGrid, ChartGantt, List, ChartColumn, ClipboardList,
  FolderOpen, Boxes, Box, Cpu, Server, X, Check, Save, Trash2, ArrowLeft, ArrowRight,
  CircleCheck, GitBranch, Timer, Copy, FileCode2, Database, ArrowDownToLine,
  CirclePlus, SquareStack, ChevronLast, Activity, Component, SquarePen } from 'lucide'

const symbols = { Workflow, MonitorDot, ChartNoAxesCombined, History, Layers,
  ChevronDown, ChevronRight, ChevronLeft, ChevronUp, CircleHelp, Search, Route, Clock3,
  PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, SlidersHorizontal,
  Undo2, Redo2, CodeXml, Play, Pause, Plus, Minus, Maximize2, StepForward, RotateCcw,
  MousePointer2, Hand, Scan, LayoutGrid, ChartGantt, List, ChartColumn, ClipboardList,
  FolderOpen, Boxes, Box, Cpu, Server, X, Check, Save, Trash2, ArrowLeft, ArrowRight,
  CircleCheck, GitBranch, Timer, Copy, FileCode2, Database, ArrowDownToLine,
  CirclePlus, SquareStack, ChevronLast, Activity, Component, SquarePen }
export const icon = name => createElement(symbols[name], {'stroke-width':1.85,'aria-hidden':true})
export const svg = name => icon(name).outerHTML
export const $ = id => document.getElementById(id)
export const esc = value => String(value ?? '').replace(/[&<>"']/g, x =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))
export const seconds = ms => +(ms / 1000).toFixed(3)
export const op = i => 'OP' + String((i+1)*10).padStart(2,'0')
export const machine = id => /robot|机械臂/i.test(id) ? 'robot' : /qa|cmm|检/i.test(id) ? 'inspect'
  : /vmc|mill|铣/i.test(id) ? 'mill' : /pack|包装/i.test(id) ? 'pack'
  : /stock|原料/i.test(id) ? 'stock' : 'lathe'
export function clock(ms) {
  const t = Math.floor(ms / 1000)
  if(ms>0&&ms<1000)return '00:00.'+String(Math.floor(ms)).padStart(3,'0')
  return (t>=3600?[Math.floor(t/3600),Math.floor(t/60)%60,t%60]:[Math.floor(t/60),t%60]).map(n => String(n).padStart(2,'0')).join(':')
}

export const table = (head, body) => body.length ? `<div class="fac-table"><table>
  <thead><tr>${head.map(k=>`<th>${esc(k)}</th>`).join('')}</tr></thead>
  <tbody>${body.map(row=>`<tr>${row.map(x=>`<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>` : '<p class="empty">没有匹配的记录</p>'
