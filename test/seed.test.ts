import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call, createEnv, login } from './support/app.ts'
import type { TestEnv } from './support/app.ts'
import { createTables, insertCourse } from './support/fixtures.ts'

const DAY = 24 * 60 * 60 * 1000

// 把某個列表的每一頁都抓回來。
async function fetchAll(env: TestEnv, token: string, path: string) {
  const items: any[] = []
  for (let page = 1; ; page++) {
    const res = await call(env, `${path}?page=${page}`, { token })
    assert.equal(res.status, 200)
    items.push(...res.body.data)
    if (items.length >= res.body.total) return { items, last: res.body }
  }
}

// 全新的資料庫：連表都還沒有。
async function freshDatabase() {
  const env = createEnv()
  const token = await login(env)
  const startedAt = Date.now()
  const members = await fetchAll(env, token, '/api/members')
  const courses = await fetchAll(env, token, '/api/courses')
  const orders = await fetchAll(env, token, '/api/orders')
  return { env, token, startedAt, members, courses, orders }
}

describe('全新的資料庫', () => {
  test('第一次請求會建表並灌入假資料：會員 50、課程 8、訂單 200', async () => {
    const { members, courses, orders } = await freshDatabase()

    assert.equal(members.last.total, 50)
    assert.equal(courses.last.total, 8)
    assert.equal(orders.last.total, 200)
    assert.equal(members.items.length, 50)
    assert.equal(courses.items.length, 8)
    assert.equal(orders.items.length, 200)
  })

  test('假資料只灌一次，之後新增的資料會留著', async () => {
    const { env, token } = await freshDatabase()
    await call(env, '/api/courses', {
      method: 'POST',
      token,
      json: { name: '新課程', price: 100, isPublished: true }
    })

    const courses = await call(env, '/api/courses', { token })
    const members = await call(env, '/api/members', { token })
    const orders = await call(env, '/api/orders', { token })

    assert.equal(courses.body.total, 9)
    assert.equal(members.body.total, 50)
    assert.equal(orders.body.total, 200)
  })

  test('會員與訂單的時間分散在近 90 天，沒有未來的時間', async () => {
    const { startedAt, members, orders } = await freshDatabase()
    const earliest = startedAt - 90 * DAY - 1000
    const latest = Date.now()

    for (const item of [...members.items, ...orders.items]) {
      assert.match(item.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
      const time = new Date(item.createdAt).getTime()
      assert.ok(time >= earliest && time <= latest, `超出範圍：${item.createdAt}`)
    }
    // 真的有分散，而不是擠在同一段時間。
    const times = orders.items.map((order) => new Date(order.createdAt).getTime())
    assert.ok(Math.max(...times) - Math.min(...times) > 60 * DAY)
  })

  test('訂單三種狀態都有，只有已付款的訂單有付款時間', async () => {
    const { orders } = await freshDatabase()

    const statuses = new Set(orders.items.map((order) => order.status))
    assert.deepEqual([...statuses].sort(), ['cancelled', 'paid', 'pending'])
    for (const order of orders.items) {
      if (order.status === 'paid') {
        assert.ok(order.paidAt >= order.createdAt, `付款早於建立：${order.orderNo}`)
        assert.ok(new Date(order.paidAt).getTime() <= Date.now())
      } else {
        assert.equal(order.paidAt, null)
      }
    }
  })

  test('訂單金額等於課程價格，訂單的會員與課程都存在', async () => {
    const { members, courses, orders } = await freshDatabase()
    const priceOf = new Map(courses.items.map((course) => [course.id, course.price]))
    const emailOf = new Map(members.items.map((member) => [member.id, member.email]))

    for (const order of orders.items) {
      assert.equal(order.amount, priceOf.get(order.course.id))
      assert.equal(order.member.email, emailOf.get(order.member.id))
    }
  })

  test('訂單編號是 ORD + 建立日期 + 三碼流水號，而且不重複', async () => {
    const { orders } = await freshDatabase()

    const numbers = new Set<string>()
    for (const order of orders.items) {
      assert.match(order.orderNo, /^ORD\d{8}\d{3}$/)
      assert.equal(order.orderNo.slice(3, 11), order.createdAt.slice(0, 10).replaceAll('-', ''))
      numbers.add(order.orderNo)
    }
    assert.equal(numbers.size, 200)
  })

  test('統計數字與會員的訂單數、累計消費，都和訂單明細對得起來', async () => {
    const { members, orders } = await freshDatabase()
    const paid = orders.items.filter((order) => order.status === 'paid')
    const pending = orders.items.filter((order) => order.status === 'pending')
    const sum = (list: any[]) => list.reduce((total, order) => total + order.amount, 0)

    assert.deepEqual(orders.last.summary, {
      revenue: sum(paid),
      paidCount: paid.length,
      pendingCount: pending.length
    })
    for (const member of members.items) {
      const own = orders.items.filter((order) => order.member.id === member.id)
      assert.equal(member.orderCount, own.length)
      assert.equal(member.totalSpent, sum(own.filter((order) => order.status === 'paid')))
    }
  })

  test('會員 Email 不重複，課程有上架也有未上架', async () => {
    const { members, courses } = await freshDatabase()

    assert.equal(new Set(members.items.map((member) => member.email)).size, 50)
    const published = new Set(courses.items.map((course) => course.isPublished))
    assert.deepEqual([...published].sort(), [false, true])
  })
})

describe('全新資料庫的範例等級', () => {
  test('建立客服、講師、財務、觀察者四個等級，還沒有任何管理員', async () => {
    const { env, token } = await freshDatabase()

    const levels = await call(env, '/api/admin-levels', { token })
    const admins = await call(env, '/api/admins', { token })

    assert.equal(levels.status, 200)
    assert.deepEqual(
      levels.body.data.map((level: any) => [level.name, level.permissions, level.adminCount]),
      [
        [
          '客服',
          ['orders.view', 'orders.amount', 'orders.update', 'members.view', 'members.email', 'members.spending'],
          0
        ],
        ['講師', ['orders.view', 'courses.view', 'courses.price', 'courses.write'], 0],
        ['財務', ['orders.view', 'orders.amount', 'orders.summary'], 0],
        ['觀察者', ['orders.summary'], 0]
      ]
    )
    assert.equal(admins.body.total, 0)
  })
})

describe('已經有資料的資料庫', () => {
  test('不會建立範例等級', async () => {
    const env = createEnv()
    await createTables(env)
    await insertCourse(env, { id: 1, name: '既有課程', price: 500 })

    const levels = await call(env, '/api/admin-levels', { token: await login(env) })

    assert.deepEqual(levels.body, { data: [] })
  })

  test('不會再灌假資料', async () => {
    const env = createEnv()
    await createTables(env)
    await insertCourse(env, { id: 1, name: '既有課程', price: 500 })
    const token = await login(env)

    const courses = await call(env, '/api/courses', { token })
    const members = await call(env, '/api/members', { token })

    assert.equal(courses.body.total, 1)
    assert.equal(members.body.total, 0)
  })
})
