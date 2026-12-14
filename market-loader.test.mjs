import test from 'node:test'
import assert from 'node:assert/strict'
import { getMarket, readJSON } from './market-loader.mjs'

const sample={date:'2026-12-14',items:[{code:'510300',spark:[4,4.1]}]}
const fresh=()=>Response.json(sample)

test('行情请求不返回或响应正文停滞，会在超时后中止并只重试一次',async()=>{
  const requests=[]
  let retried=0
  const stalled=new Promise(()=>{})
  const request=(url,{signal})=>{
    requests.push({url,signal})
    return requests.length===1?stalled:{ok:true,json:()=>stalled}
  }
  await assert.rejects(getMarket({request,timeout:15,onRetry:()=>retried++,fallback:async()=>null}),/超时/)
  assert.equal(retried,1)
  assert.equal(requests.length,2)
  assert.ok(requests.every(r=>r.signal.aborted))
  assert.notEqual(requests[0].url,requests[1].url)
})

test('请求失败及快照损坏会换新地址再读，成功后不读取缓存',async()=>{
  for(const bad of [()=>{throw Error('网络断开')},()=>new Response('维护中',{status:503}),
                     ()=>new Response('内容中断'),()=>Response.json({...sample,items:[{}]})]){
    let n=0
    const result=await getMarket({request:()=>++n===1?bad():fresh(),fallback:()=>assert.fail('不应使用缓存')})
    assert.equal(n,2)
    assert.deepEqual(result,{data:sample,cached:false})
  }
})

test('请求均失败时明确标注缓存，存储受限时仍可进入重试界面',async()=>{
  const request=async()=>{throw Error('离线')}
  assert.deepEqual(await getMarket({request,fallback:async()=>sample}),{data:sample,cached:true})
  await assert.rejects(getMarket({request,fallback:async()=>{throw Error('缓存不可用')}}),/离线/)
})

test('更换标的时调用方可主动取消旧日线请求',async()=>{
  const controller=new AbortController()
  const request=(url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason))
  })
  const pending=readJSON('k.json',{controller,request})
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
})
