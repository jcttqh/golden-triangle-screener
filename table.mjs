import { exchangeOf, isETFCode, isSecurityCode } from './symbols.mjs'

// Excel and spreadsheet apps usually put tab-separated cells on the clipboard.
function splitTable(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const header = text.replace(/^\s+/, '').split('\n', 1)[0].replace(/"(?:[^"]|"")*"/g, '')
  const sep = ['\t', ',', '，', ';'].find(char => header.includes(char)) ?? ','
  const result = []
  let cells = [], value = '', quoted = false
  for (let i = 0; i <= text.length; i++) {
    const char = text[i] ?? '\n'
    if (quoted) {
      if (char !== '"') value += char
      else if (text[i + 1] === '"') { value += '"'; i++ }
      else quoted = false
    } else if (char === '"' && !value.trim()) {
      quoted = true
    } else if (char === sep || char === '\n') {
      cells.push(value.trim())
      value = ''
      if (char === '\n') {
        if (cells.some(Boolean)) result.push(cells)
        cells = []
      }
    } else value += char
  }
  if (quoted) throw new Error('有未闭合的双引号，请检查表格。')
  return result
}

function readNumber(raw) {
  const s = (raw ?? '').trim().replace(/^−/, '-')
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return null
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

const aliases = {
  code: ['代码', '股票代码', '证券代码', '基金代码', 'etf代码', 'code', 'symbol', 'ticker', 'tscode', 'stockcode', 'securitycode', 'fundcode'],
  date: ['日期', '交易日期', '交易日', '时间', 'date', 'tradedate', 'datetime', 'time'],
  close: ['收盘', '收盘价', '最新价', 'close', 'closeprice'],
  high: ['最高', '最高价', 'high', 'highprice'],
  low: ['最低', '最低价', 'low', 'lowprice'],
  volume: ['成交量', '总手', '总成交量', 'volume', 'vol'],
  open: ['开盘', '开盘价', '今开', 'open', 'openprice'],
  name: ['名称', '证券名称', '股票名称', '基金名称', 'etf名称', '简称', '股票简称', '证券简称', '基金简称', 'etf简称', 'name', 'stockname', 'fundname'],
  float: ['流通股本', '流通股', '流通a股', '流通a股本', 'floatshares', 'floatshare', 'float'],
}

function columns(titles) {
  const col = {}
  titles.forEach((title, i) => {
    const clean = title.toLowerCase().replace(/[\s_()（）\[\]-]/g, '').replace(/前复权|qfq/g, '')
    const label = clean.replace(/(?:元|[亿万]?[股手份]|shares|lots)$/, '')
    const key = Object.keys(aliases).find(k => aliases[k].includes(clean) || aliases[k].includes(label))
    if (!key) return
    if (key in col) throw new Error(`表头有多个“${aliases[key][0]}”列，请只保留一列。`)
    col[key] = i
  })
  const missing = ['code', 'date', 'close', 'high', 'low', 'volume'].filter(k => !(k in col))
  if (missing.length) throw new Error('表头缺少以下列：' + missing.map(k => aliases[k][0]).join('、'))
  return col
}

function asDate(raw) {
  const m = /^(\d{4})(?:[-/.年](\d{1,2})[-/.月](\d{1,2})日?|(\d{2})(\d{2}))(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(raw)
  if (!m) return null
  const iso = [m[1], (m[2] || m[4]).padStart(2, '0'), (m[3] || m[5]).padStart(2, '0')].join('-')
  const date = new Date(iso)
  return Number.isFinite(+date) && date.toISOString().startsWith(iso) ? iso : null
}

function asCode(raw) {
  const match = /^'?(?:(SH|SZ)\.?)?(\d{6})(?:\.(SH|SZ|SS))?$/.exec((raw || '').toUpperCase())
  if (!match || !isSecurityCode(match[2]) || match[2] === '000000' || (match[1] && match[3])) return null
  const market = match[1] || match[3]
  if (market && (market === 'SZ' ? 'sz' : 'sh') !== exchangeOf(match[2])) return null
  return match[2]
}

// Bare volume is in lots. Bare float is in 100 million shares.
function quantity(raw, title, float) {
  const s = raw || ''
  const suffix = /([亿万]?[股手份]|shares|lots)$/i
  const bare = title.toLowerCase().replace(/[\s_-]/g, '')
  const columnUnit = float && aliases.float.includes(bare) ? null : title.replace(/[\s）)\]]/g, '').match(suffix)
  const unit = (s.match(suffix) || columnUnit)?.[1] || ''
  const n = readNumber(s.replace(suffix, ''))
  if (n === null || !unit) return n
  const scale = unit.startsWith('亿') ? 1e8 : unit.startsWith('万') ? 1e4 : 1
  const shares = /手|lots/i.test(unit) ? 100 : 1
  return n * (scale * shares) / (float ? 1e8 : 100)
}

export function parseTable(text) {
  const records = splitTable(text)
  if (records.length < 2) throw new Error('请导入包含表头和至少一行日线数据的表格。')
  const titles = records.shift()
  const col = columns(titles)
  const stocks = new Map()
  records.forEach((cells, i) => {
    const fail = msg => { throw new Error(`第 ${i + 2} 行${msg}。`) }
    if (cells.length > titles.length) fail('列数超过表头，请检查分隔符')
    const code = asCode(cells[col.code])
    if (!code) fail('代码无效，请使用六位沪深 A 股或 ETF 代码')
    const date = asDate(cells[col.date])
    if (!date) fail('日期无效，请使用 YYYY-MM-DD')
    const close = readNumber(cells[col.close])
    const open = cells[col.open] ? readNumber(cells[col.open]) : close
    const high = readNumber(cells[col.high])
    const low = readNumber(cells[col.low])
    if ([open, close, high, low].includes(null)) fail('价格不是有效数字')
    if (low > Math.min(open, close) || high < Math.max(open, close)) fail('开盘价和收盘价须在最低价与最高价之间')
    const volume = quantity(cells[col.volume], titles[col.volume], false)
    if (!Number.isFinite(volume) || volume < 0) fail('成交量须为非负数')
    if (!stocks.has(code)) stocks.set(code, { code, name: '', floatShares: null, bars: [], nameDate: '', floatDate: '' })
    const stock = stocks.get(code)
    if (cells[col.name] && date > stock.nameDate) {
      stock.name = cells[col.name]
      stock.nameDate = date
    }
    const rawFloat = cells[col.float]
    if (!isETFCode(code) && rawFloat && !/^(?:--?|N\/?A|null)$/i.test(rawFloat)) {
      const n = quantity(rawFloat, titles[col.float], true)
      if (!Number.isFinite(n) || n <= 0) fail('流通股本须为正数或留空')
      if (date > stock.floatDate) {
        stock.floatShares = n
        stock.floatDate = date
      }
    }
    stock.bars.push([date, open, close, high, low, volume])
  })
  return Array.from(stocks.values(), ({ code, name, floatShares, bars }) => {
    bars.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
    const duplicate = bars.find((bar, i) => i > 0 && bar[0] === bars[i - 1][0])
    if (duplicate) throw new Error(`${code} 在 ${duplicate[0]} 有重复日线，请只保留一行。`)
    if (isETFCode(code)) {
      bars = bars.filter(bar => bar[5] > 0)
      if (!bars.length) throw new Error(`${code} 没有成交量大于零的 ETF 日线。`)
    }
    return { code, name, floatShares, bars }
  })
}

// Keep numeric negatives numeric. Never interpret untrusted labels or names as formulas.
function csvCell(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  let s = String(value ?? '')
  if (/^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(s)) s = "'" + s
  return '"' + s.replace(/"/g, '""') + '"'
}

export function toCSV(fields, rows) {
  const line = cells => cells.map(csvCell).join(',')
  const header = line(['代码', '名称', ...fields.map(f => f.unit ? `${f.label}(${f.unit})` : f.label)])
  return '\uFEFF' + [header, ...rows.map(r => line([r.code, r.name, ...fields.map(f => r.values[f.key])]))].join('\r\n')
}
