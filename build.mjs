// node build.mjs /path/to/QlibData /path/to/site/data
import {
  closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync,
  readSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { analyze } from './engine.mjs'
import { fetchUniverse } from './quotes.mjs'
import { buildETF } from './scripts/etf-build.mjs'

const [, , root, output] = process.argv
if (!root || !output) throw new Error('用法：node build.mjs QlibData解压目录 输出目录')
const daily = join(root, 'qlib_data', 'cn_data')
const minCount = 4000
const mainland = /^(00|30|60|68)\d{4}$/
const day = /^\d{4}-\d{2}-\d{2}$/
const json = path => JSON.parse(readFileSync(path, 'utf8'))

// Peek at the final line of each file before calculating any stock's indicators.
// A suspended stock or an early update to a few symbols must not set the date.
function marketDate() {
  const counts = new Map()
  const tail = Buffer.alloc(1024)
  for (const file of readdirSync(daily)) {
    if (!file.endsWith('.csv') || !mainland.test(file.slice(0, -4))) continue
    const fd = openSync(join(daily, file), 'r')
    try {
      const n = readSync(fd, tail, 0, tail.length, Math.max(0, fstatSync(fd).size - tail.length))
      const date = tail.toString('utf8', 0, n).trimEnd().split('\n').at(-1).slice(0, 10)
      if (day.test(date)) counts.set(date, (counts.get(date) || 0) + 1)
    } finally {
      closeSync(fd)
    }
  }
  const [date, count] = [...counts].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0] || []
  if (!date || count < minCount) throw new Error(`同一日期的沪深日线仅 ${count || 0} 只，停止构建。`)
  return date
}

// UNIVERSE is an optional saved Eastmoney response for offline builds.
function savedUniverse(path) {
  const { result } = json(path)
  const date = result.data[0].TRADE_DATE.slice(0, 10)
  const stocks = result.data.map(row => {
    if (row.TRADE_DATE.slice(0, 10) !== date) throw new Error('股票池混有多个交易日。')
    const shares = Number(row.FREE_SHARES_A)
    return {
      code: row.SECURITY_CODE, name: row.SECURITY_NAME_ABBR?.trim(),
      floatShares: Number.isSafeInteger(shares) && shares > 0 ? shares / 1e8 : null,
    }
  })
  return { date, stocks, total: Number(result.count) }
}

async function universe(date) {
  try {
    const pool = process.env.UNIVERSE ? savedUniverse(process.env.UNIVERSE) : await fetchUniverse()
    if (pool.date !== date) throw new Error(`东方财富日期 ${pool.date} 与 QlibData 日期 ${date} 不同。`)
    const codes = new Set(pool.stocks.filter(s => mainland.test(s.code) && s.name).map(s => s.code))
    if (codes.size !== pool.total || codes.size !== pool.stocks.length || codes.size < minCount) {
      throw new Error('东方财富股票池不完整。')
    }
    console.log(`采用 ${date} 东方财富股票池和流通股本。`)
    return pool.stocks
  } catch (error) {
    console.warn(error.message, '改用 QlibData 名单，流通股本留空。')
    const cache = json(join(root, 'stock_list_cache.json'))
    const names = new Map()
    for (const { symbol, name } of cache) {
      if (mainland.test(symbol) && name?.trim()) names.set(symbol, name.trim())
    }
    return [...names].map(([code, name]) => ({ code, name, floatShares: null }))
  }
}

function readBars(code, date) {
  const file = join(daily, code + '.csv')
  if (!existsSync(file)) return []
  const lines = readFileSync(file, 'utf8').trim().split('\n')
  if (lines[0].trim().split(',', 6).join(',') !== 'date,open,close,high,low,volume') {
    throw new Error(`${code} 日线列顺序异常。`)
  }
  const bars = []
  for (let i = lines.length - 1; i > 0 && bars.length < 280; i--) {
    const [d, ...fields] = lines[i].split(',', 6)
    if (!day.test(d) || d > date || fields.length !== 5 || fields.some(v => !v.trim())) continue
    const [o, c, h, l, v] = fields.map(Number)
    if (![o, c, h, l, v].every(Number.isFinite) || v <= 0) continue
    // Match the price precision in engine.mjs, dropping CSV representation noise.
    const prices = [o, c, h, l].map(x => Math.round(x * 1e8) / 1e8)
    bars.push([d, ...prices, v])
  }
  return bars.reverse()
}

// Flag possible adjustment gaps for review without changing the screening rules.
function hasGap(code, bars) {
  const limit = /^(00|60)/.test(code) ? 11 : 21
  for (let i = Math.max(1, bars.length - 250); i < bars.length; i++) {
    const prev = Math.round(bars[i - 1][2] * 1e8)
    const close = Math.round(bars[i][2] * 1e8)
    if (Math.abs(close - prev) * 100 > Math.abs(prev) * limit) return true
  }
  return false
}

const date = marketDate()
const marketFile = join(output, 'market.json')
if (existsSync(marketFile) && json(marketFile).date > date) {
  throw new Error(`已有快照比 ${date} 更新，停止构建。`)
}
const stocks = await universe(date)
const items = []
const charts = new Map()
const priorDates = new Map()
const excluded = { outdated: 0, short: 0, invalid: 0 }
for (const stock of stocks.sort((a, b) => a.code.localeCompare(b.code))) {
  const bars = readBars(stock.code, date)
  if (bars.at(-1)?.[0] !== date) { excluded.outdated++; continue }
  if (bars.length < 250) { excluded.short++; continue }
  try {
    const stats = analyze({ ...stock, bars })
    const previous = bars.at(-2)[0]
    priorDates.set(previous, (priorDates.get(previous) || 0) + 1)
    items.push({ ...stats, gap: hasGap(stock.code, bars), spark: bars.slice(-20).map(bar => bar[2]) })
    charts.set(stock.code, JSON.stringify(bars))
  } catch (error) {
    if (++excluded.invalid <= 5) console.warn(error.message)
  }
}

const total = stocks.length
const skipped = total - items.length
console.log(`${date} 沪深 ${total} 只，纳入 ${items.length} 只，排除 ${skipped} 只。`, excluded)
if (items.length < minCount) throw new Error(`有效股票不足 ${minCount} 只，停止构建。`)
const previous = [...priorDates].find(([,count]) => count >= minCount)?.[0]
const {items:funds,etf} = await buildETF(date,previous,charts)
items.push(...funds)

// Keep all validation ahead of writes. The Pages workflow publishes only on success.
const chartDir = join(output, 'k')
mkdirSync(chartDir, { recursive: true })
for (const [code, content] of charts) writeFileSync(join(chartDir, code + '.json'), content)
writeFileSync(marketFile + '.tmp', JSON.stringify({ date, total, skipped, excluded, etf, items }))
renameSync(marketFile + '.tmp', marketFile)
writeFileSync(join(output,'market-date.txt'), date+'\n')
