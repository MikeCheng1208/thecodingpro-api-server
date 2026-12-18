import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call, createEnv, login } from './support/app.ts'
import { createTables, insertCourse, insertMember, insertOrder } from './support/fixtures.ts'

const ming = { id: 1, name: '王小明', email: 'ming@example.com', createdAt: '2026-10-01T08:00:00Z' }
const mei = { id: 2, name: '陳美麗', email: 'mei@example.com', createdAt: '2026-11-15T09:30:00Z' }
const alice = { id: 3, name: 'Alice Lin', email: 'alice@test.dev', createdAt: '2026-12-01T00:00:00Z' }

async function setup() {
  const env = createEnv()
  await createTables(env)
  await insertCourse(env, { id: 1, name: 'JavaScript 入門', price: 1200 })
  await insertCourse(env, { id: 2, name: 'TypeScript 實戰', price: 3200 })
  for (const member of [ming, mei, alice]) await insertMember(env, member)

  const order = { courseId: 1, createdAt: '2026-12-05T00:00:00Z' }
  // 王小明：已付款 3200 + 1200，另有未付款與已取消各一筆。
  await insertOrder(env, { ...order, id: 1, orderNo: 'A1', memberId: 1, amount: 3200, status: 'paid' })
  await insertOrder(env, { ...order, id: 2, orderNo: 'A2', memberId: 1, amount: 1200, status: 'paid' })
  await insertOrder(env, { ...order, id: 3, orderNo: 'A3', memberId: 1, amount: 1200, status: 'pending' })
  await insertOrder(env, { ...order, id: 4, orderNo: 'A4', memberId: 1, amount: 3200, status: 'cancelled' })
  // 陳美麗：只有一筆未付款。Alice 沒有訂單。
  await insertOrder(env, { ...order, id: 5, orderNo: 'A5', memberId: 2, amount: 3200, status: 'pending' })

  return { env, token: await login(env) }
}

const names = (res: { body: any }) => res.body.data.map((member: any) => member.name)

describe('GET /api/members', () => {
  test('回傳會員列表，依加入時間新到舊，帶訂單數與累計消費', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/members', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      data: [
        { ...alice, orderCount: 0, totalSpent: 0, admin: null },
        { ...mei, orderCount: 1, totalSpent: 0, admin: null },
        { ...ming, orderCount: 4, totalSpent: 4400, admin: null }
      ],
      total: 3,
      page: 1,
      pageSize: 20
    })
  })

  test('q 比對姓名，部分符合即可', async () => {
    const { env, token } = await setup()

    const res = await call(env, `/api/members?q=${encodeURIComponent('小明')}`, { token })

    assert.deepEqual(names(res), ['王小明'])
    assert.equal(res.body.total, 1)
  })

  test('q 比對 Email，部分符合即可', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/members?q=example.com', { token })

    assert.deepEqual(names(res), ['陳美麗', '王小明'])
    assert.equal(res.body.total, 2)
  })

  test('q 不分英文大小寫', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/members?q=ALICE', { token })

    assert.deepEqual(names(res), ['Alice Lin'])
  })

  test('q 裡的 % 與 _ 當成一般字元，不是萬用字元', async () => {
    const { env, token } = await setup()

    const percent = await call(env, `/api/members?q=${encodeURIComponent('%')}`, { token })
    const underscore = await call(env, '/api/members?q=_', { token })

    assert.deepEqual(percent.body.data, [])
    assert.equal(percent.body.total, 0)
    assert.deepEqual(underscore.body.data, [])
  })

  test('q 留空等於沒帶，回全部', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/members?q=&page=', { token })

    assert.equal(res.body.total, 3)
    assert.equal(res.body.page, 1)
  })

  test('每頁 20 筆，total 是符合條件的總筆數', async () => {
    const { env, token } = await setup()
    for (let id = 4; id <= 25; id++) {
      const day = String(id).padStart(2, '0')
      await insertMember(env, {
        id,
        name: `會員 ${id}`,
        email: `m${id}@bulk.test`,
        createdAt: `2026-09-${day}T00:00:00Z`
      })
    }

    const first = await call(env, '/api/members', { token })
    const second = await call(env, '/api/members?page=2', { token })
    const filtered = await call(env, '/api/members?q=bulk.test&page=2', { token })

    assert.equal(first.body.data.length, 20)
    assert.equal(first.body.total, 25)
    assert.equal(second.body.data.length, 5)
    assert.equal(second.body.page, 2)
    // 第 2 頁最後一筆是最早加入的會員。
    assert.equal(second.body.data.at(-1).name, '會員 4')
    assert.equal(filtered.body.total, 22)
    assert.equal(filtered.body.data.length, 2)
  })

  test('page 不是正整數回 400', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/members?page=0', { token })

    assert.equal(res.status, 400)
    assert.equal(typeof res.body.error.code, 'string')
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await setup()

    const res = await call(env, '/api/members')

    assert.equal(res.status, 401)
    assert.equal(typeof res.body.error.code, 'string')
  })
})
