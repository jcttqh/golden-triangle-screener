import { build } from 'esbuild'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'

const url=(process.env.SUPABASE_URL||'').trim().replace(/\/$/,'')
const key=(process.env.SUPABASE_PUBLISHABLE_KEY||'').trim()
const out='_site'
await mkdir(out,{recursive:true})
const files=['styles.css','watch.css','app.mjs','account.mjs','portfolio.mjs','watch.mjs','chart.mjs','engine.mjs','icons.mjs','quotes.mjs','table.mjs','symbols.mjs','logo.svg','QlibData-LICENSE.txt']
for(const path of files)await copyFile(path,out+'/'+path)
let html=await readFile('index.html','utf8')
if(url||key){
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)||!/^sb_publishable_[a-zA-Z0-9_-]{15,}$/.test(key))
    throw Error('请同时设置项目 URL 和 sb_publishable_ 开头的公开密钥。禁止使用管理员密钥。')
  const licenses=['@supabase/supabase-js','@supabase/auth-js','@supabase/functions-js','@supabase/realtime-js',
    '@supabase/postgrest-js','@supabase/storage-js','@supabase/phoenix','iceberg-js','tslib']
  const notices=await Promise.all(licenses.map(async pkg=>{
    const file=pkg==='tslib'?'LICENSE.txt':pkg.endsWith('phoenix')?'LICENSE.md':'LICENSE'
    return pkg+'\n'+await readFile('node_modules/'+pkg+'/'+file,'utf8')
  }))
  await writeFile(out+'/licenses.txt',notices.join('\n\n'))
  await build({
    stdin:{contents:"export {createClient} from '@supabase/supabase-js'",resolveDir:process.cwd()},
    banner:{js:'/*! See licenses.txt for dependency licenses */'},outfile:out+'/supabase.mjs',bundle:true,format:'esm',platform:'browser',minify:true,target:'es2020'
  })
  html=html.replace('<!-- cloud -->','<meta name="supabase" content="'+url+'" data-key="'+key+'">')
  await mkdir(out+'/private',{recursive:true})
  const gate=await readFile('private/index.html','utf8')
  await writeFile(out+'/private/index.html',gate.replace('<!-- cloud -->','<meta name="supabase" content="'+url+'" data-key="'+key+'">'))
  await copyFile('private/main.mjs',out+'/private/main.mjs')
  console.log('已启用 Supabase 客户端')
}else console.log('未设置云端配置，启用本机自选')
const policy="default-src 'self'; connect-src 'self' https://web.ifzq.gtimg.cn https://datacenter-web.eastmoney.com https://push2his.eastmoney.com/api/qt/stock/kline/get "+url+"; object-src 'none'; base-uri 'none'; form-action 'self'"
html=html.replace('<meta name="referrer"','<meta http-equiv="Content-Security-Policy" content="'+policy+'">\n  <meta name="referrer"')
await writeFile(out+'/index.html',html)
