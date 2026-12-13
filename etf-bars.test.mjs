import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchETFBars } from './scripts/etf-bars.mjs'

const fund = {code:'510300',exchange:'sh'}
const through = '2026-12-11'
const bar = [through,4.060,4.067,4.075,4.025,10973909]
const ok = body => ({ok:true, json:async()=>body})
const tx = (rows, code='510300') => ok({data:{sh510300:{
  qt:{sh510300:['1','沪深300ETF',code]},qfqday:rows
}}})
const em = (rows,code='510300',market=1) => ok({data:{market,code,klines:rows.map(row=>row.join(','))}})
const previous = ['2026-12-10',4.1,4.093,4.1,4.01,125]
const next = ['2026-12-14',4.1,4.11,4.16,4.07,123]

test('ETF 日线保留三位价格、前复权与成交量手数，忽略附加字段和指定日之后的行情',async()=>{
  const urls=[]
  const bars=await fetchETFBars(fund,through,async url=>{
    urls.push(url)
    return tx([['2026-12-09',0,0,0,0,0],previous,[...bar.map(String),{dividend:1}],next])
  })
  assert.deepEqual(bars,[previous,bar])
  assert.equal(bars.source,'腾讯财经')
  assert.equal(urls.length,1)
  assert.match(urls[0],/sh510300,day,,2026-12-11,300,qfq$/)
  assert.equal(JSON.stringify(bars),JSON.stringify([previous,bar]))
})

test('主源异常、报价过期或非复权时，使用匹配市场的完整备选日线，不拼接来源',async()=>{
  for(const primary of [
    {ok:false,status:502}, tx([previous]),tx([bar],'510500'),tx([bar,bar]),
    tx([bar,previous]),tx([[through,4,4,3,2,1]]),tx([[through,4,4,5,null,1]]),
    tx([['2026-11-31',4,4,5,3,1]]), ok({data:{sh510300:{day:[bar]}}})
  ]){
    const bars=await fetchETFBars(fund,through,async url=>url.includes('gtimg')?primary:em([bar]))
    assert.deepEqual(bars,[bar])
    assert.equal(bars.source,'东方财富')
  }
})

test('深市新品种仅有一根 K 线也能显示，成交量不除以 100',async()=>{
  const urls=[]
  const row=[through,2.300,2.338,2.361,2.280,62400478]
  const bars=await fetchETFBars({code:'159915',exchange:'sz'},through,async url=>{
    urls.push(url)
    if(url.includes('gtimg'))throw Error('timeout')
    return em([row],'159915',0)
  })
  assert.match(urls[0],/sz159915/)
  assert.match(urls[1],/secid=0\.159915&.*fqt=1&end=20261211/)
  assert.deepEqual(bars,[row])
})

test('无当日成交返回最近实际报价；错市场或双源均无有效报价时抛错',async()=>{
  const older=['2026-12-09',4.1,4.1,4.12,4,1]
  const read=async(a,b)=>fetchETFBars(fund,through,async url=>url.includes('gtimg')?a:b)
  assert.deepEqual(await read(tx([older]),em([previous])),[previous])
  assert.deepEqual(await read(tx([previous]),em([older])),[previous])
  assert.deepEqual(await read(tx([previous]),em([bar],'510300',0)),[previous])
  await assert.rejects(read(tx([]),em([bar],'510300',0)),/读取 ETF 日线失败/)
  await assert.rejects(read(tx([next]),em([next])),/截至指定日期无成交/)
  await assert.rejects(fetchETFBars(fund,'2026-02-29'),/日期无效/)
})

test('300 根历史日线截取最近 280 根',async()=>{
  const raw = Array.from({length:300},(_,i)=>[
    new Date(Date.parse(through)-(299-i)*86400000).toISOString().slice(0,10),4,4,5,3,1
  ])
  const bars=await fetchETFBars(fund,through,async()=>tx(raw))
  assert.deepEqual(bars,raw.slice(-280))
})

test('腾讯前复权请求只返回 day 时，核对代码与事件并标明原始口径', async () => {
  const day = rows => ok({data:{sh510300:{
    qt:{sh510300:['1','沪深300ETF','510300']}, day:rows
  }}})
  const read = rows => fetchETFBars(fund,through,async url=>url.includes('gtimg')?day(rows):em([previous,bar]))
  const plain=await read([bar])
  assert.equal(plain.source,'腾讯财经（原始日线）')
  assert.deepEqual(plain,[bar])
  const event=await read([[...bar,{dividend:1}]])
  assert.equal(event.source,'东方财富')
  assert.deepEqual(event,[previous,bar])
  const missing=await read([])
  assert.equal(missing.source,'东方财富')
})
