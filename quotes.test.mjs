import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchStock, fetchUniverse } from './quotes.mjs'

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
