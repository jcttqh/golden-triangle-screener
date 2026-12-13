import test from 'node:test'
import assert from 'node:assert/strict'
import { watchToolbar, watchRow, watchEditor, watchChange } from './watch.mjs'

const stock = { code: '000001', name: '示例', date: '2026-12-11', close: 9 }
const record = {
  code: stock.code, group_name: '重点观察', note: '核对量能',
  added_on: '2026-12-04', added_price: 8,
}
const records = new Map([
  [record.code, record],
  ['600001', { code: '600001', group_name: '重点观察' }],
  ['300001', { code: '300001', group_name: '' }],
])

test('跟踪加入自选后的收盘价变化，按百分数返回，显示时保留两位小数', () => {
  assert.equal(watchChange(record, stock), 12.5)
  assert.equal(watchChange(record, { ...stock, date: record.added_on, close: 8 }), 0)
  assert.equal(watchChange(record, { ...stock, close: 6 }), -25)
  const html = watchRow(record, stock)
  for (const text of ['data-edit="000001"', '重点观察', '核对量能', '2026-12-04', '8.00', '+12.50%']) {
    assert.ok(html.includes(text), text)
  }
  assert.match(watchRow(record, { ...stock, close: 7 }), /class="down">-12.50%/)
  assert.match(watchRow(record, { ...stock, close: 7.999999 }), /class="flat">0.00%/)
})

test('ETF 自选列表和编辑器显示三位价格，涨跌仍按两位百分数显示', () => {
  const fund = { ...stock, code: '510300', close: 4.068 }
  const saved = { ...record, code: fund.code, added_price: 4.067 }
  for (const html of [watchRow(saved, fund), watchEditor(saved, fund, records)]) {
    assert.match(html, /4\.067/)
    assert.match(html, /\+0\.02%/)
  }
  assert.match(watchRow({ ...record, code: '159915', added_price: 2.3 }, null), /2\.300/)
  assert.match(watchEditor(record, stock, records), /<b>8\.00<\/b>/)
})

test('不比较代码不匹配、缺失、过早或无效的行情，也不会为旧自选补造价格', () => {
  for (const price of [null, 0, -1, NaN, Infinity, undefined, '8']) {
    assert.equal(watchChange({ ...record, added_price: price }, stock), null)
    assert.equal(watchChange(record, { ...stock, close: price }), null)
  }
  for (const date of [null, '2026-12-03', '2026-12-40', '2026-13-01', '12-11']) {
    assert.equal(watchChange(record, { ...stock, date }), null)
  }
  assert.equal(watchChange({ ...record, added_on: '2026-02-29' }, stock), null)
  assert.equal(watchChange(record, { ...stock, code: '600001' }), null)
  assert.equal(watchChange(record, null), null)
  assert.match(watchRow({ code: stock.code }, stock), /暂无加入行情/)
  assert.doesNotMatch(watchRow(record, null), /NaN|undefined|%/)
})

test('全部和未分组的选择互不混淆，分组去重并统计数量', () => {
  assert.equal(watchToolbar(new Map()), '')
  const toolbar = watchToolbar(records, '')
  assert.match(toolbar, /data-all-groups aria-pressed="false">全部<span>3/)
  assert.match(toolbar, /data-group="" aria-pressed="true">未分组<span>1/)
  assert.match(toolbar, /data-group="重点观察" aria-pressed="false">重点观察<span>2/)
  assert.match(watchToolbar(records, null), /data-all-groups aria-pressed="true"/)
  assert.match(watchToolbar(records, '重点观察'), /data-group="重点观察" aria-pressed="true"/)
  assert.match(toolbar, /不代表实际收益/)
})

test('编辑器保留备注，提供现有分组与常用分组，所有动态内容转义', () => {
  const custom = { ...record, group_name: 'A"><img src=x>', note: '</textarea><script>1</script>&\n第二行' }
  const unsafeStock = { ...stock, name: '<img src=x>' }
  const list = new Map([[custom.code, custom]])
  const editor = watchEditor(custom, unsafeStock, list)
  for (const html of [watchToolbar(list), watchRow(custom, unsafeStock), editor]) {
    assert.doesNotMatch(html, /<img|<script/)
    assert.match(html, /A&quot;&gt;&lt;img src=x&gt;/)
  }
  assert.match(editor, /name="group_name" maxlength="20"/)
  assert.match(editor, /name="note" maxlength="300"/)
  assert.match(editor, /&lt;\/textarea&gt;&lt;script&gt;1&lt;\/script&gt;&amp;\n第二行/)
  assert.match(editor, /data-preset="短线关注"/)
  assert.match(editor, /data-preset="A&quot;/)
  assert.match(editor, /id="watchError"/)
  assert.match(editor, /type="submit"/)
})
