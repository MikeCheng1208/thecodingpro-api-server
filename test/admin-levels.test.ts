import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call } from './support/app.ts'
import type { TestEnv } from './support/app.ts'
import { createAdmin, createLevel, createShop, mei, ming } from './support/admins.ts'

const ALL = [
  'orders.view',
  'orders.amount',
  'orders.summary',
  'orders.update',
  'members.view',
  'members.email',
  'members.spending',
  'members.write',
  'courses.view',
  'courses.price',
  'courses.write',
  'reports.revenue',
  'reports.export'
]

const post = (env: TestEnv, token: string, json: unknown) =>
  call(env, '/api/admin-levels', { method: 'POST', token, json })
const put = (env: TestEnv, token: string, id: number | string, json: unknown) =>
  call(env, `/api/admin-levels/${id}`, { method: 'PUT', token, json })
const remove = (env: TestEnv, token: string, id: number | string) =>
  call(env, `/api/admin-levels/${id}`, { method: 'DELETE', token })

describe('GET /api/permissions', () => {
  test('擁有者拿到 13 個權限項目，每項有代碼、分組、名稱與前置條件', async () => {
    const { env, owner } = await createShop()

    const res = await call(env, '/api/permissions', { token: owner })

    assert.equal(res.status, 200)
    assert.deepEqual(
      res.body.data.map((item: any) => item.code),
      ALL
    )
    for (const item of res.body.data) {
      assert.equal(typeof item.group, 'string')
      assert.equal(typeof item.label, 'string')
      assert.ok(Array.isArray(item.requires))
      assert.ok(Array.isArray(item.requiresAny))
    }
    const byCode = Object.fromEntries(res.body.data.map((item: any) => [item.code, item]))
    assert.deepEqual(byCode['orders.amount'].requires, ['orders.view'])
    assert.deepEqual(byCode['orders.summary'].requires, [])
    assert.deepEqual(byCode['courses.write'].requires, ['courses.view', 'courses.price'])
    assert.deepEqual(byCode['members.write'].requires, ['members.view', 'members.email'])
    assert.deepEqual(byCode['members.email'].requiresAny, ['orders.view', 'members.view'])
    assert.deepEqual(byCode['reports.export'].requiresAny, ['orders.view', 'reports.revenue'])
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/permissions')).status, 401)
  })

  test('管理員不能看，回 403', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ALL)

    const res = await call(env, '/api/permissions', { token: admin.token })

    assert.equal(res.status, 403)
    assert.equal(res.body.error.code, 'FORBIDDEN')
  })
})

describe('POST /api/admin-levels', () => {
  test('新增等級回 201 與完整的等級', async () => {
    const { env, owner } = await createShop()

    const res = await post(env, owner, {
      name: '客服',
      description: '查訂單與會員',
      permissions: ['orders.view', 'orders.update']
    })

    assert.equal(res.status, 201)
    assert.equal(typeof res.body.id, 'number')
    assert.deepEqual(res.body, {
      id: res.body.id,
      name: '客服',
      description: '查訂單與會員',
      permissions: ['orders.view', 'orders.update'],
      adminCount: 0
    })
  })

  test('名稱去掉頭尾空白，沒給說明就是空字串', async () => {
    const { env, owner } = await createShop()

    const res = await post(env, owner, { name: '  財務  ', permissions: [] })

    assert.equal(res.status, 201)
    assert.equal(res.body.name, '財務')
    assert.equal(res.body.description, '')
    assert.deepEqual(res.body.permissions, [])
  })

  test('權限依固定順序回傳，重複的只算一次', async () => {
    const { env, owner } = await createShop()

    const res = await post(env, owner, {
      name: '講師',
      permissions: ['courses.write', 'courses.view', 'courses.price', 'courses.view']
    })

    assert.equal(res.status, 201)
    assert.deepEqual(res.body.permissions, ['courses.view', 'courses.price', 'courses.write'])
  })

  test('只有統計權限也可以，不需要先有看訂單', async () => {
    const { env, owner } = await createShop()

    const res = await post(env, owner, { name: '觀察者', permissions: ['orders.summary'] })

    assert.equal(res.status, 201)
  })

  test('會員 Email 只要有看訂單或看會員其中一個就能勾', async () => {
    const { env, owner } = await createShop()

    const viaOrders = await post(env, owner, { name: '甲', permissions: ['orders.view', 'members.email'] })
    const viaMembers = await post(env, owner, { name: '乙', permissions: ['members.view', 'members.email'] })

    assert.equal(viaOrders.status, 201)
    assert.equal(viaMembers.status, 201)
  })

  const invalid: [string, unknown][] = [
    ['沒有 name', { permissions: [] }],
    ['name 是空白', { name: '   ', permissions: [] }],
    ['name 超過 30 個字', { name: '等'.repeat(31), permissions: [] }],
    ['name 不是字串', { name: 123, permissions: [] }],
    ['description 不是字串', { name: '甲', description: 5, permissions: [] }],
    ['description 超過 200 個字', { name: '甲', description: '說'.repeat(201), permissions: [] }],
    ['沒有 permissions', { name: '甲' }],
    ['permissions 不是陣列', { name: '甲', permissions: 'orders.view' }],
    ['permissions 有不認得的代碼', { name: '甲', permissions: ['orders.delete'] }],
    ['permissions 有不是字串的項目', { name: '甲', permissions: [1] }],
    ['勾了訂單金額卻沒勾看訂單', { name: '甲', permissions: ['orders.amount'] }],
    ['勾了改訂單卻沒勾看訂單', { name: '甲', permissions: ['orders.update'] }],
    ['勾了會員 Email 卻沒有看訂單也沒有看會員', { name: '甲', permissions: ['members.email'] }],
    ['勾了累計消費卻沒勾看會員', { name: '甲', permissions: ['members.spending'] }],
    ['勾了課程價格卻沒勾看課程', { name: '甲', permissions: ['courses.price'] }],
    ['勾了編輯課程卻沒勾課程價格', { name: '甲', permissions: ['courses.view', 'courses.write'] }]
  ]
  for (const [title, body] of invalid) {
    test(`${title}：回 400`, async () => {
      const { env, owner } = await createShop()

      const res = await post(env, owner, body)

      assert.equal(res.status, 400)
      assert.equal(res.body.error.code, 'VALIDATION_ERROR')
    })
  }

  test('name 剛好 30 個字可以', async () => {
    const { env, owner } = await createShop()

    assert.equal((await post(env, owner, { name: '等'.repeat(30), permissions: [] })).status, 201)
  })

  test('名稱重複回 409', async () => {
    const { env, owner } = await createShop()
    await createLevel(env, owner, '客服', [])

    const res = await post(env, owner, { name: '客服', permissions: [] })

    assert.equal(res.status, 409)
    assert.equal(res.body.error.code, 'LEVEL_NAME_TAKEN')
  })
})

describe('GET /api/admin-levels', () => {
  test('回傳全部等級，帶權限與管理員人數', async () => {
    const { env, owner } = await createShop()
    const empty = await createLevel(env, owner, '空的', [])
    const admin = await createAdmin(env, owner, ming, ['orders.view'])

    const res = await call(env, '/api/admin-levels', { token: owner })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      data: [
        { id: empty.id, name: '空的', description: '', permissions: [], adminCount: 0 },
        { id: admin.level.id, name: admin.level.name, description: '', permissions: ['orders.view'], adminCount: 1 }
      ]
    })
  })

  test('沒有等級時回空陣列', async () => {
    const { env, owner } = await createShop()

    const res = await call(env, '/api/admin-levels', { token: owner })

    assert.deepEqual(res.body, { data: [] })
  })
})

describe('PUT /api/admin-levels/:id', () => {
  test('整份取代名稱、說明與權限', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', ['orders.view', 'orders.update'])

    const res = await put(env, owner, level.id, {
      name: '資深客服',
      description: '可以看金額',
      permissions: ['orders.view', 'orders.amount']
    })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      id: level.id,
      name: '資深客服',
      description: '可以看金額',
      permissions: ['orders.view', 'orders.amount'],
      adminCount: 0
    })
    const list = await call(env, '/api/admin-levels', { token: owner })
    assert.deepEqual(list.body.data, [res.body])
  })

  test('名稱不變只改權限可以', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', [])

    const res = await put(env, owner, level.id, { name: '客服', permissions: ['orders.view'] })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.permissions, ['orders.view'])
  })

  test('改成別的等級已經用掉的名稱回 409', async () => {
    const { env, owner } = await createShop()
    await createLevel(env, owner, '客服', [])
    const level = await createLevel(env, owner, '財務', [])

    const res = await put(env, owner, level.id, { name: '客服', permissions: [] })

    assert.equal(res.status, 409)
    assert.equal(res.body.error.code, 'LEVEL_NAME_TAKEN')
  })

  test('欄位不合規定回 400，原本的設定不變', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', ['orders.view'])

    const res = await put(env, owner, level.id, { name: '客服', permissions: ['orders.amount'] })

    assert.equal(res.status, 400)
    const list = await call(env, '/api/admin-levels', { token: owner })
    assert.deepEqual(list.body.data[0].permissions, ['orders.view'])
  })

  test('等級不存在回 404', async () => {
    const { env, owner } = await createShop()

    const res = await put(env, owner, 999, { name: '客服', permissions: [] })

    assert.equal(res.status, 404)
    assert.equal(res.body.error.code, 'NOT_FOUND')
  })

  test('id 不是數字回 404', async () => {
    const { env, owner } = await createShop()

    assert.equal((await put(env, owner, 'abc', { name: '客服', permissions: [] })).status, 404)
  })

  test('改了權限，該等級的管理員下一個請求就生效', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['courses.view'])
    assert.equal((await call(env, '/api/orders', { token: admin.token })).status, 403)

    await put(env, owner, admin.level.id, { name: admin.level.name, permissions: ['orders.view'] })

    assert.equal((await call(env, '/api/orders', { token: admin.token })).status, 200)
    assert.equal((await call(env, '/api/courses', { token: admin.token })).status, 403)
  })
})

describe('DELETE /api/admin-levels/:id', () => {
  test('刪除沒人在用的等級回 204', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', ['orders.view'])

    const res = await remove(env, owner, level.id)

    assert.equal(res.status, 204)
    const list = await call(env, '/api/admin-levels', { token: owner })
    assert.deepEqual(list.body.data, [])
  })

  test('刪掉之後同一個名稱可以再建一次', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', ['orders.view'])
    await remove(env, owner, level.id)

    const res = await post(env, owner, { name: '客服', permissions: [] })

    assert.equal(res.status, 201)
    assert.deepEqual(res.body.permissions, [])
  })

  test('還有管理員在用回 409，等級還在', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])

    const res = await remove(env, owner, admin.level.id)

    assert.equal(res.status, 409)
    assert.equal(res.body.error.code, 'LEVEL_IN_USE')
    const list = await call(env, '/api/admin-levels', { token: owner })
    assert.equal(list.body.data.length, 1)
  })

  test('把人拔除之後就可以刪', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])
    await call(env, `/api/admins/${ming.id}`, { method: 'DELETE', token: owner })

    assert.equal((await remove(env, owner, admin.level.id)).status, 204)
  })

  test('等級不存在回 404', async () => {
    const { env, owner } = await createShop()

    assert.equal((await remove(env, owner, 999)).status, 404)
    assert.equal((await remove(env, owner, 'abc')).status, 404)
  })
})

describe('只有擁有者能管理等級', () => {
  test('管理員呼叫四支等級 API 都回 403', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ALL)
    const body = { name: '新等級', permissions: [] }

    const results = [
      await call(env, '/api/admin-levels', { token: admin.token }),
      await post(env, admin.token, body),
      await put(env, admin.token, admin.level.id, body),
      await remove(env, admin.token, admin.level.id)
    ]

    for (const res of results) {
      assert.equal(res.status, 403)
      assert.equal(res.body.error.code, 'FORBIDDEN')
    }
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/admin-levels')).status, 401)
    assert.equal((await call(env, '/api/admin-levels', { method: 'POST', json: {} })).status, 401)
  })

  test('管理員自己升級失敗後，權限沒有變', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, mei, ['courses.view'])

    await put(env, admin.token, admin.level.id, { name: admin.level.name, permissions: ALL })

    assert.equal((await call(env, '/api/orders', { token: admin.token })).status, 403)
  })
})
