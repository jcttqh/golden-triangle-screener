import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchETFList} from './scripts/etf-list.mjs'

// Short synthetic pages exercise out-of-order, partial and duplicate responses.
function feed(change = () => {}) {
  return async (url, options) => {
    const {hostname, searchParams: params} = new URL(url)
    if (hostname === 'query.sse.com.cn') {
      assert.equal(params.get('sqlId'), 'FUND_LIST')
      assert.equal(params.get('fundType'), '00')
      assert.ok(options.headers.Referer.includes('www.sse.com.cn'))
      const page = +params.get('pageHelp.pageNo')
      const pageHelp = {pageNo: page, pageCount: 2, pageSize: 800, total: 801}
      const result = Array.from({length: page === 1 ? 800 : 1}, (_, i) => ({
        fundType: '00', fundCode: String(510000 + 800 * (page - 1) + i),
        secNameFull: '跨境ETF示例', fundAbbr: '跨境'
      }))
      if (page === 2) result[0] = {fundType: '00', fundCode: '511880', fundAbbr: '货币ETF'}
      change('sh', page, result, pageHelp)
      return {ok: true, json: () => ({result, pageHelp})}
    }
    assert.equal(hostname, 'www.szse.cn')
    assert.equal(params.get('selectJjlb'), 'ETF')
    const page = +params.get('PAGENO')
    const metadata = {
      catalogid: '1105', tabkey: 'tab1', recordcount: 601, pageno: page,
      pagecount: 4, pagesize: 200, subname: '2026-12-11 '
    }
    const data = Array.from({length: page === 4 ? 1 : 200}, (_, i) => ({
      jjlb: 'ETF', sys_key: '<a><u>' + (158000 + (page - 1) * 200 + i) + '</u></a>',
      jjjcurl: '<a href="/notice"><u>黄金ETF示例</u></a>'
    }))
    change('sz', page, data, metadata)
    return {ok: true, json: () => [{data, metadata}]}
  }
}

test('合并沪深 ETF 所有分页，保留货币 ETF 和 158 系列，使用扩位简称并清理链接', async () => {
  const list = await fetchETFList(feed())
  assert.equal(list.length, 1402)
  assert.deepEqual(list[0], {code: '158000', name: '黄金ETF示例', exchange: 'sz'})
  assert.deepEqual(list[601], {code: '510000', name: '跨境ETF示例', exchange: 'sh'})
  assert.deepEqual(list.at(-1), {code: '511880', name: '货币ETF', exchange: 'sh'})
})

test('清单总数、分页、更新日期或唯一性异常时拒绝整批数据', async () => {
  for (const change of [
    (rows, meta) => { meta.recordcount = 100 },
    (rows, meta) => { meta.subname = '2026-12-10' },
    (rows, meta) => { meta.pageno = 1 },
    rows => rows.pop(),
    rows => { rows[0].sys_key = '158000' },
    rows => { rows[0].jjjcurl = '<u></u>' },
    rows => { rows[0].jjlb = 'LOF' }
  ]) {
    await assert.rejects(fetchETFList(feed((market, page, rows, meta) => {
      if (market === 'sz' && page === 3) change(rows, meta)
    })), /深交所/)
  }
  await assert.rejects(fetchETFList(feed((market, page, rows) => {
    if (market === 'sh' && page === 1) rows[0].fundType = '01'
  })), /上交所基金类别不符/)
})

test('深交所主站读取中断时，从基金子网第一页重建全部分页', async () => {
  const normal = feed()
  const pages = []
  const list = await fetchETFList(async (url,opts)=>{
    const {hostname,searchParams} = new URL(url)
    if(hostname==='www.szse.cn' && searchParams.get('PAGENO')==='2') throw Error('主站不可用')
    if(hostname==='fund.szse.cn') pages.push(+searchParams.get('PAGENO'))
    return normal(url.replace('fund.szse.cn','www.szse.cn'),opts)
  })
  assert.deepEqual(pages,[1,2,3,4])
  assert.equal(list.length,1402)
})

test('双站断联用备用行情增补新代码，保留官方简称和暂无成交的老代码',async ()=>{
  const normal=feed()
  const saved=await fetchETFList(normal)
  const sources={}
  // The mock backup omits 158000 and adds 158601.
  const symbols=Array.from({length:601},(_,i)=>{
    const code=String(158601-i)
    return {symbol:'sz'+code,code,name:'ETF'}
  })
  symbols.push({symbol:'sh510300',code:'510300',name:'ETF'})
  const list=await fetchETFList(async(url,opts)=>{
    const {hostname,searchParams}=new URL(url)
    if(hostname.endsWith('.szse.cn'))throw Error('网络不可用')
    if(hostname==='vip.stock.finance.sina.com.cn'){
      const start=(+searchParams.get('page')-1)*100
      return new Response(JSON.stringify(symbols.slice(start,start+100)))
    }
    if(hostname==='qt.gtimg.cn'){
      assert.ok(url.endsWith('q=sz158601'))
      return new Response('v_sz158601="51~New ETF~158601~1.23";')
    }
    return normal(url,opts)
  },saved,sources)
  assert.equal(sources.sz,'新浪财经')
  assert.equal(list.length,saved.length+1)
  assert.deepEqual(list[0],saved[0])
  assert.deepEqual(list[1],saved[1])
  assert.equal(list.find(f=>f.code==='158601').name,'New ETF')
})
