import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { appendClose } from './scripts/etf-build.mjs'
import { check, fundSummary } from './engine.mjs'
import { isETFCode, exchangeOf } from './symbols.mjs'

const fund={code:'510300',name:'沪深300ETF',exchange:'sh'}
const date='2026-12-11', previous='2026-12-10'
const history={source:'腾讯财经',bars:[[previous,4.082,4.093,4.11,4.06,3000]]}
const quote=changes=>Object.assign(Array(37).fill(''),{
  0:'v_sh510300="1',2:fund.code,3:'4.067',4:'4.093',5:'4.060',6:'10973909',
  30:'20261211161456',33:'4.075',34:'4.025',36:'10973909'
},changes).join('~')

test('批量收盘只追加连续、已收盘、前收价与代码均匹配的有效成交',()=>{
  const series=appendClose(fund,history,quote(),date,previous)
  assert.deepEqual(series.bars.at(-1),[date,4.06,4.067,4.075,4.025,10973909])
  assert.equal(history.bars.length,1)
  assert.equal(appendClose(fund,history,quote(),date,'2026-12-09'),null)
  for(const change of [{0:'v_sz510300="51'},{2:'510050'},{4:'4.089'},{30:'20261210161456'},
      {30:'20261211145959'},{33:'4.066'},{34:'4.061'},{6:'0',36:'0'},{36:'123'},{3:'-'}]){
    assert.equal(appendClose(fund,history,quote(change),date,previous),null)
  }
})

test('ETF 仅在同日且满 250 根日线时计算四项条件，股票专属限制不影响 ETF',()=>{
  const bars=Array.from({length:250},(_,i)=>[
    new Date(Date.parse(date)-(249-i)*86400000).toISOString().slice(0,10),10,10,10,10,100])
  bars[0][3]=22
  bars[249]=[date,10,11,11,10,200]
  const stats=fundSummary(fund,bars,date)
  assert.equal(stats.status,'ready')
  assert.equal(check(stats,{cap:1,excludeST:true}).pass,true)
  assert.equal(check(stats,{drop:51}).pass,false)
  for(const [status,series,cutoff] of [['short',bars.slice(1),date],['outdated',bars,'2026-12-14'],['missing',[],date]]){
    const partial=fundSummary(fund,series,cutoff)
    assert.equal(partial.status,status)
    assert.equal(partial.drop,null)
    assert.equal(check(partial,{days:60,drop:0,position:100,volume:0.1}).pass,false)
  }
  const single=fundSummary(fund,bars.slice(-1),date)
  assert.deepEqual([single.change,single.ma5,single.close],[null,null,11])
})

test('初始快照覆盖沪深全清单、日期口径和缺失原因正确',()=>{
  const seed=JSON.parse(gunzipSync(readFileSync(new URL('./scripts/etf-seed.json.gz',import.meta.url))))
  const unique=new Set(),counts={ready:0,short:0,outdated:0,missing:0}
  assert.equal(seed.date,date)
  for(const f of seed.list){
    assert.ok(isETFCode(f.code))
    assert.equal(f.exchange,exchangeOf(f.code))
    unique.add(f.code)
    const series=seed.series[f.code]
    const bars=series?.bars||[]
    if(series)assert.ok(['腾讯财经','腾讯财经（原始日线）','东方财富'].includes(series.source))
    assert.ok(bars.length<=280)
    for(const [i,b] of bars.entries()){
      assert.ok(b.length===6 && b[0]<=date && (!i || bars[i-1][0]<b[0]) && b.slice(1).every(n=>Number.isFinite(n)&&n>0))
      assert.ok(b[3]>=Math.max(b[1],b[2]) && b[4]<=Math.min(b[1],b[2]))
    }
    counts[fundSummary(f,bars,date).status]++
  }
  assert.equal(unique.size,1748)
  assert.equal(seed.list.length,unique.size)
  assert.equal(Object.keys(seed.series).length,1746)
  assert.deepEqual(counts,{ready:1355,short:387,outdated:4,missing:2})
})
