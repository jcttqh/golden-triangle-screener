export const defaults = Object.freeze({
  days: 3, drop: 50, position: 35, volume: 1.5, cap: null, excludeST: false,
})

// Use the same prefixes in the browser and the exported 通达信 formula.
const stPrefixes = ['ST', '*ST', 'SST', 'S*ST']
const windowSize = 250

export function analyze(stock) {
  const { code, name, bars, floatShares } = stock
  if (!Array.isArray(bars) || bars.length < windowSize) {
    throw new Error(`${code} 的日线不足 250 个交易日，无法计算年内区间。`)
  }

  const last = bars.length - 1
  // Integer price ticks avoid spurious MA crossovers on equal decimal averages.
  const scale = 1e8
  const ticks = value => Math.round(value * scale)
  let high = -Infinity, low = Infinity
  for (let i = 0; i <= last; i++) {
    const [date, open, close, h, l, v] = bars[i]
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (i && date <= bars[i - 1][0])) {
      throw new Error(`${code} 的日期应按 YYYY-MM-DD 升序排列且不重复。`)
    }
    // Corporate actions can shift older adjusted prices below zero.
    if (![open, close, h, l, v].every(Number.isFinite) ||
        (i >= last - 1 && ticks(close) <= 0) ||
        h < Math.max(open, close) || l > Math.min(open, close) || v < 0) {
      throw new Error(`${code} 在 ${date} 的价格或成交量无效。`)
    }
    if (i > last - windowSize) {
      high = Math.max(high, h)
      low = Math.min(low, l)
    }
  }

  function averages(end) {
    let sum = 0, ma5, ma10
    for (let n = 1; n <= 20; n++) {
      sum += ticks(bars[end + 1 - n][2])
      if (n === 5) ma5 = sum / (5 * scale)
      if (n === 10) ma10 = sum / (10 * scale)
    }
    return { ma5, ma10, ma20: sum / (20 * scale) }
  }
  const latest = averages(last)
  let streak = 0
  for (let i = last; i >= 19; i--) {
    const { ma5, ma10, ma20 } = i === last ? latest : averages(i)
    if (!(ma5 > ma10 && ma10 > ma20)) break
    streak++
  }

  // Each candidate uses its own 5-day average, including that day's volume.
  // Scan backwards so ties use the most recent qualifying date.
  let volume = 0, volumeDate = null
  // Volumes imported in shares may be represented as fractional lots.
  const recent = bars.slice(-7).map(bar => bar[5])
  const useShares = recent.every(v => Math.round(v * 100) / 100 === v)
  const volumes = useShares ? recent.map(v => Math.round(v * 100)) : recent
  for (let ago = 0; ago < 3; ago++) {
    const end = volumes.length - 1 - ago
    const v = volumes[end]
    if (v <= volumes[end - 1]) continue
    let sum = 0
    for (let j = end - 4; j <= end; j++) sum += volumes[j]
    const ratio = v * 5 / sum
    if (ratio > volume) {
      volume = ratio
      volumeDate = bars[last - ago][0]
    }
  }

  const [date, , close] = bars[last]
  const prev = ticks(bars[last - 1][2])
  const normalized = String(name ?? '').normalize('NFKC').trim().toUpperCase()
  return {
    code, name, date, close, change: (ticks(close) - prev) * 100 / prev,
    ...latest, streak, high, low,
    drop: (ticks(high) - ticks(close)) * 100 / ticks(high),
    position: (ticks(close) - ticks(low)) * 100 / (ticks(high) - ticks(low) + 0.0001 * scale),
    volume, volumeDate,
    floatShares: Number.isFinite(floatShares) && floatShares > 0 ? floatShares : null,
    isST: stPrefixes.some(prefix => normalized.startsWith(prefix)),
  }
}

// Keep every exchange-listed ETF visible. Missing history never substitutes
// a shorter price range for the strategy's 250 trading days.
export function fundSummary({code, name, exchange}, bars, asOf, source) {
  const count = bars.length
  const last = bars[count - 1]
  const date = last?.[0] ?? null
  const status = !count ? 'missing' : date !== asOf ? 'outdated' : count < windowSize ? 'short' : 'ready'
  const average = n => count < n ? null : bars.slice(-n).reduce((sum,b) => sum + b[2],0) / n
  const stats = status === 'ready' ? analyze({code, name, bars}) : {
    code, name, date, close: last?.[2] ?? null,
    change: count >= 2 ? (last[2] / bars[count - 2][2] - 1) * 100 : null,
    ma5: average(5), ma10: average(10), ma20: average(20),
    streak: null, high: null, low: null, drop: null, position: null, volume: null, volumeDate: null,
  }
  return {
    ...stats, type: 'etf', exchange, source, count, status, floatShares: null, isST: false,
    lastVolume: date===asOf ? last?.[5] ?? 0 : 0,
    spark: bars.slice(-20).map(b => b[2]),
  }
}

export function check(stats, settings = defaults) {
  const s = { ...defaults, ...settings }
  const fund = stats.type === 'etf'
  if (fund && stats.status !== 'ready') {
    return {trend:false, drop:false, position:false, volume:false, cap:true, st:true, pass:false}
  }
  const conditions = {
    trend: stats.streak >= 1 && stats.streak <= s.days,
    drop: stats.drop >= s.drop,
    position: stats.position < s.position,
    volume: stats.volume > s.volume,
    cap: fund || s.cap == null || (stats.floatShares > 0 && stats.floatShares < s.cap),
    st: fund || !s.excludeST || !stats.isST,
  }
  return { ...conditions, pass: Object.values(conditions).every(Boolean) }
}

export function formula(settings = defaults) {
  const s = { ...defaults, ...settings }
  if (!Number.isInteger(s.days) || s.days < 1 ||
      ![s.drop, s.position, s.volume].every(Number.isFinite) ||
      (s.cap != null && !(Number.isFinite(s.cap) && s.cap > 0))) {
    throw new Error('请检查公式中的天数和筛选阈值。')
  }
  const conditions = ['NEWDT', 'DIED', 'LOWPOS', 'VOLUP']
  if (s.cap != null) conditions.push('FINANCE(7)>0', `FINANCE(7)/100000000<${s.cap}`)
  if (s.excludeST) {
    const matches = stPrefixes.map(prefix => `NAMELIKE('${prefix}')`)
    conditions.push(`NOT(${matches.join(' OR ')})`)
  }
  return [
    'MA5:=MA(C,5);',
    'MA10:=MA(C,10);',
    'MA20:=MA(C,20);',
    'DT:=MA5>MA10 AND MA10>MA20;',
    `NEWDT:=DT AND BARSLAST(NOT(DT))<=${s.days};`,
    `DIED:=(HHV(H,250)-C)/HHV(H,250)*100>=${s.drop};`,
    'POS:=(C-LLV(L,250))/(HHV(H,250)-LLV(L,250)+0.0001)*100;',
    `LOWPOS:=POS<${s.position};`,
    `VOLUP:=EXIST(V>MA(V,5)*${s.volume} AND V>REF(V,1),3);`,
    `XG:${conditions.join(' AND ')};`,
  ].join('\n')
}
