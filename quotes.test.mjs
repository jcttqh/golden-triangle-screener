import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchStock, fetchUniverse, fetchEastmoney } from './quotes.mjs'
import { exchangeOf, isETFCode, isSecurityCode, isStockCode } from './symbols.mjs'

function fixture(t, ...responses) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: new URL(url), options })
    return Response.json(responses.shift())
  })
  return calls
}

const day = ['2026-12-11', '10', '11.5', '12', '9', '1305']
test('腾讯前复权日线保留字段顺序和代码前导零，股本采用流通股数', async t => {
  const quote = []
  quote[1] = '平安银行'
  quote[2] = '000001'
  quote[72] = '19405684991'
  quote[73] = '19405918198'
  const calls = fixture(t, { data: { sz000001: {
    qfqday: [day, ['2026-12-10', '9', '10', '11', '8', '800', { dividend: true }]],
    day: [day], qt: { sz000001: quote },
  } } })
  assert.deepEqual(await fetchStock('000001'), {
    code: '000001', name: '平安银行', floatShares: 194.05684991,
    bars: [['2026-12-10', 9, 10, 11, 8, 800], ['2026-12-11', 10, 11.5, 12, 9, 1305]],
  })
  assert.equal(calls[0].url.searchParams.get('param'), 'sz000001,day,,,280,qfq')
  assert.equal(calls[0].options.credentials, 'omit')
})

test('兼容 day，科创板成交量换算为手，缺股本不估算', async t => {
  const calls = fixture(t, { data: { sh688001: { qfqday: [], day: [day] } } })
  const q = await fetchStock('688001')
  assert.equal(q.floatShares, null)
  assert.equal(q.bars[0][5], 13.05)
  assert.equal(calls[0].url.searchParams.get('param'), 'sh688001,day,,,280,qfq')
})

test('代码错误、取消操作、数据不全不会生成虚假行情', async t => {
  const calls = fixture(t, { data: {} }, { data: { sh600519: { day: [[...day.slice(0, 5), null]] } } })
  await assert.rejects(fetchStock('920001'), /沪深/)
  await assert.rejects(fetchStock('000001', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls.length, 0)
  await assert.rejects(fetchStock('600519'), /未找到/)
  await assert.rejects(fetchStock('600519'), /不完整/)
})

const TRADE_DATE = '2026-12-11 00:00:00'
const latest = { result: { data: [{ TRADE_DATE }] } }
const row = { TRADE_DATE, SECURITY_CODE: '000001', SECURITY_NAME_ABBR: '平安银行', FREE_SHARES_A: 19405684991 }

test('按最近估值日期一次获取沪深股票池', async t => {
  const calls = fixture(t, latest, { result: { data: [row], count: 1, pages: 1 } })
  assert.deepEqual(await fetchUniverse(), {
    stocks: [{ code: '000001', name: '平安银行', floatShares: 194.05684991 }], date: '2026-12-11', total: 1,
  })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url.searchParams.get('filter'), '(TRADE_DATE=\'2026-12-11\')(SECURITY_CODE<"700000")')
})

test('不把截断、重复或日期不一致的清单当成完整股票池', async t => {
  fixture(t,
    latest, { result: { data: [row], count: 2, pages: 2 } },
    latest, { result: { data: [row, row], count: 2, pages: 1 } },
    latest, { result: { data: [{ ...row, TRADE_DATE: '2026-12-10' }], count: 1, pages: 1 } },
  )
  for (let i = 0; i < 3; i++) await assert.rejects(fetchUniverse(), /股票池不完整/)
})

test('东方财富日线复核保留复权类型、价格顺序和流通股本缺失状态', async t => {
  const calls=fixture(t,{data:{code:'002297',market:0,name:'博云新材',klines:[
    '2026-12-10,14.07,14.03,14.16,13.55,805270',
    '2026-12-11,13.68,13.87,14.35,13.55,644517',
  ]}})
  assert.deepEqual(await fetchEastmoney('002297'),{code:'002297',name:'博云新材',floatShares:null,bars:[
    ['2026-12-10',14.07,14.03,14.16,13.55,805270],
    ['2026-12-11',13.68,13.87,14.35,13.55,644517],
  ]})
  assert.equal(calls[0].url.searchParams.get('fqt'),'1')
  assert.equal(calls[0].url.searchParams.get('secid'),'0.002297')
})

test('复核时拒绝市场代码不一致和字段缺失',async t=>{
  fixture(t,{data:{code:'600519',market:0,klines:['2026-12-11,1,2,3,1,5']}},
    {data:{code:'600519',market:1,klines:['2026-12-11,1,2,,1,5']}})
  await assert.rejects(fetchEastmoney('600519'),/匹配/)
  await assert.rejects(fetchEastmoney('600519'),/缺少/)
})

test('沪深 ETF 代码与 A 股代码分开校验，交易所匹配证券前缀', () => {
  for (const code of ['158000', '159915', '510300', '520500', '530000', '551000', '560010', '581000']) {
    assert.ok(isETFCode(code) && isSecurityCode(code) && !isStockCode(code))
    assert.equal(exchangeOf(code), code.startsWith('15') ? 'sz' : 'sh')
  }
  for (const code of ['000001', '300001', '600519', '688001']) {
    assert.ok(isStockCode(code) && isSecurityCode(code) && !isETFCode(code))
    assert.equal(exchangeOf(code), code.startsWith('6') ? 'sh' : 'sz')
  }
  for (const code of ['51030', '5103000', '500001', '160001', '540000', '590000', '920001', null, 510300, ['510300']]) {
    assert.equal(isSecurityCode(code), false)
  }
})

const etfBar = ['2026-12-11', 4.06, 4.067, 4.075, 4.025, 10973909]
const noTrading = ['2026-12-10', 0, 0, 0, 0, 0]
test('腾讯复核沪市 ETF 只计成交日，保留三位价格和手数，不把基金份额当作股本', async t => {
  const quote = ['1', '沪深300ETF', '510300']
  quote[72] = '300000000'
  const calls = fixture(t, { data: { sh510300: {
    qfqday: [noTrading.map(String), etfBar.map(String)], qt: { sh510300: quote },
  } } })
  assert.deepEqual(await fetchStock('510300'), {
    code: '510300', name: '沪深300ETF', floatShares: null, bars: [etfBar],
  })
  assert.equal(calls[0].url.searchParams.get('param'), 'sh510300,day,,,280,qfq')
})

test('腾讯 ETF 拒绝身份未核实的原始日线、无成交和价量异常的数据', async t => {
  const response = rows => ({ data: { sz159915: { qfqday: rows, day: [day] } } })
  const calls = fixture(t, response([]), response([noTrading]), response([etfBar, etfBar]),
    response([['2026-12-11', 4, 4, 3, 3, 1]]))
  await assert.rejects(fetchStock('159915'), /前复权/)
  await assert.rejects(fetchStock('159915'), /成交/)
  await assert.rejects(fetchStock('159915'), /异常/)
  await assert.rejects(fetchStock('159915'), /异常/)
  assert.equal(calls[0].url.searchParams.get('param'), 'sz159915,day,,,280,qfq')
})

test('东方财富复核沪深 ETF 按交易所请求前复权日线，允许只有一根有效日线', async t => {
  const response = (code, market, rows) => ({ data: { code, market, klines: rows.map(r => r.join(',')) } })
  const calls = fixture(t, response('159915', 0, [noTrading, etfBar]), response('510300', 1, [etfBar]),
    response('510300', 0, [etfBar]), response('159915', 0, [noTrading]))
  for (const [code, market] of [['159915', 0], ['510300', 1]]) {
    const result = await fetchEastmoney(code)
    assert.deepEqual(result.bars, [etfBar])
    assert.equal(result.floatShares, null)
    assert.equal(calls.at(-1).url.searchParams.get('secid'), market + '.' + code)
    assert.equal(calls.at(-1).url.searchParams.get('fqt'), '1')
  }
  await assert.rejects(fetchEastmoney('510300'), /匹配/)
  await assert.rejects(fetchEastmoney('159915'), /成交/)
})

test('腾讯 ETF 无复权事件标记且行情代码正确时按原始日线标注',async t=>{
  const entry = {day:[etfBar],qt:{sh510300:['1','沪深300ETF','510300']}}
  fixture(t,{data:{sh510300:entry}},
    {data:{sh510300:{...entry,day:[[...etfBar,{event:'dividend'}]]}}})
  const result=await fetchStock('510300')
  assert.equal(result.raw,true)
  assert.deepEqual(result.bars,[etfBar])
  await assert.rejects(fetchStock('510300'),/前复权/)
})
