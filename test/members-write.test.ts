import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call } from './support/app.ts'
import type { TestEnv } from './support/app.ts'
import { alice, createAdmin, createShop, mei, ming } from './support/admins.ts'

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
const WRITE = ['members.view', 'members.email', 'members.write']

const create = (env: TestEnv, token: string, json: unknown) =>
  call(env, '/api/members', { method: 'POST', token, json })
const remove = (env: TestEnv, token: string, id: number | string) =>
  call(env, `/api/members/${id}`, { method: 'DELETE', token })
const list = (env: TestEnv, token: string) => call(env, '/api/members', { token })
const memberIds = (res: { body: any }) => res.body.data.map((member: any) => member.id).sort()

const assertError = (res: { status: number; body: any }, status: number, code: string) => {
  assert.equal(res.status, status)
  assert.equal(res.body.error.code, code)
  assert.equal(typeof res.body.error.message, 'string')
}

describe('POST /api/members', () => {
  test('擁有者新增會員，回 201 與會員資料', async () => {
    const { env, owner } = await createShop()

    const res = await create(env, owner, { name: '林大華', email: 'hua@example.com' })

    assert.equal(res.status, 201)
    assert.equal(typeof res.body.id, 'number')
    assert.match(res.body.createdAt, ISO)
    assert.deepEqual(res.body, {
      id: res.body.id,
      name: '林大華',
      email: 'hua@example.com',
      createdAt: res.body.createdAt,
      orderCount: 0,
      totalSpent: 0,
      admin: null
    })
  })

  test('新增後出現在會員列表最前面', async () => {
    const { env, owner } = await createShop()

    const created = await create(env, owner, { name: '林大華', email: 'hua@example.com' })
    const res = await list(env, owner)

    assert.equal(res.body.total, 4)
    assert.deepEqual(res.body.data[0], created.body)
  })

  test('姓名去掉頭尾空白，Email 去掉頭尾空白並轉成小寫', async () => {
    const { env, owner } = await createShop()

    const res = await create(env, owner, { name: '  林大華 ', email: ' Hua@Example.COM ' })

    assert.equal(res.status, 201)
    assert.equal(res.body.name, '林大華')
    assert.equal(res.body.email, 'hua@example.com')
  })

  test('姓名可以剛好 50 個字（中文與 emoji 都算一個字）', async () => {
    const { env, owner } = await createShop()
    const name = '林'.repeat(49) + '😀'

    const res = await create(env, owner, { name, email: 'long@example.com' })

    assert.equal(res.status, 201)
    assert.equal(res.body.name, name)
  })

  const invalid: [string, unknown][] = [
    ['沒有 name', { email: 'a@example.com' }],
    ['name 不是字串', { name: 123, email: 'a@example.com' }],
    ['name 只有空白', { name: '   ', email: 'a@example.com' }],
    ['name 超過 50 個字', { name: '林'.repeat(51), email: 'a@example.com' }],
    ['沒有 email', { name: '林大華' }],
    ['email 不是字串', { name: '林大華', email: 42 }],
    ['email 沒有 @', { name: '林大華', email: 'example.com' }],
    ['email 沒有網域的點', { name: '林大華', email: 'a@example' }],
    ['email 中間有空白', { name: '林大華', email: 'a b@example.com' }],
    ['email 超過 254 個字元', { name: '林大華', email: `${'a'.repeat(243)}@example.com` }]
  ]
  for (const [label, json] of invalid) {
    test(`${label}回 400`, async () => {
      const { env, owner } = await createShop()

      assertError(await create(env, owner, json), 400, 'VALIDATION_ERROR')
      assert.equal((await list(env, owner)).body.total, 3)
    })
  }

  test('請求內容不是合法 JSON 回 400', async () => {
    const { env, owner } = await createShop()

    const res = await call(env, '/api/members', { method: 'POST', token: owner, body: '{name' })

    assertError(res, 400, 'VALIDATION_ERROR')
  })

  test('Email 已經有會員在用回 409，大小寫不同也算', async () => {
    const { env, owner } = await createShop()

    assertError(await create(env, owner, { name: '另一位', email: ming.email }), 409, 'EMAIL_TAKEN')
    assertError(await create(env, owner, { name: '另一位', email: 'MING@example.com' }), 409, 'EMAIL_TAKEN')
    assert.equal((await list(env, owner)).body.total, 3)
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    const res = await call(env, '/api/members', { method: 'POST', json: { name: '林大華', email: 'hua@example.com' } })

    assert.equal(res.status, 401)
  })

  test('管理員沒有 members.write 回 403，不會新增', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['members.view', 'members.email'])

    assertError(await create(env, admin.token, { name: '林大華', email: 'hua@example.com' }), 403, 'FORBIDDEN')
    assert.equal((await list(env, owner)).body.total, 3)
  })

  test('管理員有 members.write 可以新增，回應照他的權限拿掉欄位', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, WRITE)

    const res = await create(env, admin.token, { name: '林大華', email: 'hua@example.com' })

    assert.equal(res.status, 201)
    // 沒有 members.spending 看不到累計消費；不是擁有者看不到 admin。
    assert.deepEqual(Object.keys(res.body).sort(), ['createdAt', 'email', 'id', 'name', 'orderCount'])
  })
})

describe('DELETE /api/members/:id', () => {
  test('刪除有訂單的會員：回 204，會員與他的訂單都不見', async () => {
    const { env, owner } = await createShop()

    const res = await remove(env, owner, mei.id)

    assert.equal(res.status, 204)
    assert.equal(res.body, '')
    assert.deepEqual(memberIds(await list(env, owner)), [ming.id, alice.id].sort())
    const orders = await call(env, '/api/orders', { token: owner })
    assert.deepEqual(
      orders.body.data.map((order: any) => order.orderNo),
      ['ORD20261201001']
    )
  })

  test('刪除後統計跟著變', async () => {
    const { env, owner } = await createShop()

    await remove(env, owner, ming.id)
    const res = await call(env, '/api/orders/summary', { token: owner })

    // 王小明的已付款 3200 被刪掉，只剩陳美麗的未付款 1200。
    assert.deepEqual(res.body, { revenue: 0, paidCount: 0, pendingCount: 1 })
  })

  test('刪除沒有訂單的會員回 204', async () => {
    const { env, owner } = await createShop()

    assert.equal((await remove(env, owner, alice.id)).status, 204)
    assert.deepEqual(memberIds(await list(env, owner)), [ming.id, mei.id].sort())
  })

  test('刪除後可以用同一個 Email 再新增', async () => {
    const { env, owner } = await createShop()

    await remove(env, owner, alice.id)
    const res = await create(env, owner, { name: 'Alice Lin', email: alice.email })

    assert.equal(res.status, 201)
    assert.equal(res.body.orderCount, 0)
  })

  test('找不到會員回 404', async () => {
    const { env, owner } = await createShop()

    assertError(await remove(env, owner, 999), 404, 'NOT_FOUND')
    assertError(await remove(env, owner, 'abc'), 404, 'NOT_FOUND')
  })

  test('再刪一次同一位會員回 404', async () => {
    const { env, owner } = await createShop()

    await remove(env, owner, alice.id)

    assertError(await remove(env, owner, alice.id), 404, 'NOT_FOUND')
  })

  test('會員是管理員時回 409，要先拔除；拔除後就能刪', async () => {
    const { env, owner } = await createShop()
    await createAdmin(env, owner, mei, ['orders.view'])

    assertError(await remove(env, owner, mei.id), 409, 'MEMBER_IS_ADMIN')
    assert.equal((await list(env, owner)).body.total, 3)

    await call(env, `/api/admins/${mei.id}`, { method: 'DELETE', token: owner })
    assert.equal((await remove(env, owner, mei.id)).status, 204)
  })

  test('管理員不能刪除自己', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, WRITE)

    assertError(await remove(env, admin.token, ming.id), 409, 'MEMBER_IS_ADMIN')
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, `/api/members/${alice.id}`, { method: 'DELETE' })).status, 401)
  })

  test('管理員沒有 members.write 回 403，不會刪除', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['members.view', 'members.email'])

    assertError(await remove(env, admin.token, alice.id), 403, 'FORBIDDEN')
    assert.equal((await list(env, owner)).body.total, 3)
  })

  test('管理員有 members.write 可以刪除', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, WRITE)

    assert.equal((await remove(env, admin.token, mei.id)).status, 204)
    assert.deepEqual(memberIds(await list(env, owner)), [ming.id, alice.id].sort())
  })
})

describe('members.write 權限項目', () => {
  test('勾 members.write 要先勾看會員列表與看會員 Email', async () => {
    const { env, owner } = await createShop()
    const post = (permissions: string[]) =>
      call(env, '/api/admin-levels', { method: 'POST', token: owner, json: { name: `等級${permissions.length}`, permissions } })

    assertError(await post(['members.write']), 400, 'VALIDATION_ERROR')
    assertError(await post(['members.view', 'members.write']), 400, 'VALIDATION_ERROR')
    assert.equal((await post(WRITE)).status, 201)
  })
})
