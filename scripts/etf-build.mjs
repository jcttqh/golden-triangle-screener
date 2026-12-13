import { existsSync, readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { setTimeout as wait } from 'node:timers/promises'
import { fundSummary } from '../engine.mjs'
import { exchangeOf, isETFCode } from '../symbols.mjs'
import { fetchETFList } from './etf-list.mjs'
import { fetchETFBars } from './etf-bars.mjs'

const cacheFile = '.cache/etf.json.gz'
function readCache(date) {
  for (const file of [cacheFile, new URL('etf-seed.json.gz',import.meta.url)]) {
    if (!existsSync(file)) continue
    const saved = JSON.parse(gunzipSync(readFileSync(file)))
    if (saved.date <= date) return saved
  }
  return {list:[], series:{}}
}

// A close may be appended only to a contiguous series on the same adjustment basis.
// Check the exchange, code, date, close timestamp, reference price and OHLCV.
export function appendClose(fund, history, line, date, previous) {
  const {code,exchange} = fund
  const last = history?.bars.at(-1)
  const f = line.split('~')
  if (!last || last[0] !== previous || !f[0].startsWith('v_'+exchange+code+'="') ||
      f[2] !== code || !/^\d{14}$/.test(f[30]) || f[30].slice(0,8) !== date.replaceAll('-','') ||
      f[30].slice(8) < '150000' || Number(f[4]) !== last[2]) return null
  const [o,c,h,l,v] = [5,3,33,34,6].map(i => Number(f[i]))
  if (![o,c,h,l,v].every(n => Number.isFinite(n) && n > 0) ||
      h < Math.max(o,c) || l > Math.min(o,c) || v !== Number(f[36])) return null
  const source = history.source.startsWith('东方财富') ? '东方财富历史 · 腾讯财经收盘' : history.source
  return {source, bars:[...history.bars.slice(-279), [date,o,c,h,l,v]]}
}

async function dailyUpdates(funds, saved, date, previous) {
  const updated = {}
  if (!previous || saved.date !== previous) return updated
  // Small, sequential, batched requests avoid downloading a full year per fund every day.
  for (let start=0; start<funds.length; start+=60) {
    const batch = funds.slice(start,start+60)
    const symbols = batch.map(f => f.exchange+f.code).join(',')
    try {
      const res = await fetch('https://qt.gtimg.cn/q='+symbols,{signal:AbortSignal.timeout(6500),redirect:'error'})
      if (!res.ok) throw Error('HTTP '+res.status)
      const text = new TextDecoder('gb18030').decode(await res.arrayBuffer())
      for (const part of text.split(';')) {
        const line = part.trim()
        const fund = batch.find(f => line.startsWith('v_'+f.exchange+f.code+'='))
        if (!fund) continue
        const next = appendClose(fund,saved.series[fund.code],line,date,previous)
        if (next) updated[fund.code] = next
      }
    } catch (e) {
      console.warn('批量快照不可用，将按代码补全',e.message)
    }
    await wait(150)
  }
  return updated
}

export async function buildETF(date, previous, charts) {
  const saved = readCache(date)
  let list, listDate, fallback = false, sources = {}
  try {
    list = await fetchETFList(fetch,saved.list,sources)
    listDate = new Date(Date.now()+8*3600000).toISOString().slice(0,10)
    for (const f of list) {
      if (!isETFCode(f.code) || f.exchange !== exchangeOf(f.code) || charts.has(f.code))
        throw Error('需核对新增 ETF 代码或市场 '+f.code)
    }
    if (list.length < saved.list.length*0.97) throw Error('ETF 清单数量异常下降')
  } catch (error) {
    if (!saved.list.length) throw error
    list = saved.list
    sources = saved.sources || {}
    listDate = saved.listDate
    fallback = true
    console.warn('::warning::使用 '+listDate+' 的 ETF 清单。'+error.message)
  }
  const series = await dailyUpdates(list,saved,date,previous)
  const queue = []
  for (const fund of list) {
    const prior = saved.series[fund.code]
    if (prior?.bars.at(-1)?.[0] === date) series[fund.code] = prior
    if (!series[fund.code]) queue.push(fund)
  }
  console.log('ETF 清单', list.length, '只，需单独核对日线',queue.length,'只。')
  let failures = 0
  await Promise.all(Array.from({length:5},async () => {
    while (queue.length) {
      const fund = queue.shift()
      const prior = saved.series[fund.code]
      try {
        const bars = await fetchETFBars(fund,date)
        if (prior && prior.bars.at(-1)[0] > bars.at(-1)[0]) throw Error('日期回退 '+fund.code)
        series[fund.code] = {source:bars.source,bars}
      } catch (error) {
        if (++failures <= 10) console.warn(fund.code, error.message)
        if (prior) series[fund.code] = prior
      }
      await wait(300)
    }
  }))
  const etf = {total:list.length,sh:0,sz:0,ready:0,short:0,outdated:0,missing:0,listDate,fallback,sources}
  const items = list.map(fund => {
    const {bars=[],source=null} = series[fund.code] || {}
    const item = fundSummary(fund,bars,date,source)
    etf[fund.exchange]++
    etf[item.status]++
    if (bars.length) charts.set(fund.code,JSON.stringify(bars))
    return item
  })
  console.log(date, 'ETF',etf)
  if (etf.ready+etf.short < etf.total*0.95) throw Error('ETF 同日覆盖率不足 95%，保留已发布快照。')
  mkdirSync('.cache',{recursive:true})
  writeFileSync(cacheFile+'.tmp',gzipSync(JSON.stringify({date,list,listDate,series,sources})))
  renameSync(cacheFile+'.tmp',cacheFile)
  return {items,etf}
}
