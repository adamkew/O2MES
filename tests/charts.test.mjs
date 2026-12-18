import test from 'node:test'
import assert from 'node:assert/strict'
import {init, use} from 'echarts/core'
import {SVGRenderer} from 'echarts/renderers'
import {orderColor, timeline, chartOption} from '../web/charts.js'

use([SVGRenderer])

function run(entries, capacity = 1, mode = 'simulation') {
  const events = entries.map(([time_ms, ...event], i) => ({seq: i + 1, time_ms, event}))
  return {
    model: {resources: [{id: 'CNC', capacity}, {id: 'QA', capacity: 1}]},
    status: {mode, orders: [], time_ms: events.at(-1)?.time_ms || 0}, events,
  }
}

test('release order defines colors even when dispatch order differs', () => {
  const {bars} = timeline(run([
    [0, 'released', 'B', 'r'], [0, 'released', 'A', 'r'],
    [0, 'dispatched', 'A', 3, '粗加工', 'CNC', 1000],
    [0, 'dispatched', 'B', 4, '检测', 'QA', 1000],
    [1000, 'completed', 'A', 3, '粗加工'], [1000, 'completed', 'B', 4, '检测'],
  ]))
  assert.deepEqual(bars.map(b => b.color), ['#13b89d', '#397AF6'])
  assert.equal(orderColor(5), orderColor(0))
})

test('factory dispatch tokens end once on interruption, rejection or report',()=>{
  const data=run([
    [0,'lot','@B1','MO','AX',1,'R'],
    [0,'dispatched','@B1',2,'首件','QA',60000],
    [100,'interrupted',2,'故障',59900],
    [200,'dispatched','@B1',4,'首件','QA',59900],
    [300,'rejected','@B1',4,'偏差'],
    [400,'dispatched','@B1',6,'首件','QA',60000],
    [450,'reported',4,1,0,0],
    [500,'reported',6,1,0,0],
  ])
  data.model={assets:[{id:'QA',pool:'检验'},{id:'P',pool:'工人'}],
    pools:[{id:'检验',kind:'machine'},{id:'工人',kind:'skill'}],
    parts:[{id:'BUY',kind:'buy'},{id:'AX',kind:'make'}]}
  const t=timeline(data)
  assert.deepEqual(t.bars.map(b=>[b.start,b.end,b.state]),[[0,100,'failed'],[200,300,'failed'],[400,500,'completed']])
  assert.deepEqual(t.rows.map(r=>[r.id,r.load]),[['QA',60]])
  assert.ok(t.bars.every(b=>b.color===orderColor(0)))
  t.duration=34330000
  const axis=chartOption(t,'gantt',1120).xAxis
  assert.equal(axis.axisLabel.formatter(24000000),'06:40')
})

test('release latency, parallel lanes, failures and retries use actual occupied time', () => {
  const {duration, bars, rows} = timeline(run([
    [100, 'released', 'B', 'r'], [130, 'released', 'A', 'r'],
    [200, 'dispatched', 'B', 3, '车削', 'CNC', 3000],
    [250, 'dispatched', 'A', 4, '车削', 'CNC', 3000],
    [300, 'failed', 'A', 4, '过热'], [400, 'retried', 'A'],
    [400, 'dispatched', 'A', 7, '车削', 'CNC', 3000],
    [550, 'completed', 'A', 4, '车削'],
    [700, 'completed', 'B', 3, '车削'], [1000, 'completed', 'A', 7, '车削'],
  ], 2))
  assert.equal(duration, 1000)
  assert.deepEqual(bars.map(b => [b.start, b.end, b.lane, b.state]), [
    [200, 700, 0, 'completed'], [250, 300, 1, 'failed'], [400, 1000, 1, 'completed'],
  ])
  assert.equal(rows[0].busy, 1150)
  assert.equal(rows[0].load, 57.5)
  assert.equal(rows[1].load, 0)
})

test('open live operations extend to now, completed runs remain anchored to the final event', () => {
  const events = [
    [10000, 'released', 'X', 'r'], [10500, 'dispatched', 'X', 2, '粗加工', 'CNC', 10],
  ]
  const open = timeline(run(events, 1, 'live'), 12000)
  assert.equal(open.duration, 2000)
  assert.deepEqual([open.bars[0].start, open.bars[0].end], [500, 2000])
  assert.equal(open.rows[0].load, 75)
  const closed = timeline(run([...events, [11000, 'completed', 'X', 2, '粗加工']], 1, 'live'), 15000)
  assert.equal(closed.duration, 1000)
  assert.equal(closed.rows[0].load, 50)
  assert.equal(timeline(run([])).rows[0].load, 0)
})

test('ECharts renders gantt, load and empty plots without HTML injection', () => {
  const input = run([
    [0, 'released', '<x>', 'r'], [0, 'dispatched', '<x>', 2, '车削', 'CNC', 10000],
    [10000, 'completed', '<x>', 2, '车削'], [20000, 'blocked', 'QA'],
  ])
  const chart = init(null, null, {renderer: 'svg', ssr: true, width: 1000, height: 220})
  try {
    for (const [data, tab, expected] of [
      [input, 'gantt', '&lt;x&gt;'], [input, 'load', '50%'], [run([]), 'gantt', 'CNC'],
    ]) {
      chart.setOption(chartOption(timeline(data), tab, 1000), {notMerge: true})
      const svg = chart.renderToSVGString()
      assert.ok(svg.includes(expected), expected)
      assert.doesNotMatch(svg, /NaN|Infinity|<x>/)
    }
  } finally {
    chart.dispose()
  }
})

test('factory occupancy ends on the release signal and includes shared vehicle moves',()=>{
  const trace=run([
    [0,'dispatched','A',1,'剪切','CUT'],
    [500,'release-confirmed',1,'CUT','r1'],
    [500,'dispatched','B',3,'剪切','CUT'],
    [600,'reported',1,1,0,0],
    [600,'transfer-loaded',5,'AGV','A','CUT','QC','A',600000],
    [800,'release-pending',3,'CUT'],
    [800,'reported',3,1,0,0],
    [1100,'release-confirmed',3,'CUT','r2'],
    [5600,'transfer-unloaded',5,'AGV','A','QC','A',5600000,5000000],
  ])
  trace.model={parts:[],assets:['CUT','AGV'].map(id=>({id,pool:'M'})),pools:[{id:'M',kind:'machine'}]}
  const {bars,rows}=timeline(trace)
  assert.deepEqual(bars.map(b=>[b.resource,b.start,b.end,b.lane]),[['CUT',0,500,0],['CUT',500,1100,0],['AGV',600,5600,0]])
  assert.deepEqual(rows.map(r=>r.busy),[1100,5000])
})
