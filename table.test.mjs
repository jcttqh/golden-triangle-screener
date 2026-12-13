import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTable, toCSV } from './table.mjs'

const header = '代码,日期,收盘,最高,最低,成交量\n'
const row = '000001,2026-01-02,10,12,8,1200'

test('按股票分组、日期排序，保留负的前复权价格，取最近的名称和流通股本', () => {
  const source = '\uFEFF股票代码,股票名称,交易日期,开盘价,收盘价,最高价,最低价,成交量(手),流通股本（亿股）\r\n' +
    '000001.SZ,"新,名""称",2026/1/5,9,10,11,8,"1,600",12.3\r\n' +
    'sh600000,,2026年1月2日,,10,10,10,0,\r\n' +
    'SZ.000001,旧名,20260102,-4,-3,-2,-5,1.2e3,10\r\n'
  assert.deepEqual(parseTable(source), [
    { code: '000001', name: '新,名"称', floatShares: 12.3,
      bars: [['2026-01-02', -4, -3, -2, -5, 1200], ['2026-01-05', 9, 10, 11, 8, 1600]] },
    { code: '600000', name: '', floatShares: null, bars: [['2026-01-02', 10, 10, 10, 10, 0]] }
  ])
})

test('TSV 英文列、无开盘列、流通股本单位', () => {
  const source = 'ts_code\ttrade_date\tclose\thigh\tlow\tvol\tfloatShares\n300001\t2024-02-29\t3.8\t4\t3\t16\t2.5'
  const [s] = parseTable(source)
  assert.equal(s.floatShares, 2.5)
  assert.deepEqual(s.bars, [['2024-02-29', 3.8, 3.8, 4, 3, 16]])
  const [a] = parseTable('symbol,date,close,high,low,成交量（股）,流通股本(万股)\n' + row + ',25000')
  assert.equal(a.floatShares, 2.5)
  assert.equal(a.bars[0][5], 12)
})

test('拒绝异常代码、缺列、无效日线、日期重复和不完整的 CSV', () => {
  assert.throws(() => parseTable(''), /表头/)
  assert.throws(() => parseTable(header.replace('最高', 'a') + row), /最高/)
  assert.throws(() => parseTable(header + row + '\n' + row), /重复/)
  assert.throws(() => parseTable(header + '"' + row), /双引号/)
  for (const [idx, value, error] of [
    [0, '000001.SH', /代码/], [0, '923456', /代码/], [0, '1', /代码/],
    [1, '2026-02-29', /日期/], [1, '20261131', /日期/], [2, '', /价格/],
    [2, '14', /最高价/], [3, 'NaN', /价格/], [4, '11', /最低价/],
    [5, '-1', /成交量/], [5, 'Infinity', /成交量/], [5, '', /成交量/],
  ]) {
    const cells = row.split(',')
    cells[idx] = value
    assert.throws(() => parseTable(header + cells.join(',')), error)
  }
})

test('导出保留逗号、双引号和数字，避免文本被当作公式', () => {
  const csv = toCSV([{ key: 'p', label: '涨跌幅', unit: '%' }, { key: 'q', label: '备注' }], [
    { code: '000001', name: '=test("a",3)', values: { p: -2.3, q: '@SUM' } }
  ])
  assert.equal(csv, '\uFEFF"代码","名称","涨跌幅(%)","备注"\r\n"000001","\'=test(""a"",3)",-2.3,"\'@SUM"')
})

test('导入沪深 ETF 时识别市场和份额单位，过滤零成交，忽略流通股本', () => {
  const source = '基金代码,基金简称,日期,收盘,最高,最低,成交量(份),流通股本\n' +
    'SH510300,沪深300ETF,2026-12-10,0,0,0,0,100\n' +
    '510300.SS,沪深300ETF,2026-12-11,4.067,4.075,4.025,1500,100\n' +
    '159915.SZ,创业板ETF,2026-12-11,2.338,2.361,2.28,1.2万份,0'
  assert.deepEqual(parseTable(source), [
    { code: '510300', name: '沪深300ETF', floatShares: null, bars: [['2026-12-11', 4.067, 4.067, 4.075, 4.025, 15]] },
    { code: '159915', name: '创业板ETF', floatShares: null, bars: [['2026-12-11', 2.338, 2.338, 2.361, 2.28, 120]] },
  ])
  for (const code of ['SZ510300', '159915.SH', '159915.SS', '510300.SZ', '160001']) {
    assert.throws(() => parseTable(header + row.replace('000001', code)), /代码/)
  }
  assert.throws(() => parseTable(header + '510300,2026-12-11,4,4,4,0'), /成交量/)
})
