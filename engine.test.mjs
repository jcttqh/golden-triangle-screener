import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, check, defaults, formula } from './engine.mjs'

function series(n = 250, price = 10) {
  const bars = Array.from({ length: n }, (_, i) => [
    new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
    price, price, price, price, 100,
  ])
  return { code: '000001', name: '示例', floatShares: 1.5, bars }
}

function breakout(days = 1) {
  const stock = series()
  stock.bars[0][3] = 22
  for (const bar of stock.bars.slice(-days)) {
    bar[2] = bar[3] = 11
  }
  stock.bars.at(-1)[5] = 200
  return stock
}

test('第 250 日可计算，前一日仍缺历史，输入不得乱序、重复或包含非法行情', () => {
  assert.throws(() => analyze(series(249)), /不足 250/)
  const a = series()
  assert.doesNotThrow(() => analyze(a))
  a.bars[1][0] = a.bars[0][0]
  assert.throws(() => analyze(a), /日期/)
  a.bars.reverse()
  assert.throws(() => analyze(a), /日期/)
  const b = series()
  b.bars[0][5] = NaN
  assert.throws(() => analyze(b), /成交量/)
})

test('前复权早期可有负价格，最近两个交易日收盘价仍须为正', () => {
  const stock = breakout()
  stock.bars[1] = [stock.bars[1][0], -3, -2, -1, -4, 100]
  const stats = analyze(stock)
  assert.equal(stats.low, -4)
  assert.equal(stats.high, 22)
  assert.ok(Math.abs(stats.position - 1500 / 26.0001) < 1e-12)
  for (const offset of [-1, -2]) {
    const bad = breakout()
    bad.bars.at(offset)[2] = bad.bars.at(offset)[4] = 0
    assert.throws(() => analyze(bad), /价格/)
  }
})

test('使用完整 250 日的盘中高低价和当日收盘价，不纳入第 251 日以前的数据', () => {
  const stock = breakout()
  stock.bars.unshift(['2024-12-31', 5, 5, 99, 1, 2000])
  const stats = analyze(stock)
  assert.deepEqual(stats, {
    code: '000001', name: '示例', date: stock.bars.at(-1)[0],
    close: 11, change: 10, ma5: 10.2, ma10: 10.1, ma20: 10.05,
    high: 22, low: 10, drop: 50, position: 100 / 12.0001, streak: 1,
    volume: 5 / 3, volumeDate: stock.bars.at(-1)[0], floatShares: 1.5, isST: false,
  })
  assert.deepEqual(check(stats), {
    trend: true, drop: true, position: true, volume: true,
    cap: true, st: true, pass: true,
  })
})

test('多头排列首日从 1 算起，只统计截至当天连续成立的天数', () => {
  for (const days of [1, 2, 3, 4, 5]) {
    const stats = analyze(breakout(days))
    assert.equal(stats.streak, days)
    assert.equal(check(stats).pass, days <= 3)
    assert.equal(check(stats, { days: 1 }).trend, days === 1)
  }
  const stock = breakout(2)
  stock.bars.at(-1)[2] = stock.bars.at(-1)[4] = 9
  assert.equal(analyze(stock).streak, 0)
  assert.equal(check(analyze(stock)).trend, false)
})

test('均线严格大于，价格持平时无浮点误判，区间宽度为零也能计算', () => {
  const stats = analyze(series(250, 10.13))
  assert.equal(stats.streak, 0)
  assert.equal(stats.ma5, stats.ma10)
  assert.equal(stats.ma10, stats.ma20)
  assert.equal(stats.position, 0)
  assert.equal(stats.drop, 0)
  assert.equal(stats.volume, 0)
  assert.equal(stats.volumeDate, null)
  const stock = series(250, 10.13)
  stock.bars[0][3] = 20.26
  assert.equal(analyze(stock).drop, 50)
})

test('三天内取比昨日放量且当日五日均量倍数最大的那天，三天前的放量忽略', () => {
  const stock = series()
  const set = values => values.forEach((v, i) => { stock.bars.at(i - values.length)[5] = v })
  set([100, 100, 100, 100, 300, 300, 301])
  let stats = analyze(stock)
  assert.equal(stats.volume, 1500 / 700)
  assert.equal(stats.volumeDate, stock.bars.at(-3)[0])
  set([100, 100, 100, 500, 499, 498, 497])
  stats = analyze(stock)
  assert.equal(stats.volume, 0)
  assert.equal(stats.volumeDate, null)
  set([0, 0, 0, 0, 0, 0, 10])
  assert.equal(analyze(stock).volume, 5)
  set([0, 0, 0, 0, 0, 0, 0])
  assert.equal(analyze(stock).volume, 0)
  set([100, 100, 0.15, 0.3, 0.45, 0.15, 0.45])
  assert.equal(analyze(stock).volume, 1.5)
  assert.equal(check(analyze(stock)).volume, false)
})

test('跌幅含等号，位置、量能、流通盘都不含等号，筛选前不四舍五入', () => {
  const stats = analyze(breakout())
  assert.equal(check(stats, { drop: 50 }).drop, true)
  assert.equal(check(stats, { drop: 50.000001 }).drop, false)
  assert.equal(check({ ...stats, position: 35 }).position, false)
  assert.equal(check({ ...stats, position: 34.99999 }).position, true)
  assert.equal(check({ ...stats, volume: 1.5 }).volume, false)
  assert.equal(check({ ...stats, volume: 1.50001 }).volume, true)
  assert.equal(check(stats, { cap: 1.5 }).cap, false)
  assert.equal(check(stats, { cap: 1.50001 }).cap, true)
  for (const floatShares of [null, 0, undefined]) {
    assert.equal(check({ ...stats, floatShares }, { cap: 10 }).cap, false)
    assert.equal(check({ ...stats, floatShares }).cap, true)
  }
})

test('ST 及退市风险警示按名称前缀识别，默认不过滤', () => {
  const stock = breakout()
  for (const name of ['ST示例', '*ST示例', '＊ＳＴ示例', 'SST示例', 'S*ST示例']) {
    const stats = analyze({ ...stock, name })
    assert.equal(stats.isST, true)
    assert.equal(check(stats).pass, true)
    assert.equal(check(stats, { excludeST: true }).pass, false)
  }
  assert.equal(analyze({ ...stock, name: '示例ST' }).isST, false)
})

test('默认公式与原文一致，修改参数后同步导出通达信表达式', () => {
  assert.equal(formula(defaults), `MA5:=MA(C,5);
MA10:=MA(C,10);
MA20:=MA(C,20);
DT:=MA5>MA10 AND MA10>MA20;
NEWDT:=DT AND BARSLAST(NOT(DT))<=3;
DIED:=(HHV(H,250)-C)/HHV(H,250)*100>=50;
POS:=(C-LLV(L,250))/(HHV(H,250)-LLV(L,250)+0.0001)*100;
LOWPOS:=POS<35;
VOLUP:=EXIST(V>MA(V,5)*1.5 AND V>REF(V,1),3);
XG:NEWDT AND DIED AND LOWPOS AND VOLUP;`)
  const custom = formula({ days: 1, drop: 40, position: 25, volume: 2, cap: 9.8, excludeST: true })
  for (const part of ['BARSLAST(NOT(DT))<=1;', '*100>=40;', 'POS<25;', 'V>MA(V,5)*2 ',
    'FINANCE(7)/100000000<9.8', "NOT(NAMELIKE('ST') OR NAMELIKE('*ST')"]) {
    assert.ok(custom.includes(part), part)
  }
  assert.throws(() => formula({ days: NaN }), /阈值/)
})
