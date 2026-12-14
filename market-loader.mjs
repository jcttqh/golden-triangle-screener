// The deadline includes consuming the body. Some webviews deliver headers and
// then never finish a large response, even after a connection change.
export async function readJSON(url, {timeout=12000, controller=new AbortController(), request=fetch}={}) {
  let timer
  const deadline = new Promise((_,reject)=>{
    timer=setTimeout(()=>{
      reject(Error('行情读取超时'))
      controller.abort()
    },timeout)
  })
  try {
    const reading=async()=>{
      const response=await request(url,{signal:controller.signal,cache:'no-cache',credentials:'omit'})
      if(!response.ok)throw Error('HTTP '+response.status)
      return response.json()
    }
    return await Promise.race([reading(),deadline])
  } finally { clearTimeout(timer) }
}

function validate(data) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(data?.date) || !Array.isArray(data.items) ||
     !data.items.length || !data.items.every(s=>/^\d{6}$/.test(s?.code) && Array.isArray(s.spark))) {
    throw Error('行情格式异常')
  }
  return data
}

const file='./data/market.json'
const storeName='golden-triangle-public-market-v1'

// Cache only a successfully rendered public snapshot. No Supabase sessions,
// watchlists or imported data go into this cache. Storage is optional.
export async function rememberMarket(data) {
  try {
    const cache=await caches.open(storeName)
    await cache.put(file,new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}}))
  } catch { /* Disabled storage or storage quota. */ }
}
async function readCache() {
  const cache=await caches.open(storeName)
  const response=await cache.match(file)
  return response && validate(await response.json())
}

export async function getMarket({manual=false, onRetry, request, timeout, fallback=readCache}={}) {
  for(let attempt=0;attempt<2;attempt++){
    const url=file+(manual||attempt?'?refresh='+Date.now()+'-'+attempt:'?v=5')
    try {
      const data=validate(await readJSON(url,{request,timeout}))
      return {data,cached:false}
    } catch(error) {
      if(!attempt){onRetry?.();continue}
      let timer
      try {
        const data=await Promise.race([
          fallback(), new Promise(resolve=>{timer=setTimeout(resolve,1500)})
        ])
        if(data)return {data,cached:true}
      } catch { /* Proceed to the visible retry state. */ }
      finally {clearTimeout(timer)}
      throw error
    }
  }
}
