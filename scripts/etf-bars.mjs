// Both requests ask for forward-adjusted OHLC. ETF volume is already in lots.
// Never splice providers across dates: their adjustment bases can differ.
const days = 300
const validDay = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date

function normalize(rows, through, source) {
  if (!Array.isArray(rows) || !rows.length) throw Error('无日线')
  const bars = []
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6 || !validDay(row[0])) throw Error('无效日线格式')
    const date = row[0]
    if (date > through) continue
    const numbers = row.slice(1, 6)
    if (numbers.some(n => !['string','number'].includes(typeof n) || !String(n).trim() || !Number.isFinite(+n))) {
      throw Error('无效价格或成交量')
    }
    const [o,c,h,l,v] = numbers.map(Number)
    if (!v) continue
    if (v < 0 || l <= 0 || h < Math.max(o,c) || l > Math.min(o,c)) throw Error('日线价量异常')
    if (bars.length && bars.at(-1)[0] >= date) throw Error('日线日期重复或错序')
    bars.push([date,o,c,h,l,v])
  }
  if (!bars.length) throw Error('截至指定日期无成交')
  return Object.defineProperty(bars.slice(-280), 'source', { value: source })
}

async function read(url, request) {
  const result = await request(url, {signal: AbortSignal.timeout(6300), redirect:'error'})
  if (!result.ok) throw Error('HTTP ' + result.status)
  return result.json()
}

async function tencent({code,exchange}, through, request) {
  const symbol = exchange + code
  const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + symbol + ',day,,' + through + ',' + days + ',qfq'
  const payload = await read(url, request)
  const entry = payload?.data?.[symbol]
  const quote = entry?.qt?.[symbol]
  if (!entry || (quote?.[2] && quote[2] !== code)) throw Error('代码不匹配')
  // A qfq request for funds without corporate action data commonly returns
  // only 'day'. Accept it only for an identified fund with no event annotations.
  if (entry.qfqday?.length) return normalize(entry.qfqday, through, '腾讯财经')
  if (quote?.[2] === code && Array.isArray(entry.day) &&
      entry.day.every(row => Array.isArray(row) && row.length === 6)) {
    return normalize(entry.day, through, '腾讯财经（原始日线）')
  }
  throw Error('无可核实的日线')
}

async function eastmoney({code,exchange}, through, request) {
  const market = exchange === 'sh' ? 1 : 0
  const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + market + '.' + code +
    '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56&klt=101&fqt=1&end=' +
    through.replaceAll('-', '') + '&lmt=' + days
  const {data} = await read(url, request)
  if (data?.code !== code || data.market !== market || !Array.isArray(data.klines)) throw Error('市场或代码不匹配')
  return normalize(data.klines.map(row => row.split(',')), through, '东方财富')
}

// A suspended fund may have no bar for 'through'. Keep its actual date for display.
export async function fetchETFBars(fund, through, request = fetch) {
  if (!validDay(through) || !/^\d{6}$/.test(fund?.code) || !['sh','sz'].includes(fund.exchange)) {
    throw Error('ETF 市场、证券代码或日期无效')
  }
  const errors = []
  let best
  for (const load of [tencent, eastmoney]) {
    try {
      const bars = await load(fund, through, request)
      if (bars.at(-1)[0] === through) return bars
      if (!best || bars.at(-1)[0] > best.at(-1)[0]) best = bars
    } catch (err) {
      errors.push(err.message)
    }
  }
  if (best) return best
  throw Error(fund.code + ' 读取 ETF 日线失败：' + errors.join(' / '))
}
