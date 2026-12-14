import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { defaults } from './engine.mjs'
import { Portfolio, entry, filtersOf, guestData, prefix, repository } from './portfolio.mjs'

const guestFilters = { ...defaults, days: 4 }
const cloudFilters = { ...defaults, days: 6, cap: 50, excludeST: true }
const local = entry('000001', { note: '本机记录', group_name: '观察' })
const remote = {
  ...entry('600000', { note: '云端记录', added_on: '2026-12-11', added_price: 8 }),
  revision: crypto.randomUUID(),
}
const account = { id: 'first' }

function setup(seed = { watchlist: [local], settings: guestFilters }) {
  const data = new Map(Object.entries(seed).map(([key, value]) => [prefix + key, JSON.stringify(value)]))
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  const messages = []
  const p = new Portfolio(storage, text => messages.push(text), () => {})
  return { p, messages, storage, data, initial: new Map(data) }
}

function snapshot(items = [remote], filters = cloudFilters) {
  return { records: new Map(items.map(row => [row.code, row])), filters, hasFilters: true }
}

test('浏览器不支持 Object.fromEntries 时仍能初始化默认和本机筛选参数', t => {
  t.mock.method(Object, 'fromEntries', () => { throw Error('unsupported') })
  assert.deepEqual(setup({}).p.filters, defaults)
  assert.deepEqual(setup().p.filters, guestFilters)
})

test('读取旧版星标，去重并跳过无效代码，清空新版自选后不会复活旧数据', async () => {
  const { p, storage } = setup({ stars: ['000001', 1, null, '000001', '900001'], settings: guestFilters })
  assert.deepEqual([...p.records.values()], [
    { code: '000001', note: '', group_name: '', added_on: null, added_price: null },
  ])
  assert.deepEqual(p.filters, guestFilters)
  assert.equal(await p.saveItem(local, p.records.get(local.code)), true)
  assert.deepEqual(guestData(storage).records.get(local.code), local)
  assert.equal(await p.remove(local.code), true)
  assert.equal(guestData(storage).records.size, 0)
})

test('无效本机参数或损坏存储不会阻止进入游客模式，存储失败时不假报成功', async () => {
  assert.deepEqual(filtersOf({ ...guestFilters, days: 1.5 }), defaults)
  assert.deepEqual(filtersOf({ ...guestFilters, cap: 0 }), defaults)
  assert.deepEqual(filtersOf({ ...guestFilters, user_id: 'other' }), guestFilters)
  assert.deepEqual(guestData({ getItem: () => '{' }), { records: new Map(), filters: defaults })
  const { p, storage } = setup()
  storage.setItem = () => { throw Error('quota') }
  assert.equal(await p.saveItem(remote), false)
  assert.equal(await p.remove(local.code), false)
  assert.equal(await p.saveFilters(cloudFilters), false)
  assert.deepEqual([...p.records.values()], [local])
  assert.deepEqual(p.filters, guestFilters)
})

test('本机导入会移除无效日期和云端版本号，保留有效闰日', () => {
  for (const value of ['2026-02-29', '0000-01-01', '2026-04-31', '2026-13-10', '2026-10-00', ['2026-01-01']]) {
    const { p } = setup({ watchlist: [{ ...remote, added_on: value }] })
    const item = p.records.get(remote.code)
    assert.equal(item.added_on, null)
    assert.equal('revision' in item, false)
  }
  assert.equal(entry('000001', { added_on: '2024-02-29' }).added_on, '2024-02-29')
})

test('登录立即清空访客视图，加载后只用账户数据，退出恢复本机自选和参数', async () => {
  const { p, data, initial } = setup()
  const pending = Promise.withResolvers()
  const login = p.identify(account, { load: () => pending.promise })
  assert.equal(p.state, 'loading')
  assert.equal(p.records.size, 0)
  assert.deepEqual(p.filters, defaults)
  assert.equal(p.canChange, false)
  pending.resolve(snapshot())
  await login
  assert.equal(p.state, 'ready')
  assert.deepEqual([...p.records.values()], [remote])
  assert.deepEqual(p.filters, cloudFilters)
  assert.deepEqual(data, initial)
  await p.identify(null, null)
  assert.equal(p.state, 'guest')
  assert.deepEqual([...p.records.values()], [local])
  assert.deepEqual(p.filters, guestFilters)
  assert.equal(p.hasFilters, false)
})

test('先前账户的迟到结果和错误都不能覆盖新登录或退出后的界面', async () => {
  const { p, messages } = setup()
  const a = Promise.withResolvers(), b = Promise.withResolvers()
  const loginA = p.identify(account, { load: () => a.promise })
  const loginB = p.identify({ id: 'second' }, { load: () => b.promise })
  a.resolve(snapshot())
  await loginA
  assert.equal(p.state, 'loading')
  assert.equal(p.records.size, 0)
  assert.equal(await p.sync(), false)
  await p.identify(null, null)
  b.reject(Error('network'))
  await loginB
  assert.equal(p.state, 'guest')
  assert.deepEqual([...p.records.values()], [local])
  assert.deepEqual(messages, [])
})

test('显式合并只追加缺少的自选，不覆盖同代码备注，只有另选参数才替换云端设置', async () => {
  const duplicate = { ...remote, note: '旧备注' }
  const { p, data, initial } = setup({ watchlist: [duplicate, local], settings: guestFilters })
  const added = [], filters = []
  const repo = {
    load: async () => snapshot([remote, ...added], filters.at(-1)),
    add: async items => added.push(...items),
    settings: async value => filters.push(value),
  }
  await p.identify(account, repo)
  assert.deepEqual(p.missing, [local])
  assert.equal(await p.merge(false, false), false)
  assert.equal(await p.merge(true, false), true)
  assert.deepEqual(added, [local])
  assert.deepEqual(p.records.get(remote.code), remote)
  assert.deepEqual(p.missing, [])
  assert.deepEqual(filters, [])
  assert.deepEqual(p.filters, cloudFilters)
  assert.equal(await p.merge(false, true), true)
  assert.deepEqual(filters, [guestFilters])
  assert.deepEqual(p.filters, guestFilters)
  assert.deepEqual(data, initial)
})

test('合并中切换账户时不再写入旧参数，旧请求结束不会触发新账户写入', async () => {
  const { p, data, initial } = setup()
  const pending = Promise.withResolvers()
  let settingsCalls = 0
  const repo = {
    load: async () => snapshot(),
    add: () => pending.promise,
    settings: async () => { settingsCalls++ },
  }
  await p.identify(account, repo)
  const saving = p.merge(true, true)
  assert.equal(p.state, 'saving')
  assert.equal(await p.saveFilters(guestFilters), false)
  await p.identify({ id: 'second' }, { ...repo, load: async () => snapshot([], defaults) })
  pending.resolve()
  assert.equal(await saving, false)
  assert.equal(settingsCalls, 0)
  assert.equal(p.state, 'ready')
  assert.equal(p.records.size, 0)
  assert.deepEqual(p.filters, defaults)
  assert.deepEqual(data, initial)
})

test('云端写入失败时不回写游客存储，阻止继续修改直至重新同步', async () => {
  const { p, data, initial } = setup()
  const repo = { load: async () => snapshot(), add: async () => { throw Error('network') } }
  await p.identify(account, repo)
  assert.equal(await p.saveItem(local), false)
  assert.equal(p.state, 'error')
  assert.equal(await p.remove(remote.code), false)
  assert.deepEqual([...p.records.values()], [remote])
  assert.deepEqual(data, initial)
  assert.equal(await p.sync(), true)
  assert.equal(p.canChange, true)
})

// Use the real Supabase query builder and intercept HTTP locally.
function mockRepository(respond) {
  const requests = []
  const client = createClient('https://screener.invalid', 'test', {
    accessToken: async () => 'test',
    global: { fetch: async (url, { method, headers, body }) => {
      const { pathname, searchParams } = new URL(url)
      const request = {
        table: pathname.split('/').at(-1), method, params: Object.fromEntries(searchParams),
        prefer: new Headers(headers).get('prefer'), body: body && JSON.parse(body),
      }
      requests.push(request)
      return Response.json(respond(request))
    } },
  })
  return { repo: repository(client, account.id), requests }
}

test('沪深 ETF 自选可从本机合并到云端，按账户保留加入时的三位收盘价', async () => {
  const { p, storage } = setup({ stars: ['159915', '510300', '590000', 510300] })
  assert.deepEqual([...p.records.keys()], ['159915', '510300'])
  const etf = entry('510300', { added_price: 4.067, added_on: '2026-12-11', note: '跟踪指数' })
  assert.equal(await p.saveItem(etf), true)
  assert.deepEqual(guestData(storage).records.get(etf.code), etf)
  const rows = []
  const { repo, requests } = mockRepository(({ table, method, body }) => {
    if (table !== 'watchlist') return []
    if (method === 'GET') return rows
    rows.push(...body)
    return []
  })
  await p.identify(account, repo)
  assert.equal(await p.merge(true, false), true)
  assert.deepEqual(requests.find(req => req.method === 'POST').body,
    [entry('159915'), etf].map(item => ({ ...item, user_id: account.id })))
  assert.equal(p.records.get(etf.code).added_price, 4.067)
  assert.equal(p.records.get(etf.code).note, etf.note)
  assert.throws(() => entry('590000'), /代码/)
})

test('编辑和删除都用旧版本校验，冲突不会覆盖数据或在网址中带上备注', async () => {
  const { p, messages, data, initial } = setup()
  const { repo, requests } = mockRepository(({ method, table }) =>
    method === 'GET' && table === 'watchlist' ? [remote] : [])
  await p.identify(account, repo)
  const before = p.records.get(remote.code)
  assert.equal(before.revision, remote.revision)
  assert.equal(await p.saveItem({ ...before, note: '修改', added_price: 11 }, before), false)
  const patch = requests.find(r => r.method === 'PATCH')
  assert.equal(patch.params.user_id, 'eq.first')
  assert.equal(patch.params.code, 'eq.' + remote.code)
  assert.equal(patch.params.revision, 'eq.' + remote.revision)
  assert.equal(patch.params.note, undefined)
  assert.equal(patch.params.group_name, undefined)
  const { revision, ...patchData } = patch.body
  assert.match(revision, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.notEqual(revision, remote.revision)
  assert.deepEqual(patchData, { group_name: '', note: '修改' })
  assert.match(messages.at(-1), /别处修改/)
  assert.equal(await p.sync(), true)
  assert.equal(await p.remove(remote.code), false)
  const remove = requests.find(r => r.method === 'DELETE')
  assert.deepEqual(remove.params, {
    user_id: 'eq.first', code: 'eq.' + remote.code, revision: 'eq.' + remote.revision, select: 'code',
  })
  assert.match(messages.at(-1), /别处修改/)
  assert.equal(p.state, 'error')
  assert.deepEqual(p.records.get(remote.code), remote)
  assert.deepEqual(data, initial)
})

test('编辑成功后重载新版本并用它删除，缺少版本时拒绝修改', async () => {
  const { p } = setup()
  let rows = [remote]
  const { repo, requests } = mockRepository(({ table, method, body, params }) => {
    if (table !== 'watchlist') return []
    if (method === 'GET') return rows
    if (params.revision !== 'eq.' + rows[0].revision) return []
    rows = method === 'PATCH' ? [{ ...rows[0], ...body }] : []
    return [{ code: remote.code }]
  })
  await p.identify(account, repo)
  assert.equal(await p.saveItem({ ...remote, note: '更新' }, remote), true)
  const next = p.records.get(remote.code)
  assert.equal(next.note, '更新')
  assert.notEqual(next.revision, remote.revision)
  assert.equal(await p.remove(remote.code), true)
  assert.equal(p.records.size, 0)
  const count = requests.length
  await assert.rejects(repo.edit(local, { note: '更新' }), /changed/)
  await assert.rejects(repo.remove(local), /changed/)
  assert.equal(requests.length, count)
})

test('按股票代码游标读取超过一页的自选，各项请求限定账户并在合并时跳过重复项', async () => {
  const firstPage = Array.from({ length: 500 }, (_, i) => entry(String(600000 + i)))
  const { repo, requests } = mockRepository(({ table, method, params }) => {
    if (method === 'DELETE') return [{ code: remote.code }]
    if (method !== 'GET' || table === 'screener_settings') return []
    return params.code === undefined ? firstPage : [entry('600500')]
  })
  const result = await repo.load()
  assert.equal(result.records.size, 501)
  assert.equal(result.hasFilters, false)
  assert.deepEqual(result.filters, defaults)
  const pages = requests.filter(r => r.table === 'watchlist')
  assert.deepEqual(pages.map(r => r.params.code), [undefined, 'gt.600499'])
  for (const page of pages) assert.ok(page.params.select.split(',').includes('revision'))
  await repo.add([{ ...local, user_id: 'other', revision: remote.revision }])
  await repo.settings(guestFilters)
  await repo.remove(remote)
  const [insert, settings, remove] = requests.slice(-3)
  assert.equal(insert.params.on_conflict, 'user_id,code')
  assert.match(insert.prefer, /ignore-duplicates/)
  assert.deepEqual(insert.body, [{ ...local, user_id: account.id }])
  assert.deepEqual(settings.body, { filters: guestFilters, user_id: account.id })
  assert.equal(remove.method, 'DELETE')
  assert.equal(remove.params.code, 'eq.' + remote.code)
  for (const req of requests.filter(r => r.method !== 'POST')) assert.equal(req.params.user_id, 'eq.first')
})
