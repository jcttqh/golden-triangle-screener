import { defaults } from './engine.mjs'
import { isSecurityCode } from './symbols.mjs'

export const prefix = 'golden-triangle-v1:'
const between = (n,min,max)=>Number.isFinite(n) && n>=min && n<=max
function cleanDate(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000'))return null
  const date=new Date(value)
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value?value:null
}
export function filtersOf(f) {
  if(!f || !Number.isInteger(f.days) || !between(f.days,1,60) || !between(f.position,1,100)
    || !between(f.drop,0,100) || !between(f.volume,0.1,5) || typeof f.excludeST!=='boolean'
    || (f.cap!==null && !between(f.cap,0.01,100000)))return {...defaults}
  const filters={}
  for(const key of Object.keys(defaults))filters[key]=f[key]
  return filters
}
export function entry(code, item={}) {
  if(!isSecurityCode(code)) throw new Error('证券代码无效')
  return {code,group_name:typeof item?.group_name==='string'?item.group_name.slice(0,20):'',
    note:typeof item?.note==='string'?item.note.slice(0,300):'',
    added_on:cleanDate(item?.added_on),
    added_price:Number.isFinite(item?.added_price)&&item.added_price>0?item.added_price:null}
}

export function guestData(storage) {
  const read=(k,def)=>{try{return JSON.parse(storage?.getItem(prefix+k))??def}catch{return def}}
  const records=new Map()
  const items=read('watchlist',null)
  if(Array.isArray(items)){
    for(const r of items)if(isSecurityCode(r?.code))records.set(r.code,entry(r.code,r))
  }else{
    const old=read('stars',[])
    if(Array.isArray(old))for(const code of old)if(isSecurityCode(code))records.set(code,entry(code))
  }
  return {records,filters:filtersOf(read('settings',defaults))}
}

const columns='code,group_name,note,added_on,added_price,revision'
async function query(q) {
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),15000)
  try{
    const {data,error}=await q.abortSignal(controller.signal)
    if(error)throw error
    return data
  }finally{clearTimeout(timer)}
}

// Always scope requests as well as enforcing ownership in PostgreSQL.
// Edits must never recreate a deleted row or replace the entry price.
export function repository(client, userId) {
  const watch=()=>client.from('watchlist')
  const prefs=()=>client.from('screener_settings')
  const withOwner=row=>({...entry(row.code,row),user_id:userId})
  async function mutate(request,before) {
    if(!before?.revision)throw new Error('changed')
    const result=await query(request.eq('user_id',userId).eq('code',before.code)
      .eq('revision',before.revision).select('code').maybeSingle())
    if(!result)throw new Error('changed')
  }
  async function records() {
    const result=new Map()
    const size=500
    let last
    while(true){
      const page=watch().select(columns).eq('user_id',userId).order('code').limit(size)
      const items=await query(last?page.gt('code',last):page)
      for(const row of items)result.set(row.code,{...entry(row.code,row),revision:row.revision})
      if(items.length<size)return result
      last=items[items.length-1].code
    }
  }
  return {
    async load(){
      const [list,settings]=await Promise.all([records(),query(prefs().select('filters').eq('user_id',userId).maybeSingle())])
      return {records:list,filters:filtersOf(settings?.filters),hasFilters:!!settings}
    },
    async add(items){
      if(!items.length)return
      await query(watch().upsert(items.map(withOwner),{onConflict:'user_id,code',ignoreDuplicates:true}))
    },
    async edit(before,{group_name,note}){
      await mutate(watch().update({group_name,note,revision:crypto.randomUUID()}),before)
    },
    async remove(before){
      await mutate(watch().delete(),before)
    },
    async settings(filters){
      await query(prefs().upsert({user_id:userId,filters:filtersOf(filters)},{onConflict:'user_id'}))
    }
  }
}

// Keep cloud data in memory only. A late request from a previous login is discarded.
export class Portfolio {
  constructor(storage,notify,changed) {
    this.storage=storage
    this.notify=notify
    this.changed=changed
    this.version=0
    this.user=null
    this.state='guest'
    Object.assign(this,guestData(storage))
  }
  get canChange(){return this.state==='guest'||this.state==='ready'}
  get guest(){return guestData(this.storage)}
  get missing(){return [...this.guest.records.values()].filter(r=>!this.records.has(r.code))}
  persist(key,value) {
    try{this.storage.setItem(prefix+key,JSON.stringify(value))}
    catch{throw new Error('local')}
  }
  async identify(user,repo){
    if(this.user?.id===user?.id)return
    this.version++
    this.user=user
    this.repo=repo
    this.hasFilters=false
    Object.assign(this,user?{records:new Map(),filters:{...defaults}}:this.guest)
    this.state=user?'loading':'guest'
    this.changed('account')
    if(user)await this.sync()
  }
  async sync(action){
    if(!this.user||this.state==='saving'||this.running===this.version)return false
    const v=this.version,repo=this.repo
    this.running=v
    this.state=action?'saving':'loading'
    this.changed('status')
    try{
      if(action)await action(repo)
      if(v!==this.version)return false
      const result=await repo.load()
      if(v!==this.version)return false
      Object.assign(this,result)
      this.state='ready'
      this.changed(action?'write':'load')
      return true
    }catch(e){
      if(v!==this.version)return false
      this.state='error'
      this.changed('status')
      this.notify(e.message==='changed'?'该自选已在别处修改，请重新同步':'未能确认云端数据，请重新同步')
      return false
    }finally{if(v===this.version)this.running=null}
  }
  async change(action,local) {
    if(!this.canChange){this.notify('请等待同步完成，或在账户中重试');return false}
    if(this.user)return this.sync(action)
    try{
      local()
      this.changed('write')
      return true
    }catch{
      this.notify('浏览器无法保存，请检查可用空间或本地存储权限')
      return false
    }
  }
  saveFilters(filters){
    return this.change(repo=>repo.settings(filters),()=>{
      this.persist('settings',filters)
      this.filters=filters
    })
  }
  saveItem(item,before){
    const {code,group_name,note}=item
    return this.change(repo=>before?repo.edit(before,{group_name,note}):repo.add([item]),()=>{
      const next=new Map(this.records)
      next.set(code,item)
      this.persist('watchlist',[...next.values()])
      this.records=next
    })
  }
  remove(code){
    const before=this.records.get(code)
    return this.change(repo=>repo.remove(before),()=>{
      const next=new Map(this.records)
      next.delete(code)
      this.persist('watchlist',[...next.values()])
      this.records=next
    })
  }
  merge(importStocks,importFilters) {
    if(!this.user||!this.canChange||(!importStocks&&!importFilters))return false
    const missing=this.missing, filters=this.guest.filters, v=this.version
    return this.sync(async repo=>{
      if(importStocks)await repo.add(missing)
      if(v===this.version&&importFilters)await repo.settings(filters)
    })
  }
}
