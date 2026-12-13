import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { defaults } from '../engine.mjs'

// PostgreSQL in memory, with only the Supabase roles and JWT subject simulated.
test('Supabase 自选和筛选参数', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const dir = new URL('../supabase/migrations/', import.meta.url)
  const migrations = (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()
  const sql = (await Promise.all(migrations.map(f => readFile(new URL(f,dir),'utf8')))).join('\n')
  const a = '11111111-1111-4111-a111-111111111111'
  const b = '22222222-2222-4222-a222-222222222222'
  const other = '33333333-3333-4333-a333-333333333333'
  const tables = ['watchlist', 'screener_settings']
  const rows = async (query, ...params) => (await db.query(query, params)).rows
  const denied = (query, ...params) => assert.rejects(rows(query, ...params), { code: '42501' })
  const become = async id => {
    await db.exec('reset role')
    await rows("select set_config('request.jwt.claim.sub', $1, false)", id || '')
    await db.exec(id ? 'set role authenticated' : 'set role anon')
  }
  const add = (id, code) => rows('insert into watchlist (user_id,code) values ($1,$2) returning *', id, code)
  const save = (id, value) => rows(`
    insert into screener_settings (user_id,filters) values ($1,$2)
    on conflict (user_id) do update set filters = excluded.filters returning filters`,
    id, JSON.stringify(value))

  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    grant usage on schema auth to authenticated;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    alter default privileges in schema public grant all on tables to authenticated, anon;
  `)
  await rows('insert into auth.users values ($1),($2)', a, b)
  await db.exec(sql)

  await t.test('匿名无权限，登录用户不能清空整张表', async () => {
    await become(null)
    for (const table of tables) {
      await denied('select * from ' + table)
      await denied('delete from ' + table)
    }
    await assert.rejects(add(a, '600000'), { code: '42501' })
    await assert.rejects(save(a, defaults), { code: '42501' })
    await become(a)
    for (const table of tables) await denied('truncate ' + table)
  })

  await t.test('可保存旧自选、更新分组备注和参数，重复迁移保留数据', async () => {
    await become(a)
    const [entry] = await add(a, '600000')
    assert.equal(entry.note, '')
    assert.equal(entry.group_name, '')
    assert.equal(entry.added_price, null)
    assert.equal(entry.added_on, null)
    assert.ok(entry.created_at)
    await assert.rejects(add(a, '600000'), { code: '23505' })
    await rows(`update watchlist set note = '关注成交量', group_name = '观察',
      added_on = '2026-12-11', added_price = 8.26`)
    await save(a, defaults)
    await save(a, { ...defaults, days: 1, excludeST: true, cap: 100 })
    await db.exec('reset role')
    await db.exec(sql)
    await become(a)
    assert.deepEqual(await rows('select code, note, group_name, added_price from watchlist'),
      [{ code: '600000', note: '关注成交量', group_name: '观察', added_price: 8.26 }])
    assert.deepEqual(await rows('select filters from screener_settings'),
      [{ filters: { ...defaults, days: 1, excludeST: true, cap: 100 } }])
  })

  await t.test('重复合并本机自选保留云端备注，缺少用户标识不能读写', async () => {
    await become(a)
    await rows(`insert into watchlist (user_id,code) values ($1,'600000'),($1,'000001')
      on conflict (user_id, code) do nothing`, a)
    assert.deepEqual(await rows('select code, note from watchlist order by code'),
      [{ code: '000001', note: '' }, { code: '600000', note: '关注成交量' }])
    await rows("delete from watchlist where code = '000001'")
    await rows("select set_config('request.jwt.claim.sub', '', false)")
    for (const table of tables) assert.deepEqual(await rows('select * from ' + table), [])
    await assert.rejects(add(a, '000001'), { code: '42501' })
    await assert.rejects(save(a, defaults), { code: '42501' })
  })

  await t.test('旧版本不能覆盖或删除新备注，重新加入时也生成新版本', async () => {
    await become(a)
    const code = '300001'
    const [original] = await add(a, code)
    const next = crypto.randomUUID()
    assert.ok(original.revision)
    const edit = (revision, note) => rows(`
      update watchlist set note = $4, revision = $5
      where user_id = $1 and code = $2 and revision = $3 returning code`,
      a, code, revision, note, next)
    const remove = revision => rows(`
      delete from watchlist where user_id = $1 and code = $2 and revision = $3 returning code`,
      a, code, revision)
    assert.deepEqual(await edit(original.revision, '新版'), [{ code }])
    assert.deepEqual(await edit(original.revision, '旧版'), [])
    assert.deepEqual(await remove(original.revision), [])
    assert.deepEqual(await rows('select note, revision from watchlist where code = $1', code),
      [{ note: '新版', revision: next }])
    assert.deepEqual(await remove(next), [{ code }])
    const [fresh] = await add(a, code)
    assert.notEqual(fresh.revision, original.revision)
    assert.deepEqual(await remove(next), [])
    assert.deepEqual(await remove(fresh.revision), [{ code }])
  })

  await t.test('两个用户可关注同一股票，无法互相读取、修改、冒名新增或删除', async () => {
    await become(b)
    await assert.rejects(add(a, '300001'), { code: '42501' })
    await assert.rejects(save(a, defaults), { code: '42501' })
    await add(b, '600000')
    await save(b, defaults)
    for (const table of tables) {
      assert.deepEqual(await rows('select user_id from ' + table), [{ user_id: b }])
      assert.deepEqual(await rows('update ' + table + ' set user_id = user_id where user_id = $1 returning *', a), [])
      assert.deepEqual(await rows('delete from ' + table + ' where user_id = $1 returning *', a), [])
      await denied('update ' + table + ' set user_id = $1', a)
      assert.deepEqual(await rows('delete from ' + table + ' returning user_id'), [{ user_id: b }])
    }
    await become(a)
    for (const table of tables) assert.deepEqual(await rows('select user_id from ' + table), [{ user_id: a }])
  })

  await t.test('沪深 ETF 可以保存三位小数的加入价格，且仍然按用户隔离', async () => {
    await become(a)
    for (const code of ['510300','159915','588000','511880','520000','530000','551000','562500']) {
      await add(a, code)
      await rows('update watchlist set added_price = 1.234 where code = $1',code)
    }
    await become(b)
    assert.deepEqual(await rows('select * from watchlist'),[])
    await assert.rejects(add(a,'158000'), {code:'42501'})
    await become(a)
    assert.equal((await rows('delete from watchlist where added_price = 1.234 returning code')).length,8)
  })

  await t.test('代码、分组、备注、价格、日期及筛选条件校验', async () => {
    await become(a)
    for (const code of ['900000', '68000', '0012345', '3000a1', '600000\n']) {
      await assert.rejects(add(a, code), { code: '23514' })
    }
    for (const expr of ["group_name = repeat('股',21)", "note = repeat('注',301)", 'added_price = 0',
      "added_price = 'NaN'", "added_price = 'Infinity'", "added_on = '-Infinity'"]) {
      await assert.rejects(rows('update watchlist set ' + expr), { code: '23514' })
    }
    await save(a, { days: 60, drop: 0, position: 100, volume: 0.1, cap: 0.01, excludeST: true })
    await save(a, { days: 1, drop: 100, position: 1, volume: 5, cap: 100000, excludeST: false })
    for (const bad of [{ extra: 1 }, { days: 0 }, { days: 1.3 }, { days: 61 }, { drop: 101 },
      { position: 0 }, { volume: null }, { volume: '1.5' }, { volume: 5.1 }, { volume: 0.09 },
      { cap: undefined }, { cap: 100001 }, { cap: -1 }, { excludeST: 0 }]) {
      await assert.rejects(save(a, { ...defaults, ...bad }), { code: '23514' })
    }
  })

  await t.test('必须有真实用户记录，删除用户时级联清除自选和参数', async () => {
    await become(other)
    await assert.rejects(add(other, '680001'), { code: '23503' })
    await assert.rejects(save(other, defaults), { code: '23503' })
    await db.exec('reset role')
    await rows('delete from auth.users where id = $1', a)
    for (const table of tables) assert.deepEqual(await rows('select * from ' + table), [])
  })
})
