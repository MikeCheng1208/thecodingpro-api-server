import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call } from './support/app.ts'
import type { TestEnv } from './support/app.ts'
import { createAdmin, createShop, mei, ming } from './support/admins.ts'

// 用指定的權限建一個管理員（王小明），回傳他的 token。
async function shopWith(permissions: string[]) {
  const { env, owner } = await createShop()
  const admin = await createAdmin(env, owner, ming, permissions)
  return { env, owner, token: admin.token }
}

const forbidden = (res: { status: number; body: any }) => {
  assert.equal(res.status, 403)
  assert.equal(res.body.error.code, 'FORBIDDEN')
}

const orderNos = (res: { body: any }) => res.body.data.map((order: any) => order.orderNo)

describe('GET /api/orders 的權限', () => {
  test('沒有看訂單的權限回 403', async () => {
    const { env, token } = await shopWith(['courses.view'])

    forbidden(await call(env, '/api/orders', { token }))
  })

  test('只有看訂單：沒有金額、會員 Email 與統計，其他欄位照常', async () => {
    const { env, token } = await shopWith(['orders.view'])

    const res = await call(env, '/api/orders', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      data: [
        {
          id: 3,
          orderNo: 'ORD20261203001',
          status: 'cancelled',
          createdAt: '2026-12-03T01:00:00Z',
          paidAt: null,
          member: { id: mei.id, name: mei.name },
          course: { id: 2, name: 'TypeScript 實戰' }
        },
        {
          id: 2,
          orderNo: 'ORD20261202001',
          status: 'pending',
          createdAt: '2026-12-02T01:00:00Z',
          paidAt: null,
          member: { id: mei.id, name: mei.name },
          course: { id: 1, name: 'JavaScript 入門' }
        },
        {
          id: 1,
          orderNo: 'ORD20261201001',
          status: 'paid',
          createdAt: '2026-12-01T01:00:00Z',
          paidAt: '2026-12-01T01:05:00Z',
          member: { id: ming.id, name: ming.name },
          course: { id: 2, name: 'TypeScript 實戰' }
        }
      ],
      total: 3,
      page: 1,
      pageSize: 20
    })
  })

  test('加上訂單金額：看得到 amount，仍然沒有 Email 與統計', async () => {
    const { env, token } = await shopWith(['orders.view', 'orders.amount'])

    const res = await call(env, '/api/orders', { token })

    assert.deepEqual(
      res.body.data.map((order: any) => order.amount),
      [3200, 1200, 3200]
    )
    assert.ok(!('email' in res.body.data[0].member))
    assert.ok(!('summary' in res.body))
  })

  test('加上會員 Email：訂單上的會員看得到 email', async () => {
    const { env, token } = await shopWith(['orders.view', 'members.email'])

    const res = await call(env, '/api/orders', { token })

    assert.deepEqual(res.body.data[0].member, { id: mei.id, name: mei.name, email: mei.email })
    assert.ok(!('amount' in res.body.data[0]))
  })

  test('加上統計：回應帶 summary', async () => {
    const { env, token } = await shopWith(['orders.view', 'orders.summary'])

    const res = await call(env, '/api/orders', { token })

    assert.deepEqual(res.body.summary, { revenue: 3200, paidCount: 1, pendingCount: 1 })
  })

  test('看不到 Email 的人，搜尋不會比對 Email', async () => {
    const { env, token } = await shopWith(['orders.view'])

    const byEmail = await call(env, '/api/orders?q=mei@example', { token })
    const byOrderNo = await call(env, '/api/orders?q=20261202', { token })

    assert.equal(byEmail.body.total, 0)
    assert.deepEqual(orderNos(byOrderNo), ['ORD20261202001'])
  })

  test('看得到 Email 的人，搜尋會比對 Email', async () => {
    const { env, token } = await shopWith(['orders.view', 'members.email'])

    const res = await call(env, '/api/orders?q=mei@example', { token })

    assert.deepEqual(orderNos(res), ['ORD20261203001', 'ORD20261202001'])
  })
})

describe('GET /api/orders/summary', () => {
  test('只有統計權限的人拿得到三個數字', async () => {
    const { env, token } = await shopWith(['orders.summary'])

    const res = await call(env, '/api/orders/summary', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { revenue: 3200, paidCount: 1, pendingCount: 1 })
  })

  test('只有統計權限的人看不到訂單明細', async () => {
    const { env, token } = await shopWith(['orders.summary'])

    forbidden(await call(env, '/api/orders', { token }))
  })

  test('沒有統計權限回 403', async () => {
    const { env, token } = await shopWith(['orders.view', 'orders.amount'])

    forbidden(await call(env, '/api/orders/summary', { token }))
  })

  test('擁有者拿得到', async () => {
    const { env, owner } = await createShop()

    const res = await call(env, '/api/orders/summary', { token: owner })

    assert.deepEqual(res.body, { revenue: 3200, paidCount: 1, pendingCount: 1 })
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/orders/summary')).status, 401)
  })
})

describe('PATCH /api/orders/:id 的權限', () => {
  const pay = (env: TestEnv, token: string) =>
    call(env, '/api/orders/2', { method: 'PATCH', token, json: { status: 'paid' } })

  test('沒有改訂單的權限回 403，訂單沒有被改', async () => {
    const { env, owner, token } = await shopWith(['orders.view', 'orders.amount'])

    forbidden(await pay(env, token))

    const orders = await call(env, '/api/orders?status=pending', { token: owner })
    assert.deepEqual(orderNos(orders), ['ORD20261202001'])
  })

  test('有改訂單的權限可以改，回傳的訂單一樣只有看得到的欄位', async () => {
    const { env, token } = await shopWith(['orders.view', 'orders.update'])

    const res = await pay(env, token)

    assert.equal(res.status, 200)
    assert.equal(res.body.status, 'paid')
    assert.ok(!('amount' in res.body))
    assert.deepEqual(res.body.member, { id: mei.id, name: mei.name })
  })
})

describe('GET /api/members 的權限', () => {
  test('沒有看會員的權限回 403', async () => {
    const { env, token } = await shopWith(['orders.view', 'members.email'])

    forbidden(await call(env, '/api/members', { token }))
  })

  test('只有看會員：沒有 Email、累計消費與管理員標記', async () => {
    const { env, token } = await shopWith(['members.view'])

    const res = await call(env, '/api/members', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.data, [
      { id: 3, name: 'Alice Lin', createdAt: '2026-12-01T00:00:00Z', orderCount: 0 },
      { id: 2, name: '陳美麗', createdAt: '2026-11-15T09:30:00Z', orderCount: 2 },
      { id: 1, name: '王小明', createdAt: '2026-10-01T08:00:00Z', orderCount: 1 }
    ])
  })

  test('加上會員 Email 與累計消費就看得到', async () => {
    const { env, token } = await shopWith(['members.view', 'members.email', 'members.spending'])

    const res = await call(env, '/api/members', { token })

    assert.deepEqual(res.body.data[2], {
      id: 1,
      name: '王小明',
      email: 'ming@example.com',
      createdAt: '2026-10-01T08:00:00Z',
      orderCount: 1,
      totalSpent: 3200
    })
  })

  test('看不到 Email 的人，搜尋只比對姓名', async () => {
    const { env, token } = await shopWith(['members.view'])

    const byEmail = await call(env, '/api/members?q=test.dev', { token })
    const byName = await call(env, '/api/members?q=Alice', { token })

    assert.equal(byEmail.body.total, 0)
    assert.equal(byName.body.total, 1)
  })

  test('擁有者多看到 admin 欄位：管理員帶等級，其他人是 null', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, mei, ['orders.view'])

    const res = await call(env, '/api/members', { token: owner })

    assert.deepEqual(
      res.body.data.map((member: any) => [member.id, member.admin]),
      [
        [3, null],
        [2, { levelId: admin.level.id, levelName: admin.level.name }],
        [1, null]
      ]
    )
  })
})

describe('課程 API 的權限', () => {
  const course = { name: '新課程', price: 900, isPublished: true }

  test('沒有看課程的權限回 403', async () => {
    const { env, token } = await shopWith(['orders.view'])

    forbidden(await call(env, '/api/courses', { token }))
  })

  test('只有看課程：沒有價格', async () => {
    const { env, token } = await shopWith(['courses.view'])

    const res = await call(env, '/api/courses', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.data, [
      { id: 2, name: 'TypeScript 實戰', isPublished: false },
      { id: 1, name: 'JavaScript 入門', isPublished: true }
    ])
  })

  test('加上課程價格就看得到 price', async () => {
    const { env, token } = await shopWith(['courses.view', 'courses.price'])

    const res = await call(env, '/api/courses', { token })

    assert.deepEqual(
      res.body.data.map((item: any) => item.price),
      [3200, 1200]
    )
  })

  test('沒有編輯課程的權限：新增與編輯都回 403，資料沒有變', async () => {
    const { env, owner, token } = await shopWith(['courses.view', 'courses.price'])

    forbidden(await call(env, '/api/courses', { method: 'POST', token, json: course }))
    forbidden(await call(env, '/api/courses/1', { method: 'PUT', token, json: course }))

    const list = await call(env, '/api/courses', { token: owner })
    assert.equal(list.body.total, 2)
    assert.equal(list.body.data[1].name, 'JavaScript 入門')
  })

  test('有編輯課程的權限：可以新增與編輯', async () => {
    const { env, token } = await shopWith(['courses.view', 'courses.price', 'courses.write'])

    const created = await call(env, '/api/courses', { method: 'POST', token, json: course })
    const updated = await call(env, '/api/courses/1', { method: 'PUT', token, json: { ...course, price: 1000 } })

    assert.equal(created.status, 201)
    assert.deepEqual(created.body, { id: created.body.id, ...course })
    assert.equal(updated.status, 200)
    assert.equal(updated.body.price, 1000)
  })
})

describe('四種範例身分', () => {
  const reach = async (env: TestEnv, token: string) => ({
    orders: (await call(env, '/api/orders', { token })).status,
    summary: (await call(env, '/api/orders/summary', { token })).status,
    members: (await call(env, '/api/members', { token })).status,
    courses: (await call(env, '/api/courses', { token })).status
  })

  test('客服：看訂單與會員，看不到統計與課程', async () => {
    const { env, token } = await shopWith([
      'orders.view',
      'orders.amount',
      'orders.update',
      'members.view',
      'members.email',
      'members.spending'
    ])

    assert.deepEqual(await reach(env, token), { orders: 200, summary: 403, members: 200, courses: 403 })
  })

  test('講師：看訂單與課程，看不到會員與統計', async () => {
    const { env, token } = await shopWith(['orders.view', 'courses.view', 'courses.price', 'courses.write'])

    assert.deepEqual(await reach(env, token), { orders: 200, summary: 403, members: 403, courses: 200 })
  })

  test('財務：看訂單與統計，看不到會員與課程', async () => {
    const { env, token } = await shopWith(['orders.view', 'orders.amount', 'orders.summary'])

    assert.deepEqual(await reach(env, token), { orders: 200, summary: 200, members: 403, courses: 403 })
  })

  test('觀察者：只看得到統計', async () => {
    const { env, token } = await shopWith(['orders.summary'])

    assert.deepEqual(await reach(env, token), { orders: 403, summary: 200, members: 403, courses: 403 })
  })
})
