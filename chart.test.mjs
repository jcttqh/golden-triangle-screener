import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawChart, syncPeriods } from './chart.mjs'

test('K 线周期只显示可用日数，选择短历史后能恢复原来的 A 股周期', () => {
  const buttons = [20, 60, 120, 250].map(n => ({
    dataset: { n: String(n) },
    classList: { toggle(key, state) { this[key] = state } },
    setAttribute(name, value) { this[name] = value },
  }))
  const menu = { querySelectorAll: () => buttons }
  for (const [len, period, expected] of [
    [0, 60, []], [1, 60, [1]], [20, 60, [20]], [21, 60, [20, 21]],
    [60, 120, [20, 60]], [83, 60, [20, 60, 83]],
    [237, 250, [20, 60, 120, 237]], [280, 250, [20, 60, 120, 250]],
  ]) {
    const count = syncPeriods(menu, len, period)
    const labels = list => list.map(b => b.textContent)
    assert.equal(count, Math.min(len, period))
    assert.deepEqual(labels(buttons.filter(b => !b.hidden)), expected.map(n => n + '日'))
    const active = count ? [count + '日'] : []
    assert.deepEqual(labels(buttons.filter(b => b.classList.active)), active)
    assert.deepEqual(labels(buttons.filter(b => b['aria-pressed'] === 'true')), active)
  }
})

// Record the actual canvas instructions including the crosshair tooltip.
function surface(t) {
  const labels = [], rects = []
  const finite = (...args) => assert.ok(args.every(Number.isFinite), '绘制坐标必须为有限数')
  const ctx = {
    setTransform: finite, clearRect: finite, lineTo: finite, moveTo: finite,
    bezierCurveTo: finite, arc: finite, rect: finite, fill() {}, beginPath() {}, stroke() {}, setLineDash() {},
    fillText(value, ...coords) { finite(...coords); labels.push(value) },
    fillRect(...coords) { finite(...coords); rects.push(coords) },
  }
  const container = { clientHeight: 230, appendChild(child) { this.child = child } }
  const document = Object.assign(new EventTarget(), {
    createElement: () => Object.assign(new EventTarget(), {
      style: {}, clientWidth: 278, clientHeight: 230, getContext: () => ctx,
      setAttribute(name, value) { this[name] = value },
      remove() { container.child = null },
    }),
  })
  const key = key => container.child.dispatchEvent(Object.assign(new Event('keydown'), { key }))
  const globals = {
    document, window: Object.assign(new EventTarget(), {devicePixelRatio: 2}),
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame(callback) { callback() }, cancelAnimationFrame() {},
  }
  for (const [name, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name)
    globalThis[name] = value
    t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name] })
  }
  return {container, labels, rects, key}
}

test('空行情不显示无效滑块，首日平价 ETF 有独立烛身、三位报价和空均线提示', t => {
  const {container, labels, rects, key} = surface(t)
  const empty = drawChart(container, [], 60, 'etf')
  assert.equal(container.child.textContent, '暂无有效日线')
  empty()
  const clean = drawChart(container, [['2026-12-11', 0.987, 0.987, 0.987, 0.987, 0]], 60, 'etf')
  assert.equal(container.child['aria-valuemax'], '1')
  assert.match(container.child['aria-valuetext'], /收盘 0\.987 成交量 0手/)
  assert.ok(rects.slice(1).every(([, , width]) => width <= 18))
  assert.ok(labels.includes('0.987'))
  key('ArrowLeft')
  assert.equal(labels.filter(v => v === '—').length, 3)
  assert.equal(container.child['aria-valuenow'], '1')
  clean()
  assert.equal(container.child, null)
})

test('A 股依旧显示两位，短窗口的均线包含区间之前的收盘价', t => {
  const {container, labels, key} = surface(t)
  const bars = Array.from({length: 25}, (_, i) => [
    '2026-01-' + String(i+1).padStart(2, '0'), 1, i < 5 ? 1 : 2, 2, 1, 100,
  ])
  const clean = drawChart(container, bars, 20)
  assert.equal(container.child['aria-valuemax'], '20')
  assert.match(container.child['aria-valuetext'], /收盘 2\.00 成交量 100手/)
  key('Home')
  assert.match(container.child['aria-valuetext'], /^2026-01-06/)
  assert.equal(labels[labels.indexOf('MA5') + 1], '1.20')
  assert.equal(labels[labels.indexOf('MA10') + 1], '—')
  clean()
})

test('没有 ResizeObserver 时按窗口变化重绘，清理后不再响应', t => {
  const {container, labels} = surface(t)
  delete globalThis.ResizeObserver
  const clean = drawChart(container, [['2026-12-11', 4, 4, 4, 4, 1]])
  assert.ok(labels.includes('12/11'))
  const count = labels.length
  window.dispatchEvent(new Event('resize'))
  assert.equal(labels.length, count * 2)
  clean()
  window.dispatchEvent(new Event('resize'))
  assert.equal(labels.length, count * 2)
})
