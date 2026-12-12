const $=id=>document.getElementById(id)
const config=document.querySelector('meta[name="supabase"]')
const home=new URL('./',location.href).href
let client,frame,generation=0,owner,lastVerified=0
function clear(){
  generation++
  frame?.remove()
  document.title='私人空间'
  frame=owner=null
  document.querySelector('main').hidden=false
}
function show(text,...buttons){
  clear()
  $('status').textContent=text
  for(const id of ['login','retry','out'])$(id).hidden=!buttons.includes(id)
}
function failed(){show('暂时无法验证访问权限，请稍后重试。','retry','out')}
async function load(session){
  if(!session)return show('请使用获准访问的 GitHub 账号登录。','login')
  if(document.hidden)return
  if(frame&&owner===session.user.id&&Date.now()-lastVerified<30000){
    frame.hidden=false
    return
  }
  show('正在核验访问权限…')
  const current=generation
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),18000)
  try{
    // The API enforces access. No protected document is packaged into the static site.
    const {data,error}=await client.from('private_reports').select('html').eq('id','owner').abortSignal(controller.signal).maybeSingle()
    if(current!==generation)return
    if(error)return failed()
    if(!data?.html)return show('此账号没有访问权限，或内容尚未发布。','retry','out')
    frame=document.createElement('iframe')
    frame.title='私人内容'
    frame.sandbox='allow-scripts allow-downloads'
    frame.referrerPolicy='no-referrer'
    frame.srcdoc=data.html
    frame.hidden=document.hidden
    owner=session.user.id
    lastVerified=Date.now()
    document.querySelector('main').hidden=true
    document.body.append(frame)
  }catch{if(current===generation)failed()}
  finally{clearTimeout(timeout)}
}
async function verify(){
  try{
    const {data,error}=await client.auth.getSession()
    if(error)throw error
    await load(data.session)
  }catch{failed()}
}
async function exit(){
  show('正在退出…')
  try{
    const {error}=await client.auth.signOut({scope:'local'})
    if(error)throw error
    show('已在当前浏览器退出。','login')
  }catch{show('退出失败，请检查网络后再试。','out')}
}
$('retry').onclick=()=>location.reload()
$('out').onclick=exit
$('login').onclick=async()=>{
  try{
    $('login').disabled=true
    const {error}=await client.auth.signInWithOAuth({provider:'github',options:{redirectTo:home}})
    if(error)throw error
  }catch{$('login').disabled=false;show('无法启动登录，请稍后重试。','login')}
}
window.addEventListener('message',e=>{
  if(!frame||e.source!==frame.contentWindow)return
  if(e.data==='sign-out')exit()
  if(e.data==='refresh')location.reload()
  if(e.data?.title&&typeof e.data.title==='string')document.title=e.data.title.slice(0,30)
})
async function start(){
  if(window.top!==window.self||!config)return show('无法在此环境打开。')
  try{
    const {createClient}=await import('../supabase.mjs')
    const storage={
      getItem:key=>localStorage.getItem(key),removeItem:key=>localStorage.removeItem(key),
      setItem(key,v){
        if(v.includes('provider_token')||v.includes('provider_refresh_token')){
          const s=JSON.parse(v)
          delete s.provider_token
          delete s.provider_refresh_token
          v=JSON.stringify(s)
        }
        localStorage.setItem(key,v)
      }
    }
    client=createClient(config.content,config.dataset.key,{
      auth:{flowType:'pkce',storage},
      global:{fetch:(input,init)=>fetch(input,{...init,cache:'no-store'})}
    })
    client.auth.onAuthStateChange((ev,session)=>{
      if(ev==='SIGNED_OUT'||!session)clear()
      if(owner&&session?.user.id!==owner)clear()
      if(ev==='INITIAL_SESSION'||ev==='SIGNED_IN'||ev==='SIGNED_OUT'||ev==='TOKEN_REFRESHED')
        setTimeout(()=>load(session),0)
    })
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden)verify()
      else if(frame)frame.hidden=true
    })
    window.addEventListener('pagehide',clear)
    window.addEventListener('pageshow',e=>{if(e.persisted)verify()})
    const {error}=await client.auth.initialize()
    if(error){history.replaceState({},'',home);show('登录未完成，请重新登录。','login')}
  }catch{show('载入失败，请允许当前网站使用浏览器存储并重试。','retry')}
}
start()
