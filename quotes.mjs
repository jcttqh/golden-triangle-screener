import { exchangeOf, isETFCode, isSecurityCode, isStockCode } from './symbols.mjs'

const isoDay = /^\d{4}-\d{2}-\d{2}$/

async function readJSON(url, signal, label) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (signal?.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError')
  signal?.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(cancel, 15000)
  try {
    const response = await fetch(url, {
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw new Error(String(response.status))
    return await response.json()
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error
    if (controller.signal.aborted) throw new Error(`${label}请求超时，请稍后重试。`)
    throw new Error(`${label}暂时无法读取，请稍后重试。`, { cause: error })
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}

function toYi(raw) {
  const count = Number(raw)
  return Number.isSafeInteger(count) && count > 0 ? count / 1e8 : null
}

function tradedETFBars(code, bars) {
  const traded = bars.filter(bar => bar[5] !== 0)
  if (!traded.length) throw new Error(`${code} 没有可复核的成交日线。`)
  for (const [i, [date, open, close, high, low, volume]] of traded.entries()) {
    if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
        (i && date <= traded[i - 1][0]) || volume < 0 || low <= 0 ||
        low > Math.min(open, close) || high < Math.max(open, close)) {
      throw new Error(`${code} 的 ETF 日线日期或价量异常。`)
    }
  }
  return traded
}

// 日线为日期、开、收、高、低、成交量（手）。除权日还会附送分红说明，忽略之。
export async function fetchStock(code, signal) {
  code = String(code).trim()
  if (!isSecurityCode(code)) throw new Error('请使用沪深 A 股或 ETF 的 6 位代码。')
  const etf = isETFCode(code)
  const symbol = exchangeOf(code) + code
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${symbol},day,,,280,qfq`
  const payload = await readJSON(url, signal, `${code} 日线`)
  const entry = payload?.data?.[symbol]
  const quote = entry?.qt?.[symbol]
  // Match the snapshot builder. Never label the provider's raw rows as adjusted.
  const raw = etf && !entry?.qfqday?.length && quote?.[2] === code &&
    Array.isArray(entry?.day) && entry.day.every(row => Array.isArray(row) && row.length===6)
  const rows = raw || (!etf && !entry?.qfqday?.length) ? entry?.day : entry?.qfqday
  if (!Array.isArray(rows) || !rows.length || (quote?.[2] && quote[2] !== code)) {
    throw new Error(`未找到 ${code} 的${etf ? '前复权' : ''}日线，请核对证券代码。`)
  }
  // 腾讯的科创板成交量以股计，其他板块以手计。
  const factor = code.startsWith('68') ? 100 : 1
  const bars = rows.map(row => {
    if (!Array.isArray(row) || row.length < 6 || !isoDay.test(row[0]) ||
        row.slice(1, 6).some(x => x == null || !String(x).trim() || !Number.isFinite(Number(x)))) {
      throw new Error(`${code} 的日线数据不完整。`)
    }
    return [row[0], +row[1], +row[2], +row[3], +row[4], +row[5] / factor]
  }).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
  // qt[72] 为流通股数，qt[73] 为总股数。缺失时不根据四舍五入后的市值倒推。
  return { code, name: String(quote?.[1] || code).trim(), floatShares: etf ? null : toYi(quote?.[72]),
    ...(raw ? {raw:true} : {}), bars: etf ? tradedETFBars(code, bars) : bars }
}

async function valuation(query, signal) {
  const params = new URLSearchParams({
    reportName: 'RPT_VALUEANALYSIS_DET', source: 'WEB', client: 'WEB', pageNumber: 1, ...query,
  })
  const url = 'https://datacenter-web.eastmoney.com/api/data/v1/get?' + params
  const { result } = await readJSON(url, signal, '东方财富股票池')
  if (!Array.isArray(result?.data) || !result.data.length) {
    throw new Error('东方财富暂未提供股票池，请稍后重试。')
  }
  return result
}

export async function fetchUniverse(signal) {
  // 先从几只沪深股票确定最新估值日，避免在周末、节假日猜测交易日期。
  const latest = await valuation({
    columns: 'TRADE_DATE', filter: '(SECURITY_CODE in ("000001","600519","600000"))',
    sortColumns: 'TRADE_DATE', sortTypes: -1, pageSize: 1,
  }, signal)
  const date = String(latest.data[0]?.TRADE_DATE).slice(0, 10)
  if (!isoDay.test(date)) throw new Error('股票池日期无效，请稍后重试。')
  const { data, count, pages } = await valuation({
    columns: 'SECURITY_CODE,SECURITY_NAME_ABBR,TRADE_DATE,FREE_SHARES_A',
    filter: `(TRADE_DATE='${date}')(SECURITY_CODE<"700000")`,
    sortColumns: 'SECURITY_CODE', sortTypes: 1, pageSize: 7000,
  }, signal)
  const stocks = new Map()
  for (const row of data) {
    const code = row.SECURITY_CODE
    const name = row.SECURITY_NAME_ABBR?.trim()
    if (isStockCode(code) && name && row.TRADE_DATE?.slice(0, 10) === date) {
      stocks.set(code, { code, name, floatShares: toYi(row.FREE_SHARES_A) })
    }
  }
  const total = Number(count)
  if (pages > 1 || stocks.size !== total || !total) {
    throw new Error(`沪深股票池不完整，仅收到 ${stocks.size} / ${count} 只，请稍后重试。`)
  }
  return { stocks: [...stocks.values()], date, total }
}

// 东方财富独立复核。K 线接口不带流通股本，调用方只能匹配同日股本。
export async function fetchEastmoney(code, signal) {
  if (!isSecurityCode(code)) throw new Error('请使用沪深 A 股或 ETF 的 6 位代码。')
  const market = exchangeOf(code) === 'sh' ? 1 : 0
  const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + market + '.' + code +
    '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56&klt=101&fqt=1&end=20500101&lmt=280'
  const { data } = await readJSON(url, signal, '东方财富 ' + code + ' 日线')
  if (data?.code !== code || data.market !== market || !Array.isArray(data.klines) || !data.klines.length) {
    throw new Error('东方财富未返回匹配的日线，请核对代码。')
  }
  const bars = data.klines.map(line => {
    const [date, ...values] = String(line).split(',')
    if (!isoDay.test(date) || values.length !== 5 || values.some(v => !v.trim() || !Number.isFinite(+v))) {
      throw new Error('东方财富日线缺少有效价格或成交量。')
    }
    return [date, ...values.map(Number)]
  })
  return { code, name: data.name || code, floatShares: null,
    bars: isETFCode(code) ? tradedETFBars(code, bars) : bars.filter(row => row[5] > 0) }
}
