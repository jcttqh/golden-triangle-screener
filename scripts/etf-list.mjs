// Use the exchanges' listed-fund classifications, not name or prefix matches.
// In particular, Shanghai's FUND_LIST type 00 also includes currency ETFs.
const sse = 'https://query.sse.com.cn/commonSoaQuery.do?sqlId=FUND_LIST&fundType=00&isPagination=true'
const szse = 'https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1105&selectJjlb=ETF'

async function read(request, url, headers) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await request(url, {headers, signal: AbortSignal.timeout(10000), redirect: 'error'})
      if (!response.ok) throw Error('HTTP ' + response.status)
      return await response.json()
    } catch (error) {
      if (attempt >= 2) throw Error(new URL(url).hostname + ' 基金清单请求失败：' + error.message)
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)))
    }
  }
}

async function shanghai(request, page) {
  const url = sse + '&pageHelp.pageNo=' + page + '&pageHelp.pageSize=2000&pageHelp.beginPage=' + page +
    '&pageHelp.endPage=' + page + '&pageHelp.cacheSize=1'
  const {result, pageHelp: meta} = await read(request, url, {
    Referer: 'https://www.sse.com.cn/assortment/fund/list/index.shtml'
  })
  const rows = result.map(item => {
    if (item.fundType !== '00') throw Error('上交所基金类别不符')
    return {code: item.fundCode, name: item.secNameFull || item.fundAbbr, exchange: 'sh'}
  })
  return {rows, page: +meta.pageNo, pages: +meta.pageCount, size: +meta.pageSize, total: +meta.total}
}

// SZSE embeds links in the two display columns. Only retain their visible text.
const label = value => String(value ?? '').replace(/<[^>]*>/g, '').trim()

async function shenzhen(request, page) {
  const [{metadata: meta, data}] = await read(request, szse + '&PAGENO=' + page + '&TABKEY=tab1')
  if (meta.catalogid !== '1105' || meta.tabkey !== 'tab1') throw Error('深交所基金列表不符')
  const rows = data.map(item => {
    if (item.jjlb !== 'ETF') throw Error('深交所基金类别不符')
    return {code: label(item.sys_key), name: label(item.jjjcurl), exchange: 'sz'}
  })
  return {
    rows, page: +meta.pageno, pages: +meta.pagecount, size: +meta.pagesize,
    total: +meta.recordcount, asOf: meta.subname?.trim()
  }
}

async function collect(request, readPage, market, minimum) {
  const first = await readPage(request, 1)
  const {total, pages, size, asOf} = first
  if (!Number.isInteger(total) || total < minimum || !Number.isInteger(size) || size < 1 ||
      pages !== Math.ceil(total / size)) throw Error(market + ' ETF 总数或分页异常')
  const records = new Map()
  function accept(result, page) {
    if (result.page !== page || result.total !== total || result.size !== size ||
        result.pages !== pages || result.asOf !== asOf ||
        result.rows.length !== Math.min(size, total - (page - 1) * size)) {
      throw Error(market + ' ETF 第 ' + page + ' 页缺失或版本不一致')
    }
    for (const item of result.rows) {
      const {code, name} = item
      if (typeof code !== 'string' || !/^\d{6}$/.test(code) || records.has(code) ||
          typeof name !== 'string' || !name.trim() || /[<>]/.test(name)) {
        throw Error(market + ' ETF 代码或名称异常：' + code)
      }
      records.set(code, item)
    }
  }
  accept(first, 1)
  for (let start = 2; start <= pages; start += 3) {
    await Promise.all(Array.from({length: Math.min(3, pages - start + 1)}, async (_, index) => {
      const page = start + index
      accept(await readPage(request, page), page)
    }))
  }
  return [...records.values()]
}

// Never publish just one exchange or a response truncated to a single page.
export async function fetchETFList(request = fetch) {
  const [sh, sz] = await Promise.all([
    collect(request, shanghai, '上交所', 800),
    collect(request, shenzhen, '深交所', 600)
  ])
  const list = sh.concat(sz).sort((a, b) => a.code.localeCompare(b.code))
  if (list.some((item, i) => list[i - 1]?.code === item.code)) throw Error('沪深 ETF 代码重复')
  return list
}
