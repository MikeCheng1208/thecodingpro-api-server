import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call, createEnv, login } from './support/app.ts'
import { createTables, insertCourse, insertMember, insertOrder } from './support/fixtures.ts'

const ming = { id: 1, name: '王小明', email: 'ming@example.com' }
const mei = { id: 2, name: '陳美麗', email: 'mei@example.com' }
const js = { id: 1, name: 'JavaScript 入門' }
const ts = { id: 2, name: 'TypeScript 實戰' }

async function setup() {
  const env = createEnv()
  await createTables(env)
  await insertCourse(env, { ...js, price: 1200 })
  await insertCourse(env, { ...ts, price: 3200 })
  await insertMember(env, { ...ming, createdAt: '2026-10-01T08:00:00Z' })
  await insertMember(env, { ...mei, createdAt: '2026-11-15T09:30:00Z' })

  await insertOrder(env, {
    id: 1, orderNo: 'ORD20261201001', memberId: 1, courseId: 1, amount: 1200,
    status: 'paid', createdAt: '2026-12-01T01:00:00Z', paidAt: '2026-12-01T01:05:00Z'
  })
  await insertOrder(env, {
    id: 2, orderNo: 'ORD20261205001', memberId: 1, courseId: 2, amount: 3200,
    status: 'pending', createdAt: '2026-12-05T02:00:00Z'
  })
  await insertOrder(env, {
    id: 3, orderNo: 'ORD20261210001', memberId: 2, courseId: 2, amount: 3200,
    status: 'paid', createdAt: '2026-12-10T03:00:00Z', paidAt: '2026-12-10T03:10:00Z'
  })
  await insertOrder(env, {
    id: 4, orderNo: 'ORD20261212001', memberId: 2, courseId: 1, amount: 1200,
    status: 'cancelled', createdAt: '2026-12-12T04:00:00Z'
  })
  await insertOrder(env, {
    id: 5, orderNo: 'ORD20261215001', memberId: 2, courseId: 1, amount: 1200,
    status: 'pending', createdAt: '2026-12-15T05:00:00Z'
  })

  return { env, token: await login(env) }
}

// 上面 5 筆訂單的統計：已付款 1200 + 3200，未付款 2 筆。
const SUMMARY = { revenue: 4400, paidCount: 2, pendingCount: 2 }

const ids = (res: { body: any }) => res.body.data.map((order: any) => order.id)

const assertError = (res: { status: number; body: any }, status: number) => {
  assert.equal(res.status, status)
  assert.equal(typeof res.body.error.code, 'string')
  assert.equal(typeof res.body.error.message, 'string')
}

describe('GET /api/orders', () => {
  test('回傳訂單列表，依建立時間新到舊，每筆帶會員與課程', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/orders', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(ids(res), [5, 4, 3, 2, 1])
    assert.deepEqual(res.body.data[0], {
      id: 5,
      orderNo: 'ORD20261215001',
      amount: 1200,
      status: 'pending',
      createdAt: '2026-12-15T05:00:00Z',
      paidAt: null,
      member: mei,
      course: js
    })
    assert.deepEqual(res.body.data[4], {
      id: 1,
      orderNo: 'ORD20261201001',
      amount: 1200,
      status: 'paid',
      createdAt: '2026-12-01T01:00:00Z',
      paidAt: '2026-12-01T01:05:00Z',
      member: ming,
      course: js
    })
  })

  test('回傳分頁資訊與 3 張數字卡的統計', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/orders', { token })

    assert.equal(res.body.total, 5)
    assert.equal(res.body.page, 1)
    assert.equal(res.body.pageSize, 20)
    assert.deepEqual(res.body.summary, SUMMARY)
  })

  test('status 篩選訂單狀態', async () => {
    const { env, token } = await setup()

    const paid = await call(env, '/api/orders?status=paid', { token })
    const pending = await call(env, '/api/orders?status=pending', { token })
    const cancelled = await call(env, '/api/orders?status=cancelled', { token })

    assert.deepEqual(ids(paid), [3, 1])
    assert.equal(paid.body.total, 2)
    assert.deepEqual(ids(pending), [5, 2])
    assert.deepEqual(ids(cancelled), [4])
  })

  test('summary 算的是全部訂單，不受篩選條件影響', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/orders?status=cancelled&memberId=2&q=ORD', { token })

    assert.equal(res.body.total, 1)
    assert.deepEqual(res.body.summary, SUMMARY)
  })

  test('status 不是三種狀態之一回 400', async () => {
    const { env, token } = await setup()

    assertError(await call(env, '/api/orders?status=refunded', { token }), 400)
  })

  test('q 比對訂單編號，部分符合且不分大小寫', async () => {
    const { env, token } = await setup()

    const exact = await call(env, '/api/orders?q=20261210', { token })
    const prefix = await call(env, '/api/orders?q=ord2026121', { token })

    assert.deepEqual(ids(exact), [3])
    assert.deepEqual(ids(prefix), [5, 4, 3])
    assert.equal(prefix.body.total, 3)
  })

  test('q 比對會員 Email，部分符合即可', async () => {
    const { env, token } = await setup()

    const res = await call(env, `/api/orders?q=${encodeURIComponent('ming@')}`, { token })

    assert.deepEqual(ids(res), [2, 1])
  })

  test('q 不比對會員姓名', async () => {
    const { env, token } = await setup()

    const res = await call(env, `/api/orders?q=${encodeURIComponent('小明')}`, { token })

    assert.deepEqual(res.body.data, [])
    assert.equal(res.body.total, 0)
  })

  test('memberId 只回這位會員的訂單', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/orders?memberId=2', { token })

    assert.deepEqual(ids(res), [5, 4, 3])
    assert.equal(res.body.total, 3)
  })

  test('memberId 沒有這位會員時回空列表', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/orders?memberId=999', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.data, [])
    assert.equal(res.body.total, 0)
  })

  test('memberId 不是數字回 400', async () => {
    const { env, token } = await setup()

    assertError(await call(env, '/api/orders?memberId=abc', { token }), 400)
  })

  test('多個條件同時成立才回傳', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/orders?status=pending&memberId=2&q=ORD', { token })

    assert.deepEqual(ids(res), [5])
  })

  test('參數全部留空等於沒帶，回全部', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/orders?q=&status=&memberId=&page=', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(ids(res), [5, 4, 3, 2, 1])
  })

  test('每頁 20 筆，page 指定頁碼', async () => {
    const { env, token } = await setup()
    for (let id = 6; id <= 25; id++) {
      await insertOrder(env, {
        id, orderNo: `BULK${id}`, memberId: 1, courseId: 1, amount: 100,
        status: 'cancelled', createdAt: `2026-11-${String(id).padStart(2, '0')}T00:00:00Z`
      })
    }

    const first = await call(env, '/api/orders', { token })
    const second = await call(env, '/api/orders?page=2', { token })

    assert.equal(first.body.data.length, 20)
    assert.equal(first.body.total, 25)
    assert.equal(second.body.page, 2)
    // 最舊的 5 筆：11/10 到 11/06。
    assert.deepEqual(ids(second), [10, 9, 8, 7, 6])
  })

  test('page 不是正整數回 400', async () => {
    const { env, token } = await setup()

    assertError(await call(env, '/api/orders?page=abc', { token }), 400)
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await setup()

    assertError(await call(env, '/api/orders'), 401)
  })
})

describe('PATCH /api/orders/:id', () => {
  const patch = (env: any, token: string | undefined, id: string | number, json: unknown) =>
    call(env, `/api/orders/${id}`, { method: 'PATCH', token, json })

  test('未付款改成已付款：回傳更新後的訂單，paidAt 是當下時間', async () => {
    const { env, token } = await setup()
    const before = Date.now()

    const res = await patch(env, token, 2, { status: 'paid' })

    assert.equal(res.status, 200)
    const { paidAt, ...rest } = res.body
    assert.deepEqual(rest, {
      id: 2,
      orderNo: 'ORD20261205001',
      amount: 3200,
      status: 'paid',
      createdAt: '2026-12-05T02:00:00Z',
      member: ming,
      course: ts
    })
    // 格式與其他時間欄位一致：ISO 8601、到秒、UTC。
    assert.match(paidAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    const paidTime = new Date(paidAt).getTime()
    assert.ok(paidTime >= before - 1000 && paidTime <= Date.now(), `paidAt 不是當下時間：${paidAt}`)
  })

  test('改成已付款後，列表與統計都跟著變', async () => {
    const { env, token } = await setup()
    await patch(env, token, 2, { status: 'paid' })

    const list = await call(env, '/api/orders?status=paid', { token })

    assert.deepEqual(ids(list), [3, 2, 1])
    assert.deepEqual(list.body.summary, { revenue: 7600, paidCount: 3, pendingCount: 1 })
  })

  test('未付款改成已取消：paidAt 維持 null', async () => {
    const { env, token } = await setup()

    const res = await patch(env, token, 5, { status: 'cancelled' })

    assert.equal(res.status, 200)
    assert.equal(res.body.status, 'cancelled')
    assert.equal(res.body.paidAt, null)
    const list = await call(env, '/api/orders', { token })
    assert.deepEqual(list.body.summary, { revenue: 4400, paidCount: 2, pendingCount: 1 })
  })

  test('已付款的訂單不能再改，回 409 且資料不變', async () => {
    const { env, token } = await setup()

    assertError(await patch(env, token, 1, { status: 'cancelled' }), 409)

    const list = await call(env, '/api/orders', { token })
    assert.equal(list.body.data[4].status, 'paid')
    assert.equal(list.body.data[4].paidAt, '2026-12-01T01:05:00Z')
  })

  test('已取消的訂單不能再改，回 409', async () => {
    const { env, token } = await setup()

    assertError(await patch(env, token, 4, { status: 'paid' }), 409)

    const list = await call(env, '/api/orders', { token })
    assert.deepEqual(list.body.summary, SUMMARY)
  })

  test('改過一次之後再改同一筆，回 409', async () => {
    const { env, token } = await setup()
    await patch(env, token, 2, { status: 'paid' })

    assertError(await patch(env, token, 2, { status: 'cancelled' }), 409)
  })

  test('找不到訂單回 404', async () => {
    const { env, token } = await setup()

    assertError(await patch(env, token, 999, { status: 'paid' }), 404)
  })

  test('id 不是數字回 404', async () => {
    const { env, token } = await setup()

    assertError(await patch(env, token, 'abc', { status: 'paid' }), 404)
  })

  for (const [label, json] of [
    ['status 是 pending', { status: 'pending' }],
    ['status 是其他值', { status: 'refunded' }],
    ['少了 status', {}],
    ['status 不是字串', { status: 1 }]
  ] as [string, unknown][]) {
    test(`${label}回 400，而且不會修改`, async () => {
      const { env, token } = await setup()

      assertError(await patch(env, token, 2, json), 400)

      const list = await call(env, '/api/orders', { token })
      assert.deepEqual(list.body.summary, SUMMARY)
    })
  }

  test('沒帶 token 回 401，而且不會修改', async () => {
    const { env, token } = await setup()

    assertError(await patch(env, undefined, 2, { status: 'paid' }), 401)

    const list = await call(env, '/api/orders', { token })
    assert.deepEqual(list.body.summary, SUMMARY)
  })
})

describe('課程改價', () => {
  test('不會影響既有訂單的金額', async () => {
    const { env, token } = await setup()

    await call(env, '/api/courses/2', {
      method: 'PUT',
      token,
      json: { name: 'TypeScript 實戰', price: 9900, isPublished: true }
    })

    const list = await call(env, '/api/orders?status=paid', { token })
    assert.deepEqual(
      list.body.data.map((order: any) => order.amount),
      [3200, 1200]
    )
    assert.equal(list.body.summary.revenue, 4400)
  })
})
