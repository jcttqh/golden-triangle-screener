import { icon } from './icons.mjs'
import { repository } from './portfolio.mjs?v=4'
import { defaults } from './engine.mjs'

const $=id=>document.getElementById(id)
const labels={guest:'登录',loading:'同步中',saving:'保存中',ready:'账户',error:'同步异常'}
const errors={
  invalid_credentials:'邮箱或密码不正确，请重试。',
  email_not_confirmed:'请先在邮箱里完成验证，再登录。',
  email_address_invalid:'请检查邮箱地址，或改用 GitHub 登录。',
  email_address_not_authorized:'当前只能向项目团队成员发信。请使用 GitHub 登录。',
  user_already_exists:'邮箱已注册，可以直接登录。',
  weak_password:'密码强度不足，请增加长度并混合字母和数字。',
  same_password:'新密码不能与旧密码相同。',
  signup_disabled:'当前暂未开放注册。',
  over_email_send_rate_limit:'邮件发送次数已达上限，请稍后再试。',
  over_request_rate_limit:'操作太频繁，请稍后再试。',
  otp_expired:'链接已过期，请重新申请。',
  unexpected_failure:'服务暂时不可用。若未收到邮件，请联系站点管理员检查发信配置。'
}
const msg=e=>/email address not authorized/i.test(e?.message)?errors.email_address_not_authorized:errors[e?.code]||'操作未完成，请检查网络后重试。'
const githubButton='<button type="button" class="gold full" id="githubLogin">使用 GitHub 登录 '+icon('upRight')+'</button>'

// GitHub access is only needed by Supabase during sign-in. Never persist the
// external provider credentials on this origin, which can host other Pages apps.
function authStorage(){
  try{
    const storage=window.localStorage
    return {
      getItem:k=>storage.getItem(k),
      removeItem:k=>storage.removeItem(k),
      setItem(k,value){
        if(value.includes('provider_token')||value.includes('provider_refresh_token')){
          const session=JSON.parse(value)
          delete session.provider_token
          delete session.provider_refresh_token
          value=JSON.stringify(session)
        }
        storage.setItem(k,value)
      }
    }
  }catch{return undefined}
}
const errorBox='<div id="accountError" role="alert"></div>'
const action=(id,text)=>'<button type="button" id="'+id+'">'+text+'</button>'

export function accountUI(portfolio, {modal,toast}) {
  const config=document.querySelector('meta[name="supabase"]')
  let client, pending=false, failed=false, lastSync=0
  const p=portfolio
  const redirectTo=new URL('./',location.href).href
  const open=()=>$('modal').open&&$('accountPanel')
  function panel(title,html) {
    modal(title,'<div id="accountPanel">'+html+'</div>')
  }
  function refresh() {
    const label=labels[p.state]
    $('accountBtn').dataset.state=p.state
    $('accountText').textContent=label
    $('accountBtn').setAttribute('aria-label',label)
    $('syncAlert').hidden=p.state!=='error'
    $('syncMessage').textContent='云端数据可能未更新，请重试。'
    $('syncText').textContent=p.user?({ready:'已同步至云端',error:'同步未完成'}[p.state]||label+'…'):'自选仅保存在当前浏览器'
    $('syncAction').hidden=!config
    $('syncAction').textContent=p.user?'管理账户':'登录同步'
    if(p.state==='ready')lastSync=Date.now()
    if(open()&&$('summary')){
      $('summary').textContent=p.state==='ready'?p.records.size+' 只自选 · 已同步':labels[p.state]
      $('toMerge').disabled=!p.canChange
      $('syncNow').disabled=['loading','saving'].includes(p.state)
    }
  }
  function form(mode='login'){
    const register=mode==='register', forgot=mode==='forgot', reset=mode==='reset'
    const title={login:'登录',register:'创建账户',forgot:'找回密码',reset:'设置新密码'}[mode]
    const primary={login:'登录',register:'注册',forgot:'发送重置邮件',reset:'保存新密码'}[mode]
    panel(title,(reset?'':githubButton+'<div class="authHelp">只请求读取邮箱，无需授权访问仓库。</div><div class="emailDivider">或使用邮箱</div>')+
      '<form id="authForm">'+
      (reset?'<h3>为当前账户设置新密码</h3>':forgot||register?'<div class="mailNotice">当前验证和重置邮件仅发给项目团队成员。其他用户请用 GitHub 登录。</div>':'')+
      (reset?'':'<label for="email">邮箱</label><input type="email" name="email" id="email" autocomplete="email" maxlength="254" required placeholder="name@example.com">')+
      (forgot?'':'<label for="password">'+(reset?'新密码':'密码')+'</label><input type="password" name="password" id="password" autocomplete="'+(register||reset?'new-password':'current-password')+'" required '+(register||reset?'minlength="8" placeholder="至少 8 位"':'placeholder="请输入密码"')+'>')+
      errorBox+'<button class="full '+(reset?'gold':'outline')+'" type="submit">'+primary+'</button></form>'+
      '<div class="accountLinks">'+(reset?'':!forgot&&!register?action('toRegister','创建账户')+action('forgot','忘记密码？'):action('toLogin','返回登录'))+'</div>'+
      (reset?'':'<p>登录后，自选代码、加入时行情、分组、备注和已应用的筛选参数会保存到 Supabase。本机自选可另行导入，日线文件不会上传。</p>'))
    if($('githubLogin'))$('githubLogin').onclick=async e=>{
      const btn=e.currentTarget
      btn.disabled=true
      try{
        const {error}=await client.auth.signInWithOAuth({provider:'github',options:{redirectTo}})
        if(error)throw error
      }catch(e){btn.disabled=false;if($('accountError'))$('accountError').textContent=msg(e)}
    }
    if($('toRegister'))$('toRegister').onclick=()=>form('register')
    if($('toLogin'))$('toLogin').onclick=()=>form()
    if($('forgot'))$('forgot').onclick=()=>form('forgot')
    $('authForm').onsubmit=async e=>{
      e.preventDefault()
      if(pending)return
      const formEl=e.currentTarget,submit=formEl.querySelector('[type=submit]')
      const email=$('email')?.value.trim(), password=$('password')?.value
      const error=$('accountError')
      error.textContent=''
      submit.disabled=pending=true
      submit.textContent='请稍候…'
      try{
        const auth=client.auth
        const {data,error:err}=await (forgot?auth.resetPasswordForEmail(email,{redirectTo}):
          reset?auth.updateUser({password}):register?auth.signUp({email,password,options:{emailRedirectTo:redirectTo}}):
            auth.signInWithPassword({email,password}))
        if(err)throw err
        if(!formEl.isConnected||!open())return
        if(forgot||(register&&!data.session)){
          panel('请查收邮件','<p>'+(forgot?'如果邮箱已注册，请在当前浏览器中打开重置链接。':'请在当前浏览器中打开验证邮件里的链接，再登录。若已注册，请直接登录。')+'</p><button class="gold full" id="returnLogin">返回登录</button>')
          $('returnLogin').onclick=()=>form()
        }else{
          $('modal').close()
          toast(reset?'密码已更新':'已登录，正在读取自选')
        }
      }catch(e){error.textContent=msg(e)}
      finally{pending=submit.disabled=false;submit.textContent=primary}
    }
  }
  function manage(){
    if(!p.user)return form()
    panel('我的账户','<div class="userCard">'+icon('user')+'<div><b id="who"></b><small id="summary"></small></div></div>'+
      '<p>自选和筛选参数随账户保存。退出后切回本机自选，其他设备仍保持登录。</p>'+
      '<button type="button" id="syncNow" class="gold full">'+icon('refresh')+'重新同步</button>'+
      '<button type="button" id="toMerge" class="outline full">导入本机自选或筛选参数</button>'+
      '<div class="accountLinks">'+action('passwordChange','修改密码')+action('logout','退出登录')+'</div>'+errorBox)
    $('who').textContent=p.user.email||'已登录'
    $('summary').textContent=p.state==='ready'?p.records.size+' 只自选 · 已同步':labels[p.state]
    $('toMerge').disabled=!p.canChange
    $('toMerge').onclick=merge
    $('passwordChange').hidden=p.user.app_metadata?.provider==='github'
    $('passwordChange').onclick=()=>form('reset')
    $('syncNow').disabled=['loading','saving'].includes(p.state)
    $('syncNow').onclick=async()=>{
      $('syncNow').disabled=true
      if(await p.sync())toast('已载入云端自选和参数')
      if(open()&&$('syncNow'))manage()
    }
    $('logout').onclick=async e=>{
      const btn=e.currentTarget
      btn.disabled=true
      try{
        const {error}=await client.auth.signOut({scope:'local'})
        if(error)throw error
        if(open())$('modal').close()
        toast('已退出，当前使用本机自选')
      }catch{
        if($('accountError'))$('accountError').textContent='未能退出登录，请检查网络后重试。'
      }finally{btn.disabled=false}
    }
  }
  function merge(){
    const n=p.missing.length
    panel('导入本机数据','<p>导入到 <b id="recipient"></b>。同代码自选保留云端记录。本机数据仍在，使用共用设备时请留意隐私。</p>'+
      '<form id="mergeForm"><label><input type="checkbox" id="mergeStocks" '+(n?'checked':'disabled')+'>合并 '+n+' 只新自选及其备注</label>'+
      '<label><input type="checkbox" id="mergeFilters">用本机筛选参数替换云端参数</label>'+
      errorBox+'<button type="submit" class="gold full">确认导入</button></form>'+
      '<div class="accountLinks">'+action('skip','暂不导入')+'</div>')
    $('recipient').textContent=p.user.email
    $('skip').onclick=()=>$('modal').close()
    $('mergeForm').onsubmit=async e=>{
      e.preventDefault()
      const err=$('accountError'), formEl=e.currentTarget
      const stocks=$('mergeStocks').checked,filters=$('mergeFilters').checked
      if(!stocks&&!filters){err.textContent='请至少选择一项';return}
      formEl.querySelector('[type=submit]').disabled=true
      if(await p.merge(stocks,filters)){
        if(open()&&formEl.isConnected)$('modal').close()
        toast('已导入本机数据')
      }else if(formEl.isConnected){
        err.textContent='未能确认导入结果，请先在账户中重新同步。'
      }
    }
  }
  function account(){
    if(failed){
      panel('暂时无法登录','<p>账户服务加载失败，本机自选仍可使用。</p><button class="outline full" id="retryAuth">刷新重试</button>')
      $('retryAuth').onclick=()=>location.reload()
      return
    }
    if(!client)return toast('账户服务加载中…')
    if(p.user)manage()
    else form()
  }
  async function start(){
    refresh()
    if(!config)return
    $('accountBtn').hidden=false
    $('accountBtn').onclick=$('syncAction').onclick=account
    $('syncRetry').onclick=()=>p.sync()
    try{
      const {createClient}=await import('./supabase.mjs')
      client=createClient(config.content,config.dataset.key,{
        auth:{flowType:'pkce',storage:authStorage(),persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
      })
      client.auth.onAuthStateChange((event,session)=>{
        // Auth callbacks run under the SDK auth lock. Schedule all API calls after it is released.
        setTimeout(async()=>{
          const user=session?.user||null
          const changed=user?.id!==p.user?.id
          if(changed){
            if($('modal').open)$('modal').close()
            if($('drawer').open)$('drawer').close()
            await p.identify(user,user?repository(client,user.id):null)
          }
          if(p.user?.id!==user?.id)return
          if(event==='PASSWORD_RECOVERY'&&user)return form('reset')
          if(user&&changed&&p.canChange&&!$('modal').open&&!$('drawer').open&&event!=='INITIAL_SESSION'&&(
            p.missing.length||(!p.hasFilters&&JSON.stringify(p.guest.filters)!==JSON.stringify(defaults))))merge()
        },0)
      })
      const res=await client.auth.initialize()
      const url=new URL(location.href)
      if(res.error||url.searchParams.has('error')||url.hash.includes('error=')){
        toast('登录未完成或链接已过期，请在原浏览器重试')
        history.replaceState({},'',url.pathname)
      }
      const recheck=()=>{
        if(p.user&&document.visibilityState==='visible'&&!$('modal').open&&!$('drawer').open&&
           (p.state==='error'||Date.now()-lastSync>30000))p.sync()
      }
      document.addEventListener('visibilitychange',recheck)
      window.addEventListener('online',recheck)
    }catch{
      failed=true
      $('accountBtn').dataset.state='error'
    }
  }
  return {start,refresh}
}
