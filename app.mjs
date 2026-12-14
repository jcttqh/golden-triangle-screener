import { analyze, check, defaults, formula, fundSummary } from './engine.mjs?v=4'
import { exchangeOf, isETFCode, isSecurityCode } from './symbols.mjs'
import { fetchStock, fetchEastmoney } from './quotes.mjs?v=4'
import { parseTable, toCSV } from './table.mjs?v=4'
import { drawChart, syncPeriods } from './chart.mjs?v=4'
import { icon } from './icons.mjs'
import { Portfolio, entry, prefix, guestData } from './portfolio.mjs?v=4'
import { accountUI } from './account.mjs?v=4'
import { watchRow, watchEditor, watchToolbar, watchChange } from './watch.mjs?v=4'
import { getMarket, rememberMarket, readJSON } from './market-loader.mjs'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const esc = val => String(val ?? '').replace(/[&<>"']/g, v => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[v]))
const num = (v, digits = 2) => Number.isFinite(v) ? v.toFixed(digits) : '—'
const percent = n => Number.isFinite(n) ? (n > 0 ? '+' : '') + num(n) + '%' : '—'
const isFund = s => s.type==='etf'
const price = (s,key='close') => num(s[key],isFund(s)?3:2)
const canScreen = s => !isFund(s) || s.status==='ready'
const statusLabel = s => ({short:'历史不足',outdated:'缺当日行情',missing:'暂无行情'})[s.status]
const color = n => n > 0 ? 'up' : n < 0 ? 'down' : 'flat'
const mobile = matchMedia('(max-width: 800px)')
const params = [
  ['days','多头排列','MA5 > MA10 > MA20','≤','天',1,60,1],
  ['drop','距高点跌幅','近 250 日最高价','≥','%',0,100,5],
  ['position','区间位置','近 250 日高低区间','<','%',1,100,5],
  ['volume','放量倍数','近 3 日内超过 5 日均量','>','倍',0.1,5,0.1],
]
const columns = [['code','名称'],['close','收盘价'],['change','涨跌幅'],['spark','20 日走势'],['streak','多头天数'],['drop','距高点跌幅'],['position','区间位置'],['volume','放量倍数']]
const scopes = {
  all:['沪深 A 股',/^(00|30|60|68)/], sh:['沪市主板',/^60/],sz:['深市主板',/^00/],
  gem:['创业板',/^30/],star:['科创板',/^68/],
  etf:['沪深 ETF',/^[15]/], etfSh:['沪市 ETF',/^5/], etfSz:['深市 ETF',/^1/],
}
let storage
try{storage=window.localStorage}catch{}
const portfolio=new Portfolio(storage,toast,portfolioChanged)
const account=accountUI(portfolio,{modal,toast})
let stars=portfolio.records,settings=portfolio.filters,group=null
const openETF = new URL(location.href).searchParams.get('market')==='etf'
let snapshot, dataset, selected, period=60, scope=openETF?'etf':'all', view=openETF?'all':'matches', page=1
const fundScope = () => scope.startsWith('etf')
const allLabel = () => fundScope()?'全部 ETF':'全部股票'
let filtered=[], candidates=[], sortBy='streak', direction=1
let chartCleanup, chartRequest, toastTimer, liveRequest, activeBars, detailSource=''
const cache = new Map()
const pageSize=20
$('notice').insertAdjacentHTML('afterend','<div id="marketAlert" hidden role="status"><span id="marketWarning"></span><button id="retryMarket">重新获取</button></div>')
all('[data-i]').forEach(el => el.outerHTML = icon(el.dataset.i))
$('params').innerHTML = params.map(([key,title,desc,op,unit,min,max]) => `
  <div class="param">
    <label for="${key}">${title}<small>${desc}</small></label>
    <span class="op">${esc(op)}</span>
    <div class="stepper"><button type="button" aria-label="减少${title}" data-id="${key}" data-step="-1">${icon('minus')}</button>
    <span><input id="${key}" aria-label="${title}，${unit}" inputmode="${key==='days'?'numeric':'decimal'}" type="number" required min="${min}" max="${max}" step="${key==='days'?'1':'any'}">${unit}</span>
    <button type="button" aria-label="增加${title}" data-id="${key}" data-step="1">${icon('plus')}</button></div>
  </div>`).join('')
function toast(text) {
  clearTimeout(toastTimer)
  $('toast').hidden = false
  $('toast').textContent = text
  toastTimer=setTimeout(()=> $('toast').hidden=true, 2800)
}
function modal(title,html) {
  $('modalTitle').textContent=title
  $('modalBody').innerHTML=html
  $('modal').showModal()
  $('modal').scrollTop=0
}
$('closeModal').onclick=()=>$('modal').close()
for (const dlg of all('dialog')) dlg.onclick = e => {
  const {left,right,top,bottom}=dlg.getBoundingClientRect()
  if(e.target===dlg && (e.clientX<left || e.clientX>right || e.clientY<top || e.clientY>bottom))dlg.close()
}

// Some mobile webviews have no native dialog, even though modules work.
for (const dlg of all('dialog')) if(!dlg.showModal) {
  dlg.classList.add('legacyDialog')
  dlg.showModal=()=>{dlg.open=true;dlg.setAttribute('open','')}
  dlg.close=()=>{
    if(!dlg.open)return
    dlg.open=false
    dlg.removeAttribute('open')
    dlg.dispatchEvent(new Event('close'))
  }
}

function formError(msg) {
  $('filterError').textContent=msg
  $('filterError').hidden=false
}
function populate(s) {
  $('filterError').hidden=true
  for(const [key] of params) $(key).value=s[key]
  $('excludeST').checked=s.excludeST
  $('useCap').checked=s.cap!=null
  $('cap').value=s.cap??100
  $('cap').disabled=fundScope() || s.cap==null
}
function formValues() {
  const thresholds={}
  for(const [k] of params)thresholds[k]=+$(k).value
  return {...thresholds,
    excludeST:fundScope()?settings.excludeST:$('excludeST').checked,
    cap:fundScope()?settings.cap:$('useCap').checked?+$('cap').value:null}
}
populate(settings)
$('useCap').onchange=()=> $('cap').disabled=!$('useCap').checked
$('reset').onclick=()=>populate(defaults)
all('[data-step]').forEach(btn=> btn.onclick=()=>{
  const input=$(btn.dataset.id),step=params.find(([k])=>k===input.id)[7]
  input.value=Math.min(+input.max,Math.max(+input.min,+((+input.value||0)+step*btn.dataset.step).toFixed(3)))
})
$('filterBtn').onclick=()=>{
  $('formSlot').append($('filterForm'))
  $('drawer').showModal()
}
$('closeFilter').onclick=()=>$('drawer').close()
$('drawer').onclose=()=>{
  $('filterArea').append($('filterForm'))
  populate(settings)
}
mobile.onchange=()=>{ if($('drawer').open)$('drawer').close() }
$('filterForm').onsubmit=async e=>{
  e.preventDefault()
  if(!dataset) return formError('请先载入或导入日线')
  if(!fundScope() && $('useCap').checked && !dataset.items.some(x=>x.floatShares>0))return toast('此数据集没有流通股本，请关闭此限制或重新导入')
  if(!await portfolio.saveFilters(formValues()))return formError('筛选参数未保存，请检查账户同步状态或本机存储后重试。')
  $('drawer').close()
  switchView('matches', true)
  toast('已筛选 '+pool().filter(canScreen).length.toLocaleString()+' 只，符合条件 '+filtered.length+' 只')
}

const pool = () => dataset?.items.filter(s=> scopes[scope][1].test(s.code)) || []
function updateSource() {
  const current=pool(), n=current.length
  $('marketAlert').hidden=!!dataset?.local || !$('marketWarning').textContent
  $('extras').hidden=fundScope()
  $('cap').disabled=fundScope() || !$('useCap').checked
  $('etfHelp').hidden=!fundScope()
  $('coverage').hidden=!fundScope() || view==='stars' || !dataset
  if(!$('coverage').hidden){
    const ready=current.filter(canScreen).length
    const cached=dataset.etf?.fallback?' · 沿用 '+dataset.etf.listDate+' 清单':''
    $('coverage').innerHTML=icon('info')+'共 '+n.toLocaleString()+' 只 · '+ready.toLocaleString()+' 只可筛选'+(n>ready?' · '+(n-ready)+' 只行情不足':'')+cached
  }
  $('scopeName').textContent=dataset?.local && scope==='all'?'导入数据':scopes[scope][0]
  $('date').textContent=dataset?.date ? dataset.date+(dataset.local?' 导入':' 收盘'):'暂缺行情'
  $('universe').textContent=n.toLocaleString()+' 只'
  $('starCount').textContent=stars.size||''
  $('starCount').hidden=!stars.size
  $('notice').hidden=!dataset?.local
  if(!fundScope() && !dataset?.local && settings.cap!=null && !dataset?.items.some(s=>s.floatShares>0)) {
    $('notice').hidden=false
    $('notice').textContent='本期缺少流通股本，已保留你的股本限制。可关闭该条件或导入日线。'
  }
  if(dataset?.local)$('notice').innerHTML='本机导入 · '+dataset.items.length+' 只有效，跳过 '+dataset.skipped+' 只 <button id="backData">返回市场快照</button>'
  if($('backData'))$('backData').onclick=restore
}
function switchView(next,resetDetail=false) {
  view=next; page=1
  updateSource()
  const activeTab=view==='stars'?'starTab':fundScope()?'etfTab':'mainTab'
  for (const id of ['mainTab','etfTab','starTab']){
    $(id).classList.toggle('active',id===activeTab)
    $(id).setAttribute('aria-pressed',id===activeTab)
  }
  $('resultLabel').textContent=view==='stars'?'我的自选':view==='all'?allLabel():'筛选结果'
  $('viewAll').textContent=view==='matches'?allLabel():view==='all'?'筛选结果':'返回筛选'
  $('viewAll').setAttribute('aria-pressed',view==='all')
  const current=pool()
  candidates=current.filter(s=>check(s,settings).pass)
  if(group!==null&&![...stars.values()].some(r=>r.group_name===group))group=null
  filtered=view==='matches'?[...candidates]:view==='all'?current:dataset?.items.filter(s=>inGroup(s.code))||[]
  sortList()
  renderList()
  if(resetDetail && filtered.length) selectStock(filtered[0])
  else if(resetDetail && !filtered.length) clearDetail()
  else if(selected)quoteInfo()
}
function changeScope(next,resetDetail=true) {
  scope=next
  if(!dataset?.local){
    const url=new URL(location.href)
    if(fundScope())url.searchParams.set('market','etf')
    else url.searchParams.delete('market')
    history.replaceState(history.state,'',url)
  }
  populate(settings)
  switchView(fundScope()?'all':'matches',resetDetail)
}
$('mainTab').onclick=()=>changeScope(fundScope()?'all':scope)
$('etfTab').onclick=()=>changeScope('etf')
$('starTab').onclick=()=>{group=null;switchView('stars',true)}
$('viewAll').onclick=()=>switchView(view==='matches'?'all':'matches',true)
function sortList() {
  const key=sortBy
  filtered.sort((a,b)=>{
    if(key==='code')return direction*a.code.localeCompare(b.code)
    if((a[key]==null)!==(b[key]==null))return a[key]==null?1:-1
    const byVolume = view!=='stars' && fundScope() ? b.lastVolume - a.lastVolume : 0
    return direction*(a[key]-b[key]) || byVolume || Number(a.isST)-Number(b.isST) || Number(!!a.gap)-Number(!!b.gap) || a.code.localeCompare(b.code)
  })
}
function sort(key,dir) {
  direction=dir || (sortBy===key ? -direction : ['streak','code','position'].includes(key)?1:-1)
  sortBy=key;page=1;sortList();renderList()
}
$('sortBtn').onclick=()=>{
  modal('结果排序', columns.filter(([k])=>k!=='spark').map(([k,t])=>`<div class="sortLine"><b>${t}</b>${[1,-1].map(d=>`<button class="${sortBy===k&&direction===d?'selected':''}" data-sort="${k}" data-dir="${d}">${d===1?'升序':'降序'}</button>`).join('')}</div>`).join(''))
  all('[data-sort]').forEach(b=>b.onclick=()=>{sort(b.dataset.sort,+b.dataset.dir);$('modal').close()})
}
function favorite(s) {
  const active=stars.has(s.code)
  return `<button class="favorite ${active?'on':''}" data-fav="${s.code}" aria-label="${active?'移出自选':'加入自选'} ${esc(s.name||s.code)}" aria-pressed="${active}">${icon('star')}</button>`
}
function portfolioChanged(kind){
  account.refresh()
  if(kind==='status')return
  if(kind==='account'){
    group=null
    $('modalBody').textContent=''
    $('modalTitle').textContent=''
    hideSearch()
  }
  const oldFilters=settings
  stars=portfolio.records
  settings=portfolio.filters
  const reset=kind==='account'||JSON.stringify(settings)!==JSON.stringify(oldFilters)
  if(reset)populate(settings)
  if(!dataset)return
  if(view==='stars'||reset){
    const oldPage=page
    switchView(view,reset||!selected||!inGroup(selected.code))
    if(!reset&&oldPage>1){page=Math.max(1,Math.min(oldPage,Math.ceil(filtered.length/pageSize)));renderList()}
  }else{
    updateSource();renderList()
    if(selected)quoteInfo()
  }
}
window.addEventListener('storage',e=>{
  if(portfolio.user||!(e.key===null||e.key.startsWith(prefix)))return
  Object.assign(portfolio,guestData(storage))
  portfolioChanged('load')
})
function inGroup(code){return stars.has(code)&&(group===null||stars.get(code).group_name===group)}
async function toggleFavorite(code,confirmed=false) {
  const before=stars.get(code)
  if(before&&!confirmed&&(before.note||before.group_name||before.added_on)){
    modal('移出自选','<p>将移除 '+esc(code)+' 的分组、备注和加入时行情。重新加入会按新的行情记录。</p><button class="outline full" id="confirmRemove">确认移出</button>')
    $('confirmRemove').onclick=()=>{$('modal').close();toggleFavorite(code,true)}
    return
  }
  const stock=dataset?.items.find(s=>s.code===code)
  if(before){
    if(await portfolio.remove(code))toast('已移出自选')
  }else{
    // An imported series stays local. Only use the public snapshot as a cloud reference.
    const reference=snapshot?.items.find(s=>s.code===code)||(!dataset?.local?stock:null)
    if(await portfolio.saveItem(entry(code,{added_on:reference?.date,added_price:reference?.close})))
      toast(portfolio.user?'已加入云端自选':'已加入本机自选')
  }
}
function editStock(code){
  const before=stars.get(code)
  if(!before)return
  const stock=dataset?.items.find(s=>s.code===code)
  modal('编辑自选',watchEditor(before,stock,stars))
  const form=$('watchForm')
  form.onclick=e=>{
    const preset=e.target.closest('[data-preset]')
    if(preset)form.elements.group_name.value=preset.dataset.preset
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const record={...before,group_name:form.elements.group_name.value.trim(),note:form.elements.note.value.trim()}
    const btn=form.querySelector('[type=submit]')
    btn.disabled=true
    if(await portfolio.saveItem(record,before)){
      if(form.isConnected)$('modal').close()
      toast('分组和备注已保存')
    }else if(form.isConnected){
      $('watchError').textContent='未能确认保存，请保留备注内容，检查同步状态后重试。'
    }
    btn.disabled=false
  }
}
function watchControls(){
  $('watchBar').hidden=view!=='stars'
  $('watchTools').innerHTML=view==='stars'?watchToolbar(stars,group):''
  $('missingQuotes').innerHTML=''
  if(view!=='stars')return
  const active=$('watchTools').querySelector('[aria-pressed=true]')
  if(active)active.parentElement.scrollLeft=Math.max(0,active.offsetLeft-active.parentElement.offsetLeft-20)
  const visible=new Set(filtered.map(s=>s.code))
  const missing=[...stars.keys()].filter(code=>inGroup(code)&&!visible.has(code))
  if(missing.length)$('missingQuotes').innerHTML='<details><summary>'+missing.length+' 只自选暂无当前行情，点击管理</summary>'+
    missing.map(code=>'<div><span>'+code+'</span><button data-edit="'+code+'">编辑</button><button data-fav="'+code+'">移出</button></div>').join('')+'</details>'
}
$('watchTools').onclick=e=>{
  const btn=e.target.closest('button')
  if(!btn)return
  group=btn.dataset.group??null
  switchView('stars',true)
}
$('missingQuotes').onclick=e=>{
  if(e.target.dataset.edit)editStock(e.target.dataset.edit)
  if(e.target.dataset.fav)toggleFavorite(e.target.dataset.fav)
}
function spark(s) {
  const a=s.spark
  if(a.length<2)return '—'
  const low=Math.min(...a),diff=Math.max(...a)-low
  const points=a.map((v,i)=>(i*96/(a.length-1)).toFixed(1)+','+(diff?27-24*(v-low)/diff:15).toFixed(1)).join(' ')
  return `<svg class="spark ${color(a[a.length-1]-a[0])}" viewBox="0 0 96 30" aria-hidden="true"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`
}
function ticker(s) {
  return `<span class="ticker"><strong title="${esc(s.name)}">${esc(s.name||s.code)}</strong><small>${exchangeOf(s.code)==='sh'?'沪':'深'} ${s.code}${canScreen(s)?'':' · '+statusLabel(s)}${s.gap?'<em title="历史价格跳变，请复核">!</em>':''}</small></span>`
}
function renderList() {
  watchControls()
  $('count').textContent=filtered.length.toLocaleString()+' 只'
  $('export').disabled=!filtered.length
  const rows=filtered.slice((page-1)*pageSize,page*pageSize)
  const pages=Math.ceil(filtered.length/pageSize)
  $('paging').innerHTML = pages>1 ? `<button aria-label="上一页" id="prev" ${page===1?'disabled':''}>${icon('back')}</button><span>${page} / ${pages}</span><button aria-label="下一页" id="next" ${page===pages?'disabled':''}>${icon('arrow')}</button>`:''
  if(pages>1) {
    const move=d=>{page+=d;renderList();$('results').scrollIntoView({block:'start'})}
    $('prev').onclick=()=>move(-1);$('next').onclick=()=>move(1)
  }
  if(!rows.length){
    $('list').innerHTML=`<div class="empty">${view==='stars'?(stars.size?'当前分组暂无可用行情。':'点击股票或 ETF 旁的星标加入自选。'):'可调整筛选条件，或切换至'+allLabel()+'逐一检查。'}</div>`
    return
  }
  const headers = columns.map(([key,title])=>`<div class="${key}">${key==='spark'?title:`<button data-key="${key}" class="${key===sortBy?'sorted':''}">${title}${key===sortBy?(direction===1?' ↑':' ↓'):icon('chevrons')}</button>`}</div>`).join('')
  $('list').innerHTML=`<div class="line titles"><div></div>${headers}<div></div></div>`+rows.map(s=>`
    <div class="line row ${selected?.code===s.code?'chosen':''}" data-code="${s.code}">
      ${favorite(s)}<button class="name" aria-label="查看 ${esc(s.name)} ${s.code} 日线">${ticker(s)}</button>
      <div class="close">${price(s)}</div><div class="change ${color(s.change)}">${percent(s.change)}</div>
      <div class="spark">${spark(s)}</div><div class="streak">${s.streak==null?'—':s.streak+' 天'}</div>
      <div class="drop">${values(s)[1]}</div><div class="position">${values(s)[2]}</div>
      <div class="volume">${values(s)[3]}</div><div class="arrow">${icon('arrow')}</div>
      ${view==='stars'?watchRow(stars.get(s.code),s):''}
    </div>`).join('')
}
$('list').onclick=e=>{
  const btn=e.target.closest('button')
  if(btn?.dataset.edit)return editStock(btn.dataset.edit)
  if(btn?.dataset.fav)return toggleFavorite(btn.dataset.fav)
  if(btn?.dataset.key)return sort(btn.dataset.key)
  const row=e.target.closest('[data-code]')
  if(row)selectStock(filtered.find(s=>s.code===row.dataset.code),true)
}

function clearDetail() {
  $('detail').classList.remove('fundDetail')
  selected=null; activeBars=null;chartRequest?.abort();chartCleanup?.()
  $('chart').innerHTML='';$('metrics').innerHTML=''
  document.querySelector('.chartMenu').hidden=true
  $('quote').innerHTML=`<div class="placeholder">${icon(view==='stars'?'star':'scan')}<b>${view==='stars'?'当前暂无可显示的自选':'当前条件下没有匹配的'+(fundScope()?' ETF':'股票')}</b><button class="outline" id="browse">浏览${allLabel()}</button></div>`
  $('browse').onclick=()=>switchView('all',true)
}
function values(s){
  if(!canScreen(s))return ['—','—','—','—']
  return [s.streak?'连续 '+s.streak+' 天':'未形成',num(s.drop)+'%',num(s.position)+'%',num(s.volume)+'×']
}
function sourceWarning(s) {
  if (detailSource) return detailSource + ' · 返回'
  if (s.status==='short') return '仅有 '+s.count+' 根日线，满 250 根后参与筛选'
  if (s.status==='outdated') return '最近成交日 '+s.date+'，未参与本期筛选'
  if (s.status==='missing') return '暂无成交日线，可先加入自选'
  if (s.gap) return '历史价格有异常跳变，点此复核'
  return ''
}
function quoteInfo() {
  const s=selected
  const flags=check(s,settings)
  const hint = sourceWarning(s)
  $('quote').innerHTML=`<div class="quoteTop">
    <div class="stockName"><h2>${esc(s.name||s.code)}</h2><span class="tickerCode">${s.code}</span>${favorite(s)}</div>
    <div class="price ${color(s.change)}">${price(s)} <span>${percent(s.change)}</span></div>
    <span class="status ${flags.pass?'passed':''}">${icon(flags.pass?'check':'minus')}${statusLabel(s)||(flags.pass?'符合条件':'未通过')}</span>
    </div>${hint?'<button class="sourceHint" id="review">'+esc(hint)+'</button>':''}`
  $('legend').innerHTML=[5,10,20].map(n=>`<span>MA${n} <b>${price(s,'ma'+n)}</b></span>`).join('')
  $('metrics').innerHTML=!canScreen(s)?'':['trend','drop','position','volume'].map((k,i)=>`<button data-why="${i}" class="${flags[k]?'ok':'miss'}"><span><i>${icon(flags[k]?'check':'close')}</i>${params[i][1]}</span><b>${values(s)[i]}</b></button>`).join('')
}
$('quote').onclick=e=>{
  if(e.target.closest('[data-fav]'))toggleFavorite(selected.code)
  if(e.target.id==='review'){
    if(!detailSource)return reason()
    const prior=dataset?.items.find(s=>s.code===selected.code)
    if(prior)selectStock(prior)
    else switchView(view,true)
  }
}
function plot() {
  chartCleanup?.()
  if(activeBars)chartCleanup=drawChart($('chart'),activeBars,syncPeriods($('period'),activeBars.length,period),selected?.type)
}
$('period').onclick=e=>{
  const n=+e.target.dataset.n
  if(n){period=n;plot()}
}
async function selectStock(s,scroll=false,source='') {
  if(!s)return
  chartRequest?.abort()
  const ctrl=chartRequest=new AbortController()
  $('detail').classList.toggle('fundDetail',isFund(s))
  selected=s; detailSource=source;activeBars=null
  all('.row').forEach(r=>r.classList.toggle('chosen',r.dataset.code===s.code))
  document.querySelector('.chartMenu').hidden=!s.date
  quoteInfo()
  if(scroll && ($('detail').getBoundingClientRect().top<0 || mobile.matches))$('detail').scrollIntoView({behavior:'smooth',block:'start'})
  chartCleanup?.()
  if(!s.date){
    $('chart').innerHTML='<div class="placeholder">'+icon('zone')+'<b>暂无成交日线</b><span>获取有效收盘数据后会显示 K 线。</span></div>'
    return
  }
  $('chart').innerHTML='<div class="placeholder">读取日线中…</div>'
  try {
    let bars=s.bars || cache.get(s.date+s.code)
    if(!bars){
      bars=await readJSON('./data/k/'+s.code+'.json?v='+s.date,{controller:ctrl})
      const last=bars[bars.length-1]
      if(last?.[0]!==s.date || last?.[2]!==s.close)throw new Error()
      if(cache.size>=50)cache.delete(cache.keys().next().value)
      cache.set(s.date+s.code,bars)
    }
    if(ctrl.signal.aborted)return
    activeBars=bars;plot()
  } catch {
    if(ctrl!==chartRequest || selected!==s)return
    $('chart').innerHTML='<div class="placeholder">日线读取失败，请重试或检查数据更新。<button id="retry" class="outline">重试</button></div>'
    $('retry').onclick=()=>selectStock(s,false,source)
  }
}

$('metrics').onclick=e=>{if(e.target.closest('button'))reason()}
function volumeDetails() {
  if(!activeBars || activeBars.length<7)return ''
  const lines=activeBars.slice(-3).map(([date,,,,,vol],i)=>{
    const end=activeBars.length-3+i
    const prev=activeBars[end-1][5]
    const average=activeBars.slice(end-4,end+1).reduce((total,b)=>total+b[5],0)/5
    const ratio=average?vol/average:0
    return `<span>${esc(date.slice(5))}</span><span>${num(vol/10000)} 万</span><span>${num(average/10000)} 万</span><span class="${vol>prev && ratio>settings.volume?'down':''}">${vol>prev?'↑':'–'} ${num(ratio)}×</span>`
  })
  return `<details><summary>近 3 日成交量明细</summary><div class="compare volumes"><b>日期</b><b>当日量</b><b>5 日均量</b><b>倍数</b>${lines.join('')}</div><p>单位为手。↑ 表示大于前日成交量，绿色表示当天通过放量条件。</p></details>`
}
function quoteLink(code) {
  const market=exchangeOf(code)
  return `<a href="https://quote.eastmoney.com/${market}${code}.html" target="_blank" rel="noopener noreferrer">打开东方财富行情页 ↗</a>`
}
function reason() {
  const s=selected, flags=check(s,settings)
  if(!canScreen(s)){
    modal('ETF 行情说明',`<h3>${esc(s.name)} · ${s.code}</h3><p>${esc(sourceWarning(s))}。</p>
      <p>筛选使用与市场快照同日的收盘数据，且至少需要 250 根有成交的日线。缺少数据时保留自选，暂不计算信号。</p>
      <p>${esc(s.source||'')} ${quoteLink(s.code)}</p>`)
    return
  }
  const checks=[
    ['多头排列','1 至 '+settings.days+' 天',flags.trend,'MA5 '+num(s.ma5,3)+'，MA10 '+num(s.ma10,3)+'，MA20 '+num(s.ma20,3)+'。连续成立首日记为 1 天，中断后重新计算。'],
    ['距高点跌幅','≥ '+settings.drop+'%',flags.drop,'250 日最高价 '+num(s.high,3)+'，收盘价 '+num(s.close,3)+'。跌幅为高点与收盘价之差除以高点。'],
    ['区间位置','< '+settings.position+'%',flags.position,'250 日最低价 '+num(s.low,3)+'，最高价 '+num(s.high,3)+'。以收盘价减去最低价，再除以高低价之差加 0.0001 的结果。'],
    ['放量倍数','> '+settings.volume+' 倍',flags.volume,s.volumeDate?'近三日中，成交量高于前一日且与 5 日均量之比最大的一天为 '+s.volumeDate+'，比值 '+num(s.volume,4)+'。':'近三日均未出现成交量高于前一日的情况。'],
  ]
  if(!isFund(s) && settings.cap!=null) checks.push(['流通股本','< '+settings.cap+' 亿股',flags.cap,s.floatShares?num(s.floatShares,4)+' 亿股':'缺少股本数据，未入选。'])
  if(!isFund(s) && settings.excludeST) checks.push(['排除 ST','',flags.st,s.isST?'名称含风险警示前缀。':'未检测到风险警示前缀。'])
  modal('条件核对 · '+(s.name || s.code),`<p>${s.date} 收盘 · ${esc(detailSource || (dataset?.local?'本机导入':s.source||'QlibData'))}${isFund(s)?' · ETF 仅核对四项技术条件':''}</p>`+
    checks.map(([title,target,ok,desc],i)=>`<div class="explain"><h3><i class="${ok?'down':'up'}">${icon(ok?'check':'close')}</i>${title} ${esc(target)}<b>${values(s)[i]||''}</b></h3><p>${desc}</p></div>`).join('')+
    volumeDetails()+
    (!dataset?.local && !detailSource ? '<button id="verify" class="full outline">用东方财富日线复核</button>':'')+
    '<p>条件按原始精度比较，界面显示值经过四舍五入。历史跳变可能来自除权或行情异常，需结合其他来源核实。'+(dataset?.local?'':quoteLink(s.code))+'</p>')
  if($('verify'))$('verify').onclick=()=>verify(s.code)
}

$('scopeBtn').onclick=()=>{
  modal('选择市场范围',Object.entries(scopes).map(([k,[title,re]])=>`<button class="choice ${k===scope?'selected':''}" data-scope="${k}">${title} <small>${(dataset?.items||[]).filter(s=>re.test(s.code)).length.toLocaleString()} 只</small>${scope===k?icon('check'):''}</button>`).join('')+
    '<p>股票按已保存条件筛选。ETF 先显示完整清单，可切换至筛选结果。</p>')
  all('[data-scope]').forEach(b=>b.onclick=()=>{$('modal').close();changeScope(b.dataset.scope)})
}
$('coverage').onclick=$('about').onclick=$('dateBtn').onclick=()=>{
  const d=dataset
  const f=d?.etf
  modal('行情来源与范围',`${f?`<h3>沪深 ETF · ${f.total} 只</h3>
   <p>${f.fallback?'本次沿用':'清单更新于'} ${f.listDate}，其中<a href="https://www.sse.com.cn/assortment/fund/list/index.shtml" target="_blank" rel="noopener">上交所</a> ${f.sh} 只、<a href="https://www.szse.cn/market/product/list/etfList/index.html" target="_blank" rel="noopener">深交所</a> ${f.sz} 只。</p>
   ${f.sources?.sz?'<p>深市保留上次交易所清单，使用新浪财经核对代码、腾讯财经核对新增名称。更名和退市以交易所清单恢复更新为准。</p>':''}
   <p>截至 ${d.date}，${f.ready} 只可筛选。历史不足 250 根的有 ${f.short} 只，缺当日成交 ${f.outdated} 只，暂无日线 ${f.missing} 只。这些基金均可搜索、加入自选。</p>
   <p>ETF 列表中排序值相同时，按当日成交量从高到低显示。行情来自腾讯财经或东方财富，优先用前复权日线。腾讯只提供无事件标记的原始日线时会单独注明。价格显示三位小数。</p>`:''}
   <h3>${esc(d?.date || '')} · ${d?.local?'本机导入':'沪深 A 股'}</h3>
   <p>共 ${d?.total||0} 只，纳入 ${d?d.total-d.skipped:0} 只，跳过 ${d?.skipped||0} 只。${d?.local?'':'仅使用有当日数据且至少有 250 根有效日线的股票。'}</p>
   ${d?.excluded?`<p>缺少当日日线 ${d.excluded.outdated} 只，历史不足 ${d.excluded.short} 只，数据异常 ${d.excluded.invalid} 只。</p>`:''}
   <h3>收盘快照</h3><p>沪深 A 股日线来自 <a href="https://github.com/MarkWang2021/QlibData" target="_blank" rel="noopener">QlibData</a>。名称和流通股本优先采用同日东方财富估值表，缺失时使用数据集的股票名单，股本留空。系统计划每周一至周五北京时间 21:36 检查更新，22:26 复查，发布时间受数据源和 GitHub 构建影响。以页面日期为准。</p>
   <h3>行情复核</h3><p>点击图表下的指标查看明细，可按代码请求东方财富前复权日线，若不可用可切换至腾讯。不同来源的除权处理、交易日和量值精度可能不同。列表中的提示符表示历史涨跌异常，点击指标复核。盘中查询可能包含未收盘日线。</p>
   <p>游客自选和筛选参数保存在当前浏览器。登录后，账户的自选代码、加入时行情、分组、备注和已应用的筛选参数保存到 Supabase。导入文件仅在本机处理。主动复核时，代码会发送给所选行情来源。</p>`)
}
$('guideBtn').onclick=()=>{
  const currentFormula=formula(fundScope()?{...settings,cap:null,excludeST:false}:settings)
  modal('策略说明',`<p>依据三胎老爸的<a href="https://mp.weixin.qq.com/s/voCJXFwpmOB6bBpjqX2GvA" target="_blank" rel="noopener">《底部金三角选股器（实战版）》</a>。以下四条须同时满足，数值为当前已应用的条件。</p>
  <h3>01　多头排列 ≤ ${settings.days} 天</h3><p>收盘价的 5 日均线高于 10 日均线，且 10 日均线高于 20 日均线。首日记为第 1 天，只看当日新形成请设为 1 天。</p>
  <h3>02　距高点跌幅 ≥ ${settings.drop}%</h3><p>以近 250 个交易日的最高价为基准，比较收盘价从该高点回落的幅度。</p>
  <h3>03　区间位置 &lt; ${settings.position}%</h3><p>（收盘价 − 250 日最低价）÷（250 日最高价 − 250 日最低价 + 0.0001）× 100%。</p>
  <h3>04　放量倍数 &gt; ${settings.volume} 倍</h3><p>近 3 个交易日内，至少有一天成交量高于前一日，同时超过当日 5 日均量的 ${settings.volume} 倍。均量包含当天。</p>
  <h3>当前通达信公式</h3><pre id="formula">${esc(currentFormula)}</pre><button id="copy" class="gold full">${icon('copy')}复制公式</button>
  <p>网页会跳过不足 250 根日线的品种。排除 ST 和限制流通股本仅适用于股票。公式用于筛选候选品种，未评估基本面和交易风险。</p>`)
  $('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(currentFormula);$('copy').textContent='已复制'}
    catch{getSelection().selectAllChildren($('formula'));$('copy').textContent='已选中，请长按公式复制'}
  }
}

function fromBars(stock,asOf=stock.bars[stock.bars.length-1][0]) {
  if(isETFCode(stock.code)){
    const fund={...stock, exchange:exchangeOf(stock.code)}
    return {...fundSummary(fund,stock.bars,asOf),bars:stock.bars}
  }
  const stats=analyze(stock)
  return {...stats, bars:stock.bars, spark:stock.bars.slice(-20).map(b=>b[2])}
}
async function verify(code, provider='东方财富') {
  liveRequest?.abort()
  const controller=liveRequest=new AbortController()
  modal(provider+'日线复核','<p>正在查询 '+code+' …</p>')
  try{
    const getQuote=provider==='东方财富'?fetchEastmoney:fetchStock
    const quote=await getQuote(code,controller.signal)
    const result=fromBars(quote)
    if(controller.signal.aborted || !$('modal').open)return
    const base=snapshot?.items.find(s=>s.code===code)
    const comparison=[base,result].map(s=>s?values(s):['—','—','—','—'])
    if(result.floatShares==null && base?.date===result.date)result.floatShares=base.floatShares
    const missing=!isFund(result) && settings.cap!=null && !result.floatShares
    const passed=check(result,settings).pass
    modal((result.name||code)+' · 行情复核',`
      <p>${provider}${quote.raw?'原始':'前复权'}日线截至 ${result.date}，${!canScreen(result)?'日线不足 250 根，暂不参与筛选':missing?'缺少同日流通股本，无法通过股本限制':(passed?'满足':'未满足')+'当前筛选条件'}。盘中数据可能变化。</p>
      <div class="compare"><b>数据源</b><b>市场快照</b><b>${provider}</b>
      <span>交易日</span><span>${base?.date||'—'}</span><span>${result.date}</span>
      ${params.map((p,i)=>'<span>'+p[1]+'</span><span>'+comparison[0][i]+'</span><span>'+comparison[1][i]+'</span>').join('')}</div>
      <p>复核仅用于对照，筛选列表保留原数据。</p>
      <button id="showLive" class="gold full">查看${provider} K 线</button>`)
    $('showLive').onclick=()=>{$('modal').close();selectStock(result,true,provider+(quote.raw?'原始日线':'')+'复核 · '+result.date+' · 对照')}
  }catch(err){
    if(!controller.signal.aborted){
      const alternate=provider==='东方财富'?'腾讯':'东方财富'
      modal('行情复核',`<p>${esc(err.message)}</p><p>可${quoteLink(code)} 或导入日线核对，市场快照仍可使用。</p><button class="full outline" id="retryVerify">改用${alternate}复核</button>`)
      $('retryVerify').onclick=()=>verify(code,alternate)
    }
  }
}
$('modal').addEventListener('close',()=>liveRequest?.abort())
function hideSearch(){
  $('suggest').hidden=true
  $('search').value=''
}
function suggest(){
  const q=$('search').value.normalize('NFKC').trim().toUpperCase().replace(/\s/g,'')
  $('suggest').hidden=!q
  if(!q)return
  const matches=dataset?.items.filter(s=>{
    const name=s.name?.normalize('NFKC').toUpperCase().replace(/\s/g,'')||''
    return s.code.includes(q) || (exchangeOf(s.code).toUpperCase()+s.code)===q ||
      name.includes(q) || (isFund(s) && (q==='ETF'||name.replace('ETF','').includes(q)))
  }).sort((a,b)=>Number(b.code===q)-Number(a.code===q) ||
    Number(isFund(b)===fundScope())-Number(isFund(a)===fundScope())).slice(0,7)||[]
  $('suggest').innerHTML=matches.map(s=>`<button data-hit="${s.code}">${ticker(s)}<span class="${color(s.change)}">${price(s)}</span> ${icon('arrow')}</button>`).join('')+
    (isSecurityCode(q)?`<button data-live="${q}">东方财富复核 ${q}${icon('upRight')}</button>`:'')
  if(!$('suggest').children.length)$('suggest').innerHTML='<p>未找到匹配的股票或 ETF，可输入沪深六位代码复核。</p>'
}
$('suggest').onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  hideSearch()
  if(b.dataset.live)verify(b.dataset.live)
  else {
    const hit=dataset.items.find(s=>s.code===b.dataset.hit)
    if(!hit)return
    if(view!=='stars' && !scopes[scope][1].test(hit.code))changeScope(isFund(hit)?'etf':'all',false)
    selectStock(hit,true)
  }
}
$('search').oninput=suggest
$('search').onfocus=suggest
$('search').onkeydown=e=>{
  if(e.key==='Enter'){$('suggest').querySelector('button')?.click();$('search').blur()}
  if(e.key==='Escape')hideSearch()
}
document.addEventListener('click',e=>{ if(!e.target.closest('.searchArea'))$('suggest').hidden=true })
function download(name,text){
  const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8;'}))
  const a=document.createElement('a');a.href=url;a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
$('export').onclick=()=>{
  const fields=[['kind','品种'],['date','日期'],['close','收盘'],['change','涨跌幅','%'],['streak','多头天数'],['drop','距高点跌幅','%'],['position','区间位置','%'],['volume','放量倍数'],['volumeDate','放量日期'],['floatShares','流通股本','亿股'],['match','符合条件'],['warning','历史跳变']].map(([key,label,unit])=>({key,label,unit}))
  if(view==='stars')fields.push({key:'group_name',label:'自选分组'},{key:'note',label:'备注'},{key:'added_on',label:'加入时行情日'},{key:'added_price',label:'加入时收盘价'},{key:'since',label:'加入后涨跌',unit:'%'})
  const records=filtered.map(s=>({code:s.code,name:s.name,values:{...s,...stars.get(s.code),kind:isFund(s)?'ETF':'A 股',since:watchChange(stars.get(s.code),s)?.toFixed(2),match:!canScreen(s)?statusLabel(s):check(s,settings).pass?'是':'否',warning:s.gap?'请复核':''}}))
  download(((fundScope()&&view==='matches')?'ETF-':'')+$('resultLabel').textContent+'-'+dataset.date+'.csv',toCSV(fields,records))
}
$('importBtn').onclick=()=>{
  modal('导入日线',`<p>股票和 ETF 筛选需要至少 250 根日线。每行一根日线，推荐使用前复权数据。可导入多只，统一使用表内最新交易日筛选。</p>
  <p>必填列为代码、日期、收盘、最高、最低和成交量。开盘缺失时用收盘代替。排除 ST 需提供名称，限制股本需提供流通股本。</p>
  <button id="sample" class="link">${icon('export')}下载 CSV 模板</button>
  <label class="file">${icon('upload')}<span id="fileName">选择 CSV / TSV 文件</span><input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" id="file"></label>
  <textarea id="paste" aria-label="粘贴日线表格" placeholder="也可以直接粘贴带表头的表格数据"></textarea>
  <p id="err" role="alert"></p><button id="runImport" class="gold full">导入并筛选</button>
  <p>文件留在本机，刷新页面即可返回市场快照。</p>`)
  $('sample').onclick=()=>{
    const t='代码,名称,日期,开盘,收盘,最高,最低,成交量,流通股本(亿股)'
    const rows=activeBars?activeBars.map(([d,o,c,h,l,v])=>[selected.code,'"'+(selected.name||'').replace(/^[=+\-@]/,"'$&").replace(/"/g,'""')+'"',d,o,c,h,l,v,selected.floatShares].join(',')):[]
    download('日线模板.csv','\uFEFF'+[t,...rows].join('\r\n'))
  }
  $('file').onchange=()=>{$('fileName').textContent=$('file').files[0]?.name||'选择 CSV / TSV 文件';$('paste').value=''}
  $('paste').oninput=()=>{$('file').value='';$('fileName').textContent='选择 CSV / TSV 文件'}
  $('runImport').onclick=async()=>{
    const err=$('err')
    try{
      const file=$('file').files[0]
      if(file?.size>32*1024*1024)throw Error('文件超过 32 MB，请拆分后导入。')
      let text=$('paste').value
      if(file) {
        const data=await file.arrayBuffer()
        try{text=new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{text=new TextDecoder('gb18030').decode(data)}
      }
      if(!err.isConnected)return
      const stocks=parseTable(text)
      const endDate=s=>s.bars[s.bars.length-1][0]
      const date=stocks.map(endDate).sort().pop()
      const valid=stocks.filter(s=>isETFCode(s.code) || (endDate(s)===date && s.bars.length>=250))
      const equities=valid.filter(s=>!isETFCode(s.code))
      if(!valid.length)throw Error('没有可用的股票，请检查最新日期和 250 个交易日的要求。')
      if(settings.excludeST && equities.some(s=>!s.name))throw Error('当前已开启排除 ST，请提供名称列或关闭该选项。')
      if(equities.length && settings.cap!==null && equities.every(s=>!s.floatShares))throw Error('当前已限制股本，请提供流通股本或关闭该选项。')
      dataset={items:valid.map(s=>fromBars(s,date)),date,total:stocks.length,skipped:stocks.length-valid.length,local:true}
      $('modal').close()
      changeScope(equities.length?'all':'etf')
      toast('已导入 '+valid.length+' 只，当前范围符合 '+candidates.length+' 只')
    }catch(error){err.textContent=error.message}
  }
}
function restore() {
  if(!snapshot)return loadMarket(true)
  dataset=snapshot;changeScope(new URL(location.href).searchParams.get('market')==='etf'?'etf':'all')
}
async function loadMarket(manual=false){
  if($('refresh').disabled)return
  $('refresh').disabled=true
  $('retryMarket').disabled=true
  const previous=dataset
  if(!previous){
    $('date').textContent='载入行情中'
    $('quote').innerHTML='<div class="placeholder" role="status">正在读取收盘数据…</div>'
  }
  try{
    const {data,cached}=await getMarket({
      manual,
      onRetry(){
        if(!dataset)$('quote').innerHTML='<div class="placeholder" role="status">行情加载较慢，正在重试…</div>'
      },
      fallback:snapshot ? ()=>snapshot : undefined,
    })
    const old=snapshot?.date
    if(old && data.date<old)throw Error('快照日期回退')
    $('marketWarning').textContent=cached?'未能获取最新行情，显示上次成功读取的 '+data.date+' 数据。':''
    if(dataset?.local && !manual){snapshot=data;return}
    dataset=data
    switchView(view,true)
    snapshot=data
    if(!cached)rememberMarket(data)
    if(manual&&!cached)toast(old===data.date?'当前最新快照为 '+data.date:'已载入 '+data.date+' 行情')
  } catch (error) {
    console.error('行情载入失败',error)
    if(dataset?.local && !manual)return
    dataset=previous
    if(!previous){
      $('date').textContent='读取失败'
      $('marketAlert').hidden=true
      $('quote').innerHTML='<div class="placeholder"><b>暂时无法载入收盘数据</b><span>请检查网络后重试，或在系统浏览器中打开。</span><button class="outline" id="reload">重新加载</button></div>'
      $('reload').onclick=()=>loadMarket(true)
    }else{
      $('marketWarning').textContent='更新失败，已保留 '+previous.date+' 的数据。'
      $('marketAlert').hidden=false
    }
  } finally {
    $('refresh').disabled=false
    $('retryMarket').disabled=false
  }
}
$('retryMarket').onclick=$('refresh').onclick=()=>loadMarket(true)
loadMarket()
account.start()
