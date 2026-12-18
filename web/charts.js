import {graphic, init, use} from 'echarts/core'
import {BarChart, CustomChart} from 'echarts/charts'
import {GridComponent, TooltipComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'

use([BarChart, CustomChart, GridComponent, TooltipComponent, CanvasRenderer])

const colors = ['#397AF6', '#13b89d', '#8965ed', '#f59b39', '#eb6389']
export const orderColor = index => colors[index % colors.length]

// Read the committed stream only. A retry is a separate interval, and a late
// device reply for the old token cannot close it. Preserve the release order
// even when the first dispatch is delayed by an unavailable machine.
export function timeline(run, now = 0) {
  const {model, status, events} = run
  const live = status.mode === 'live'
  const origin = live ? events[0]?.time_ms ?? status.time_ms : 0
  const factory=!!model.parts
  const resources=factory?model.assets.filter(a=>model.pools.some(p=>p.id===a.pool&&p.kind==='machine'))
    .map(a=>({id:a.id,capacity:1})):model.resources
  const rows = resources.map(({id, capacity}) => ({id, capacity, busy: 0, lanes: 1}))
  const byId = new Map(rows.map((row, i) => [row.id, i]))
  const slots = rows.map(() => [])
  const orders = new Map()
  const active = new Map(), retained = new Set()
  const bars = []
  for (const {event: [kind, id]} of events) {
    if (kind === 'released') orders.set(id, orders.size)
  }
  for (const o of [...status.orders].sort((a, b) => a.released_ms - b.released_ms)) {
    if (!orders.has(o.id)) orders.set(o.id, orders.size)
  }
  const skus=new Map()
  const products=model.parts?.filter(p=>p.kind!=='buy').map(p=>p.id)??[]
  for (const {time_ms, event} of events) {
    if(factory&&event[0]==='lot')skus.set(event[1],event[3])
    const [kind,order,token,step,resource]=factory&&event[0]==='transfer-loaded'
      ? ['dispatched',event[3],event[1],'搬运',event[2]] : event
    if (factory&&kind==='release-pending')retained.add(order)
    if (factory&&kind==='reported'&&retained.has(order))continue
    if (factory&&kind==='release-confirmed')retained.delete(order)
    if (kind === 'dispatched'||kind==='attached'||kind==='inspection-assigned') {
      const row = byId.get(resource)
      if (row === undefined || active.has(token)) continue
      // Allocate on demand. A large configured capacity should not cost memory
      // or shrink the bars unless actual operations overlap.
      const free = slots[row].indexOf(null)
      const lane = free < 0 ? slots[row].length : free
      slots[row][lane] = token
      rows[row].lanes = slots[row].length
      const bar = {row, lane, order, token, step, resource, start: time_ms - origin,
        color: orderColor(factory?products.indexOf(skus.get(order)):orders.get(order) ?? 0), state: 'running'}
      active.set(token, bar)
      bars.push(bar)
    } else if (factory?['reported','interrupted','rejected','release-confirmed','transfer-unloaded'].includes(kind):['completed','failed'].includes(kind)) {
      const key=factory&&kind!=='rejected'?order:token
      const bar=active.get(key)
      if(!bar||(!factory&&bar.order!==order))continue
      bar.end = time_ms - origin
      bar.state = factory?(['reported','release-confirmed','transfer-unloaded'].includes(kind)?'completed':'failed'):kind
      slots[bar.row][bar.lane] = null
      active.delete(key)
    }
  }
  const last = Math.max(status.time_ms, events.at(-1)?.time_ms ?? 0)
  const duration = Math.max(last, live && active.size ? now : 0) - origin
  for (const bar of bars) {
    bar.end ??= duration
    rows[bar.row].busy += bar.end - bar.start
  }
  for (const row of rows) row.load = duration ? row.busy * 100 / (row.capacity * duration) : 0
  return {rows, bars, duration}
}

const font = "system-ui, -apple-system, 'PingFang SC', sans-serif"
const top = 29, bottom = 7
const seconds = ms => ms>=3600000?+(ms/3600000).toFixed(2)+'h':(ms/1000)+'s'
const hourMinute = ms => [Math.floor(ms/3600000),Math.floor(ms/60000)%60]
  .map(n=>String(n).padStart(2,'0')).join(':')
const percent = n => Math.round(n * 10) / 10 + '%'

function tickSpacing(duration, width) {
  const raw = Math.max(1, duration / Math.max(2, Math.floor((width - 145) / 74)))
  if(duration>=3600000){
    const minutes=[1,2,5,10,15,20,30,60,90,120,180,240,360,480,720,1440].find(m=>m*60000>=raw)
    if(minutes)return minutes*60000
  }
  const unit = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].find(n => n * unit >= raw) * unit
}

function gantt({rows, bars}) {
  return {
    type: 'custom',
    data: bars.map(b => [b.start, b.end, b.row]),
    encode: {x: [0, 1], y: 2},
    renderItem({dataIndex}, api) {
      const b = bars[dataIndex]
      const [left, center] = api.coord([b.start, b.row])
      const rowHeight = Math.abs(api.size([0, 1])[1])
      const laneHeight = rowHeight / rows[b.row].lanes
      const y = center - rowHeight / 2 + (b.lane + .5) * laneHeight
      const height = Math.max(1, Math.min(26, laneHeight * .62))
      const width = Math.max(1, api.coord([b.end, b.row])[0] - left - 2)
      const children = [{
        type: 'rect', shape: {x: left + 1, y: y - height / 2, width, height, r: 4},
        style: {fill: b.color, opacity: b.state === 'failed' ? .58 : 1},
      }]
      if (height >= 14 && width >= 43) children.push({
        type: 'text', silent: true, style: {
          text: b.order, x: left + 1 + width / 2, y,
          fill: '#fff', align: 'center', verticalAlign: 'middle',
          font: '600 11px ' + font, width: width - 8, overflow: 'truncate',
        },
      })
      return {type: 'group', children}
    },
  }
}

function loadChart(rows) {
  return {
    type: 'bar', barWidth: '49%', barMaxWidth: 21, showBackground: true,
    backgroundStyle: {color: '#f1f5fb', borderRadius: 5},
    itemStyle: {color: colors[0], borderRadius: 5},
    data: rows.map(row => row.load),
    label: {
      show: true, position: 'right', distance: 8, color: '#395374',
      fontSize: rows.length>8?10:12, fontWeight: 600, formatter: p => percent(p.value),
    },
  }
}

export function chartOption(data, tab, width) {
  const {rows, bars, duration} = data
  const load = tab === 'load'
  const interval = load ? (width < 520 ? 50 : 20) : tickSpacing(duration || 10000, width)
  const max = load ? 100 : Math.ceil((duration || 10000) / interval) * interval
  return {
    animation: false, textStyle: {fontFamily: font},
    grid: {left: width < 520 ? 84 : 106, right: load ? 60 : 32, top, bottom, outerBoundsMode: 'none'},
    xAxis: {
      type: 'value', position: 'top', min: 0, max, interval,
      axisLine: {show: false}, axisTick: {show: false},
      axisLabel: {color: '#74849e', fontSize: 11, margin: 10, formatter: load ? percent :
        (duration>=3600000 && interval%60000===0 ? hourMinute : seconds)},
      splitLine: {lineStyle: {type: [3, 3], color: '#dde5f0'}},
    },
    yAxis: {
      type: 'category', inverse: true, data: rows.map(row => row.id),
      axisLine: {show: false}, axisTick: {show: false},
      axisLabel: {color: '#42516b', interval: 0, fontSize: rows.length>8?10:12, fontWeight: 500, margin: 16,
        width: width < 520 ? 66 : 82, overflow: 'truncate'},
      splitLine: {show: true, lineStyle: {color: '#eef2f7'}},
    },
    tooltip: {
      trigger: 'item', confine: true, renderMode: 'richText',
      backgroundColor: '#20314e', borderWidth: 0, padding: 10,
      textStyle: {fontSize: 12, color: '#fff', lineHeight: 20},
      formatter({dataIndex: i}) {
        if (load) {
          const r = rows[i]
          return `${r.id}   ·   负载 ${percent(r.load)}\n占用 ${seconds(r.busy)}   ·   容量 ${r.capacity}`
        }
        const b = bars[i]
        const state = {completed: '已完成', failed: '失败', running: '执行中'}[b.state]
        return `${b.order}   ·   ${b.step}\n${b.resource}   ·   ${state}\n${seconds(b.start)} – ${seconds(b.end)}   (${seconds(b.end - b.start)})`
      },
    },
    series: [load ? loadChart(rows) : gantt(data)],
  }
}

export function createCharts(el, seek) {
  let chart, data, tab, position = -1
  // Move two silent zrender shapes without rebuilding the ECharts series.
  const line = new graphic.Line({silent: true, z: 50, style: {stroke: '#176bff', lineWidth: 1.5}})
  const tip = new graphic.Polygon({silent: true, z: 50, style: {fill: '#176bff'}})

  function cursor(ms) {
    position = ms
    if (!chart) return
    if (tab !== 'gantt' || !(ms >= 0) || !data.duration) {
      line.hide()
      tip.hide()
      return
    }
    const x = chart.convertToPixel({xAxisIndex: 0}, Math.min(ms, data.duration))
    line.attr({ignore: false, shape: {x1: x, y1: top, x2: x, y2: chart.getHeight() - bottom}})
    tip.attr({ignore: false, shape: {points: [[x - 5, top - 6], [x + 5, top - 6], [x, top + 2]]}})
  }

  function resize() {
    if (!data || !el.clientWidth || !el.clientHeight) return
    if (!chart) {
      chart = init(el)
      const zr = chart.getZr()
      zr.add(line)
      zr.add(tip)
      zr.on('click', ({offsetX, offsetY}) => {
        if (tab !== 'gantt' || !data.duration || offsetY > chart.getHeight() - bottom) return
        const time = chart.convertFromPixel({xAxisIndex: 0}, offsetX)
        if (time >= 0) seek(Math.min(data.duration, Math.round(time)))
      })
    } else if (chart.getWidth() !== el.clientWidth || chart.getHeight() !== el.clientHeight) {
      chart.resize()
    }
    chart.setOption(chartOption(data, tab, el.clientWidth), {notMerge: true})
    cursor(position)
  }

  function render(run, nextTab) {
    data = timeline(run, Date.now())
    el.style.minHeight = (top+bottom+data.rows.length*(data.rows.length>8?11:16))+'px'
    tab = nextTab
    resize()
  }

  return {render, cursor, resize}
}
