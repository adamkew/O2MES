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
