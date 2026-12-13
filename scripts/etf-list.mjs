// Use the exchanges' listed-fund classifications, not name or prefix matches.
// In particular, Shanghai's FUND_LIST type 00 also includes currency ETFs.
const sse = 'https://query.sse.com.cn/commonSoaQuery.do?sqlId=FUND_LIST&fundType=00&isPagination=true'
const szse = '/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1105&selectJjlb=ETF'

async function read(request, url, headers, decode = response => response.json()) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await request(url, {headers, signal: AbortSignal.timeout(10000), redirect: 'error'})
      if (!response.ok) throw Error('HTTP ' + response.status)
      return await decode(response)
    } catch (error) {
      if (attempt >= 2) throw Error(new URL(url).hostname + ' 基金清单请求失败：' + (error.cause?.code || error.message),{cause:error})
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

async function shenzhen(request, page, host='www.szse.cn') {
  const [{metadata: meta, data}] = await read(request, 'https://'+host+szse + '&PAGENO=' + page + '&TABKEY=tab1')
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

async function shenzhenList(request) {
  try {
    return await collect(request, shenzhen, '深交所', 600)
  } catch (err) {
    if (!err.cause) throw err
    // Restart at page one on the exchange's official fund site. Do not mix editions.
    console.warn(err.message,'改用深交所基金子网。')
    const funds = (request, page) => shenzhen(request, page, 'fund.szse.cn')
    return collect(request, funds, '深交所', 600)
  }
}

// The backup quote directory has abbreviated names and can omit funds that
// have yet to trade. Only the exchange may remove or rename an existing ETF.
async function supplementShenzhen(request, saved) {
  const url='https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
  const known=new Map(saved.filter(f=>f.exchange==='sz').map(f=>[f.code,f]))
  const decoder=new TextDecoder('gb18030')
  const incoming=[]
  let previous, complete=false
  // Sorted by symbol descending: all sz pages end at the first sh symbol.
  for(let page=1;page<=30 && !complete;page++){
    const rows=await read(request,url+'?page='+page+'&num=100&sort=symbol&asc=0&node=etf_hq_fund',
      {Referer:'https://vip.stock.finance.sina.com.cn/'},
      async r=>JSON.parse(decoder.decode(await r.arrayBuffer())))
    if(!Array.isArray(rows)||!rows.length)throw Error('备用 ETF 清单缺页')
    for(const {symbol,code,name} of rows){
      if(/^sh5\d{5}$/.test(symbol)){complete=true;break}
      if(!/^15\d{4}$/.test(code)||symbol!=='sz'+code||!name?.trim()||/[<>]/.test(name)||
          (previous && previous<=symbol))throw Error('备用 ETF 清单代码、名称或顺序异常')
      previous=symbol
      incoming.push({code,name:name.trim(),exchange:'sz'})
    }
    if(!complete && rows.length!==100)throw Error('备用 ETF 清单分页不完整')
  }
  const overlap=incoming.filter(f=>known.has(f.code)).length
  if(!complete || incoming.length<600 || overlap<known.size*0.97)throw Error('备用 ETF 清单覆盖不足')
  const added=incoming.filter(f=>!known.has(f.code))
  for(let start=0;start<added.length;start+=60){
    const batch=added.slice(start,start+60)
    const symbols=batch.map(f=>'sz'+f.code).join(',')
    const text=await read(request,'https://qt.gtimg.cn/q='+symbols,{},async r=>decoder.decode(await r.arrayBuffer()))
    for(const line of text.split(';')){
      const [id,name,code]=line.trim().split('~')
      const fund=batch.find(f=>f.code===code)
      if(fund && id.startsWith('v_sz'+code+'="') && name?.trim() && !/[<>]/.test(name)) {
        known.set(code,{...fund,name:name.trim()})
      }
    }
  }
  if(added.some(f=>!known.has(f.code)))
    throw Error('新增深市 ETF 名称未核实')
  return [...known.values()]
}

// Never publish just one exchange or a response truncated to a single page.
export async function fetchETFList(request = fetch, saved = [], sources = {}) {
  const [sh, sz] = await Promise.all([
    collect(request, shanghai, '上交所', 800),
    shenzhenList(request).catch(async error=>{
      if(!saved.length || !error.cause)throw error
      console.warn(error.message,'使用新浪财经 ETF 清单交叉核对深市代码。')
      const funds=await supplementShenzhen(request,saved)
      sources.sz='新浪财经'
      return funds
    })
  ])
  const list = sh.concat(sz).sort((a, b) => a.code.localeCompare(b.code))
  if (list.some((item, i) => list[i - 1]?.code === item.code)) throw Error('沪深 ETF 代码重复')
  return list
}
