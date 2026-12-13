import { isETFCode } from './symbols.mjs'

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const validPrice = value => Number.isFinite(value) && value > 0
const addedPrice = (record, stock) => validPrice(record.added_price)
  ? record.added_price.toFixed(isETFCode(record.code || stock?.code) ? 3 : 2) : '—'

export function watchChange(record, stock) {
  if (!validDate(record?.added_on) || !validDate(stock?.date) || stock.date < record.added_on ||
      !validPrice(record.added_price) || !validPrice(stock.close) ||
      (record.code && stock.code && record.code !== stock.code)) return null
  const change = (stock.close - record.added_price) / record.added_price * 100
  return Number.isFinite(change) ? change : null
}

function changeLabel(record, stock) {
  const change = watchChange(record, stock)
  if (change == null) return '<b class="flat">—</b>'
  const value = Number(change.toFixed(2))
  const color = value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
  return `<b class="${color}">${value > 0 ? '+' : ''}${value.toFixed(2)}%</b>`
}

function groupCounts(records) {
  const counts = new Map()
  for (const record of records.values()) {
    const group = record.group_name || ''
    counts.set(group, (counts.get(group) || 0) + 1)
  }
  return counts
}

export function watchToolbar(records, group = null) {
  if (!records.size) return ''
  const counts = groupCounts(records)
  const button = (name, count) => {
    const attr = name === null ? 'data-all-groups' : `data-group="${esc(name)}"`
    const label = name === null ? '全部' : name || '未分组'
    return `<button type="button" ${attr} aria-pressed="${group === name}">${esc(label)}<span>${count}</span></button>`
  }
  return `<div class="watchGroups" role="group" aria-label="按自选分组筛选">
    ${button(null, records.size)}
    ${[...counts].map(([name, count]) => button(name, count)).join('')}
  </div>
  <div class="watchHint">加入后涨跌按两次收盘价计算，不代表实际收益。</div>`
}

export function watchRow(record, stock) {
  const code = record.code || stock?.code
  const date = validDate(record.added_on) ? record.added_on : '日期未知'
  const price = addedPrice(record, stock)
  const reference = date === '日期未知' && price === '—' ? '暂无加入行情' : `${date} · ${price}`
  return `<div class="watchRow">
    <span class="watchTag" title="${esc(record.group_name)}">${esc(record.group_name || '未分组')}</span>
    <span class="watchNote">${esc(record.note || '暂无备注')}</span>
    <span class="watchTrack" title="加入时的行情日、收盘价与加入后涨跌，不代表实际收益">
      <span>${reference}</span><span>加入后 ${changeLabel(record, stock)}</span>
    </span>
    <button type="button" data-edit="${esc(code)}" aria-label="编辑 ${esc(stock?.name || code)} 的分组与备注">编辑</button>
  </div>`
}

export function watchEditor(record, stock, records) {
  const groups = new Set(['重点观察', '短线关注', '中线关注', ...groupCounts(records).keys()])
  groups.delete('')
  const date = validDate(record.added_on) ? record.added_on : '—'
  const price = addedPrice(record, stock)
  return `<form id="watchForm">
    <h3>${esc(stock?.name)} <small>${esc(record.code)}</small></h3>
    <div class="watchStats">
      <span>加入时行情日<b>${date}</b></span>
      <span>加入时收盘<b>${price}</b></span>
      <span>加入后涨跌${changeLabel(record, stock)}</span>
    </div>
    <div class="watchHelp">按当前收盘价与加入时记录的收盘价计算。复权或数据来源变化可能影响结果，不代表实际收益。</div>
    <label for="watchGroup">自选分组 <small>最多 20 字</small></label>
    <input id="watchGroup" name="group_name" maxlength="20" list="watchOptions" autocomplete="off"
      placeholder="选择或输入分组，留空即未分组" value="${esc(record.group_name)}">
    <datalist id="watchOptions">${[...groups].map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>
    <div class="watchPresets" role="group" aria-label="快速选择分组">
      <button type="button" data-preset="">未分组</button>
      ${[...groups].map(name => `<button type="button" data-preset="${esc(name)}">${esc(name)}</button>`).join('')}
    </div>
    <label for="watchNote">自选备注 <small>最多 300 字</small></label>
    <textarea id="watchNote" name="note" maxlength="300" placeholder="记下关注原因或下次要核对的指标">${esc(record.note)}</textarea>
    <div id="watchError" role="alert"></div>
    <button type="submit" class="gold full">保存修改</button>
  </form>`
}
