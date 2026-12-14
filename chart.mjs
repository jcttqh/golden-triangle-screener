const colors = { up: '#f56770', down: '#25c4a3', axis: '#878f9e', text: '#e6eaf2' }
const averages = [[5, '#ffc45c'], [10, '#6ba8ff'], [20, '#c58aff']]
const volume = n => n >= 1e8 ? (n / 1e8).toFixed(2) + '亿' :
  n >= 1e4 ? (n / 1e4).toFixed(2) + '万' : String(+n.toFixed(2))
const clamp = (x, min, max) => Math.max(min, Math.min(max, x))

// Keep data-n untouched so changing instruments restores the preferred window.
// A shorter history has just one "all available days" option, e.g. 20/60/83.
export function syncPeriods(menu, length, requested = 60) {
  const count = Math.min(length, requested)
  let previous = 0
  for (const button of menu.querySelectorAll('[data-n]')) {
    const n = Number(button.dataset.n)
    const shown = Math.min(n, length)
    button.hidden = shown === previous
    const selected = !button.hidden && shown === count
    button.classList.toggle('active', selected)
    button.setAttribute('aria-pressed', String(selected))
    button.textContent = (button.hidden ? n : shown) + '日'
    previous = shown
  }
  return count
}

function prepare(bars, count) {
  const start = Math.max(0, bars.length - count)
  return bars.slice(start).map(([day, o, c, h, l, v], i) => {
    const index = start + i
    // Include days outside the viewport in each moving average.
    const ma = averages.map(([period]) => {
      if (index + 1 < period) return null
      let sum = 0
      for (let k = 0; k < period; k++) sum += Math.round(bars[index - k][2] * 1e8)
      return sum / (period * 1e8)
    })
    return { day, o, c, h, l, v, ma, color: c >= o ? colors.up : colors.down }
  })
}

// Interpolate through the actual MA points without overshooting local extrema.
function curve(ctx, points, step, color) {
  const slope = points.map((p, i) => {
    if (!i || i === points.length - 1) return 0
    const a = p[1] - points[i - 1][1], b = points[i + 1][1] - p[1]
    return a * b > 0 ? 2 * a * b / (a + b) / 3 : 0
  })
  ctx.beginPath()
  points.forEach(([x, y], i) => {
    if (i === 0) return ctx.moveTo(x, y)
    const [px, py] = points[i - 1]
    ctx.bezierCurveTo(px + step / 3, py + slope[i - 1], x - step / 3, y - slope[i], x, y)
  })
  ctx.strokeStyle = color
  ctx.lineWidth = 1.7
  ctx.stroke()
}

export function drawChart(el, bars, period = 60, type) {
  const digits = type === 'etf' ? 3 : 2
  const price = value => Number.isFinite(value) ? value.toFixed(digits) : '—'
  const data = prepare(bars, Math.max(1, Math.floor(+period || 60)))
  el.textContent = ''
  if (!data.length) {
    const note = document.createElement('div')
    note.className = 'placeholder'
    note.textContent = '暂无有效日线'
    el.appendChild(note)
    return () => note.remove()
  }
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const sized = el.clientHeight > 0
  canvas.style.cssText = 'display:block;width:100%;touch-action:pan-y pinch-zoom;cursor:crosshair;user-select:none;-webkit-touch-callout:none;outline-offset:2px'
  canvas.style.height = sized ? '100%' : 'clamp(240px, 46vw, 300px)'
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'slider')
  canvas.setAttribute('aria-label', '日线 K 线图，左右方向键查看各交易日')
  canvas.setAttribute('aria-valuemin', '1')
  canvas.setAttribute('aria-valuemax', String(data.length))
  el.appendChild(canvas)

  const maxIndex = data.reduce((a, d, i) => d.h >= data[a].h ? i : a, 0)
  const minIndex = data.reduce((a, d, i) => d.l <= data[a].l ? i : a, 0)
  const peak = Math.max(...data.map(d => d.v))
  const lines = [].concat(...data.map(d => d.ma)).filter(Number.isFinite)
  const high = Math.max(data[maxIndex].h, ...lines)
  const low = Math.min(data[minIndex].l, ...lines)
  const last = data[data.length - 1]
  let width, height, step, right, pixel, frame, current = -1
  const left = 3
  const x = i => left + (i + 0.5) * step

  function label(text, x, y, color = colors.axis, align = 'left', size = 11, weight = 400, maxWidth = width) {
    ctx.font = weight + ' ' + size + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = align
    ctx.fillStyle = color
    ctx.fillText(text, x, y, maxWidth)
  }
  function line(x1, y1, x2, y2, color, dash = []) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.setLineDash(dash)
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    ctx.stroke()
    ctx.setLineDash([])
  }
  function box(x, y, w, h, color, radius = 3) {
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, radius)
    else ctx.rect(x, y, w, h)
    ctx.fillStyle = color
    ctx.fill()
  }

  function draw() {
    frame = null
    const compact = width < 470
    const bottom = height - 23, volHeight = Math.round(height * 0.17)
    const split = bottom - volHeight - 10, top = 2, pad = 16
    const y = p => high === low ? (top + split) / 2 :
      top + pad + (high - p) * (split - top - 2 * pad) / (high - low)
    const body = Math.max(pixel, Math.min(18, step * 0.7, step - pixel))
    const focus = data[current]
    const active = focus || last
    const closeY = y(active.c), accent = focus ? '#cfd7e5' : active.color
    const grid = 'rgba(159,174,202,.17)'
    const tick = compact ? 10 : 11
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = '#141820'
    ctx.fillRect(0, 0, width, height)

    // A cash ETF may fluctuate by just one tick in the entire window.
    const rows = Math.min(4, Math.round((high - low) * 10 ** digits))
    for (let i = 0; i <= rows; i++) {
      const p = high - (high - low) * i / (rows || 1)
      const py = y(p)
      line(left, py, right, py, grid, [3, 4])
      if (Math.abs(py - closeY) > 16) label(price(p), width - 3, py, colors.axis, 'right', tick)
    }
    const year = data[0].day.slice(0, 4) !== last.day.slice(0, 4)
    const dates = Math.min(data.length, Math.max(2, Math.floor((right - left) / (year ? 77 : 64))))
    for (let i = 0; i < dates; i++) {
      const index = Math.round(i * (data.length - 1) / (dates - 1 || 1))
      const px = x(index)
      if (i && i < dates - 1) line(px, top, px, bottom, grid, [3, 4])
      if (focus && Math.abs(px - x(current)) < 78) continue
      const text = data[index].day.slice(year ? 2 : 5).replace(/-/g, '/')
      const align = dates === 1 ? 'center' : i === 0 ? 'left' : i === dates - 1 ? 'right' : 'center'
      label(text, align === 'left' ? left : align === 'right' ? right : px, bottom + 14, colors.axis, align, tick)
    }
    line(left, split, right, split, grid)
    line(left, bottom, right, bottom, grid)
    label(volume(peak), width - 2, split + 11, colors.axis, 'right', tick, 400, width - right - 5)
    label('手', width - 3, bottom - 6, colors.axis, 'right', tick)

    data.forEach((d, i) => {
      const px = x(i)
      const wick = Math.min(1, body)
      ctx.fillStyle = d.color
      ctx.fillRect(px - wick / 2, y(d.h), wick, Math.max(pixel, y(d.l) - y(d.h)))
      ctx.fillRect(px - body / 2, y(Math.max(d.o, d.c)), body, Math.max(1, Math.abs(y(d.o) - y(d.c))))
      const h = peak ? volHeight * d.v / peak : 0
      ctx.globalAlpha = 0.72
      ctx.fillRect(px - body / 2, bottom - h, body, h)
      ctx.globalAlpha = 1
    })
    averages.forEach(([, color], k) => {
      const points = []
      data.forEach((d, i) => { if (d.ma[k] != null) points.push([x(i), y(d.ma[k])]) })
      if (points.length > 1) curve(ctx, points, step, color)
    })

    if (!focus && data[maxIndex].h !== data[minIndex].l) {
      for (const [i, p, direction] of [[maxIndex, data[maxIndex].h, -1], [minIndex, data[minIndex].l, 1]]) {
        const px = x(i), py = y(p), side = px < right / 2 ? 1 : -1
        const ty = py + direction * 9
        line(px, py + direction * 2, px + side * 5, ty, '#939cae')
        line(px + side * 5, ty, px + side * 14, ty, '#939cae')
        label(price(p), px + side * 17, ty, '#bdc5d3', side > 0 ? 'left' : 'right', tick)
      }
    }
    ctx.globalAlpha = focus ? 0.8 : 0.55
    line(left, closeY, right, closeY, accent, [4, 4])
    ctx.globalAlpha = 1
    box(right + 2, closeY - 9, width - right - 2, 18, accent)
    label(price(active.c), (right + width + 2) / 2, closeY + 0.5, '#141820', 'center', tick, 650, width - right - 6)
    if (!focus) return

    const px = x(current)
    line(px, top, px, bottom, '#aeb8ca', [4, 3])
    ctx.beginPath()
    ctx.arc(px, closeY, 3, 0, Math.PI * 2)
    ctx.fillStyle = colors.text
    ctx.fill()
    const tx = clamp(px - 39, 0, width - 78)
    box(tx, bottom + 4, 78, 18, accent)
    label(active.day, tx + 39, bottom + 13.5, '#141820', 'center', 11, 600)
    const w = Math.min(136, width / 2 - 8), bx = px > width / 2 ? 4 : width - w - 4
    const info = [
      ['开盘', price(active.o)], ['最高', price(active.h)], ['最低', price(active.l)],
      ['收盘', price(active.c), active.color],
      ...averages.map(([n, color], k) => ['MA' + n, price(active.ma[k]), color]),
      ['成交量', volume(active.v) + '手'],
    ]
    box(bx, 5, w, 168, 'rgba(28,34,46,.97)', 7)
    ctx.strokeStyle = '#3a4353'
    ctx.lineWidth = 1
    ctx.stroke()
    label(active.day, bx + 10, 20, colors.text, 'left', 12, 600)
    line(bx + 10, 32, bx + w - 10, 32, '#3a4353')
    info.forEach(([key, value, color], i) => {
      label(key, bx + 10, 44 + i * 17, color || '#aeb8ca')
      label(value, bx + w - 10, 44 + i * 17, color || colors.text, 'right', 11, 550, w - 55)
    })
  }

  function resize() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    if (!width || !height) return
    const scale = window.devicePixelRatio || 1
    pixel = 1 / scale
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    right = width - Math.max(width < 470 ? 44 : 51, Math.max(price(high).length, price(low).length) * 7 + 8)
    step = (right - left) / data.length
    cancelAnimationFrame(frame)
    draw()
  }

  function select(i) {
    const d = data[i] || last
    canvas.setAttribute('aria-valuenow', String(i < 0 ? data.length : i + 1))
    canvas.setAttribute('aria-valuetext', d.day + ' 开盘 ' + price(d.o) + ' 最高 ' + price(d.h) +
      ' 最低 ' + price(d.l) + ' 收盘 ' + price(d.c) + ' 成交量 ' + volume(d.v) + '手')
    if (i === current) return
    current = i
    if (!frame) frame = requestAnimationFrame(draw)
  }
  function pointer(e) {
    if (!step || !e.isPrimary) return
    const rect = canvas.getBoundingClientRect()
    const px = (e.clientX - rect.left) * width / rect.width
    select(clamp(Math.floor((px - left) / step), 0, data.length - 1))
  }
  function keyboard(e) {
    const i = current < 0 ? data.length - 1 : current
    const index = { ArrowLeft: Math.max(i - 1, 0), ArrowRight: Math.min(i + 1, data.length - 1),
      Home: 0, End: data.length - 1, Escape: -1 }[e.key]
    if (index == null) return
    e.preventDefault()
    select(index)
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null
  observer?.observe(canvas)
  const listeners = [
    [window, 'resize', resize],
    [canvas, 'pointerdown', pointer], [canvas, 'pointermove', pointer],
    [canvas, 'pointerleave', e => { if (e.pointerType !== 'touch') select(-1) }],
    [canvas, 'pointercancel', () => select(-1)],
    [canvas, 'keydown', keyboard], [canvas, 'blur', () => select(-1)],
    [document, 'pointerdown', e => { if (e.target !== canvas) select(-1) }],
  ]
  listeners.forEach(([target, event, fn]) => target.addEventListener(event, fn))
  select(-1)
  resize()
  return () => {
    cancelAnimationFrame(frame)
    observer?.disconnect()
    listeners.forEach(([target, event, fn]) => target.removeEventListener(event, fn))
    canvas.remove()
  }
}
