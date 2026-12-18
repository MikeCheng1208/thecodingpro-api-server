import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call, createEnv, login } from './support/app.ts'
import type { TestEnv } from './support/app.ts'
import { createAdmin } from './support/admins.ts'
import { createTables, insertCourse, insertMember, insertOrder } from './support/fixtures.ts'

const ming = { id: 1, name: '王小明', email: 'ming@example.com', createdAt: '2026-10-01T08:00:00Z' }
const mei = { id: 2, name: '陳美麗', email: 'mei@example.com', createdAt: '2026-11-15T09:30:00Z' }

// 時間都是 UTC；註解寫的是台灣時間（UTC+8）。
async function createShop() {
  const env = createEnv()
  await createTables(env)
  await insertCourse(env, { id: 1, name: 'JavaScript 入門', price: 1200 })
  await insertCourse(env, { id: 2, name: 'TypeScript 實戰', price: 3200 })
  for (const member of [ming, mei]) await insertMember(env, member)
  // 台灣 10/15 10:00 付款
  await insertOrder(env, {
    id: 6, orderNo: 'A6', memberId: 1, courseId: 1, amount: 1200, status: 'paid',
    createdAt: '2026-10-15T01:00:00Z', paidAt: '2026-10-15T02:00:00Z'
  })
  // 台灣 11/30 23:00 下單、23:30 付款
  await insertOrder(env, {
    id: 1, orderNo: 'A1', memberId: 1, courseId: 2, amount: 3200, status: 'paid',
    createdAt: '2026-11-30T15:00:00Z', paidAt: '2026-11-30T15:30:00Z'
  })
  // 台灣 12/01 00:10 下單、00:20 付款：UTC 還是 11/30，台灣已經是 12/01
  await insertOrder(env, {
    id: 2, orderNo: 'A2', memberId: 1, courseId: 1, amount: 1200, status: 'paid',
    createdAt: '2026-11-30T16:10:00Z', paidAt: '2026-11-30T16:20:00Z'
  })
  // 台灣 12/02 下單，12/03 才付款：營收算在付款那天
  await insertOrder(env, {
    id: 3, orderNo: 'A3', memberId: 2, courseId: 2, amount: 3200, status: 'paid',
    createdAt: '2026-12-02T01:00:00Z', paidAt: '2026-12-03T02:00:00Z'
  })
  // 未付款與已取消不算營收
  await insertOrder(env, {
    id: 4, orderNo: 'A4', memberId: 2, courseId: 1, amount: 1200, status: 'pending',
    createdAt: '2026-12-03T01:00:00Z'
  })
  await insertOrder(env, {
    id: 5, orderNo: 'A5', memberId: 2, courseId: 2, amount: 3200, status: 'cancelled',
    createdAt: '2026-12-03T02:00:00Z'
  })
  return { env, owner: await login(env) }
}

const revenue = (env: TestEnv, token: string, query = '') => call(env, `/api/reports/revenue${query}`, { token })
const exportCsv = (env: TestEnv, token: string, query: string) => call(env, `/api/reports/export${query}`, { token })

const assertError = (res: { status: number; body: any }, status: number, code: string) => {
  assert.equal(res.status, status)
  assert.equal(res.body.error.code, code)
}

const BOM = '\uFEFF'
const csvLines = (body: string) => {
  assert.ok(body.startsWith(BOM), 'CSV 要以 BOM 開頭，Excel 開啟才不會亂碼')
  assert.ok(body.endsWith('\r\n'), 'CSV 每一行都以 CRLF 結尾')
  return body.slice(1, -2).split('\r\n')
}

// 台灣時間的今天，格式 YYYY-MM-DD。
const taipeiToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400 * 1000).toISOString().slice(0, 10)

describe('GET /api/reports/revenue', () => {
  test('依天統計：營收以台灣時間的付款日計算，沒有營收的日子補 0，另附各課程排行', async () => {
    const { env, owner } = await createShop()

    const res = await revenue(env, owner, '?from=2026-11-30&to=2026-12-03&groupBy=day')

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      from: '2026-11-30',
      to: '2026-12-03',
      groupBy: 'day',
      timezone: 'Asia/Taipei',
      total: { revenue: 7600, paidCount: 3 },
      series: [
        { period: '2026-11-30', revenue: 3200, paidCount: 1 },
        { period: '2026-12-01', revenue: 1200, paidCount: 1 },
        { period: '2026-12-02', revenue: 0, paidCount: 0 },
        { period: '2026-12-03', revenue: 3200, paidCount: 1 }
      ],
      byCourse: [
        { courseId: 2, courseName: 'TypeScript 實戰', revenue: 6400, paidCount: 2 },
        { courseId: 1, courseName: 'JavaScript 入門', revenue: 1200, paidCount: 1 }
      ]
    })
  })

  test('依月統計，課程營收相同時依課程 id 排', async () => {
    const { env, owner } = await createShop()

    const res = await revenue(env, owner, '?from=2026-10-01&to=2026-12-31&groupBy=month')

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.total, { revenue: 8800, paidCount: 4 })
    assert.deepEqual(res.body.series, [
      { period: '2026-10', revenue: 1200, paidCount: 1 },
      { period: '2026-11', revenue: 3200, paidCount: 1 },
      { period: '2026-12', revenue: 4400, paidCount: 2 }
    ])
    assert.deepEqual(
      res.body.byCourse.map((course: any) => [course.courseId, course.revenue]),
      [[2, 6400], [1, 2400]]
    )
  })

  test('月份區間從月中開始，只算區間內的天數', async () => {
    const { env, owner } = await createShop()

    const res = await revenue(env, owner, '?from=2026-10-16&to=2026-12-01&groupBy=month')

    assert.deepEqual(res.body.series, [
      { period: '2026-10', revenue: 0, paidCount: 0 },
      { period: '2026-11', revenue: 3200, paidCount: 1 },
      { period: '2026-12', revenue: 1200, paidCount: 1 }
    ])
  })

  test('區間裡沒有任何營收：總計 0、每天都是 0、課程排行是空的', async () => {
    const { env, owner } = await createShop()

    const res = await revenue(env, owner, '?from=2026-11-01&to=2026-11-03')

    assert.deepEqual(res.body.total, { revenue: 0, paidCount: 0 })
    assert.equal(res.body.series.length, 3)
    assert.deepEqual(res.body.byCourse, [])
  })

  test('不帶參數：預設台灣時間今天往前共 30 天、依天', async () => {
    const { env, owner } = await createShop()
    const today = taipeiToday()

    const res = await revenue(env, owner)

    assert.equal(res.status, 200)
    assert.equal(res.body.to, today)
    assert.equal(res.body.from, addDays(today, -29))
    assert.equal(res.body.groupBy, 'day')
    assert.equal(res.body.series.length, 30)
  })

  test('只帶 to：from 預設是 to 往前共 30 天', async () => {
    const { env, owner } = await createShop()

    const res = await revenue(env, owner, '?to=2026-12-03')

    assert.equal(res.body.from, '2026-11-04')
    assert.deepEqual(res.body.total, { revenue: 7600, paidCount: 3 })
  })

  const invalid: [string, string][] = [
    ['from 格式不對', '?from=2026/12/01&to=2026-12-03'],
    ['from 不是真的日期', '?from=2026-02-30&to=2026-03-03'],
    ['to 月份不對', '?from=2026-12-01&to=2026-13-01'],
    ['from 比 to 晚', '?from=2026-12-04&to=2026-12-03'],
    ['groupBy 不認得', '?from=2026-12-01&to=2026-12-03&groupBy=week'],
    ['區間超過 3 年（1096 天）', '?from=2023-12-01&to=2026-12-03']
  ]
  for (const [label, query] of invalid) {
    test(`${label}回 400`, async () => {
      const { env, owner } = await createShop()

      assertError(await revenue(env, owner, query), 400, 'VALIDATION_ERROR')
    })
  }

  test('區間剛好 1096 天可以', async () => {
    const { env, owner } = await createShop()

    const res = await revenue(env, owner, '?from=2024-01-01&to=2026-12-31&groupBy=month')

    assert.equal(res.status, 200)
    assert.equal(res.body.series.length, 36)
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/reports/revenue')).status, 401)
  })

  test('管理員沒有 reports.revenue 回 403', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view', 'orders.amount', 'orders.summary'])

    assertError(await revenue(env, admin.token), 403, 'FORBIDDEN')
  })

  test('管理員只有 reports.revenue 也能看', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['reports.revenue'])

    const res = await revenue(env, admin.token, '?from=2026-11-30&to=2026-12-03')

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.total, { revenue: 7600, paidCount: 3 })
  })
})

describe('GET /api/reports/export?type=orders', () => {
  const HEADER = '訂單編號,狀態,金額,建立時間,付款時間,會員 ID,會員姓名,會員 Email,課程 ID,課程名稱'

  test('匯出訂單明細 CSV：BOM、CRLF、下載檔名，依建立時間舊到新，時間是台灣時間', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=orders')

    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Content-Type'), 'text/csv; charset=utf-8')
    assert.equal(res.headers.get('Content-Disposition'), 'attachment; filename="orders.csv"')
    assert.deepEqual(csvLines(res.body), [
      HEADER,
      'A6,已付款,1200,2026-10-15 09:00:00,2026-10-15 10:00:00,1,王小明,ming@example.com,1,JavaScript 入門',
      'A1,已付款,3200,2026-11-30 23:00:00,2026-11-30 23:30:00,1,王小明,ming@example.com,2,TypeScript 實戰',
      'A2,已付款,1200,2026-12-01 00:10:00,2026-12-01 00:20:00,1,王小明,ming@example.com,1,JavaScript 入門',
      'A3,已付款,3200,2026-12-02 09:00:00,2026-12-03 10:00:00,2,陳美麗,mei@example.com,2,TypeScript 實戰',
      'A4,未付款,1200,2026-12-03 09:00:00,,2,陳美麗,mei@example.com,1,JavaScript 入門',
      'A5,已取消,3200,2026-12-03 10:00:00,,2,陳美麗,mei@example.com,2,TypeScript 實戰'
    ])
  })

  test('from、to 依台灣時間的建立日期篩選，檔名帶上區間', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=orders&from=2026-12-01&to=2026-12-02')

    assert.equal(res.headers.get('Content-Disposition'), 'attachment; filename="orders_2026-12-01_2026-12-02.csv"')
    assert.deepEqual(
      csvLines(res.body).slice(1).map((line) => line.split(',')[0]),
      ['A2', 'A3']
    )
  })

  test('只帶 from 時從那天到最新，檔名的另一端寫 all', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=orders&from=2026-12-03')

    assert.equal(res.headers.get('Content-Disposition'), 'attachment; filename="orders_2026-12-03_all.csv"')
    assert.deepEqual(
      csvLines(res.body).slice(1).map((line) => line.split(',')[0]),
      ['A4', 'A5']
    )
  })

  test('status 篩選狀態', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=orders&status=pending')

    assert.deepEqual(
      csvLines(res.body).slice(1).map((line) => line.split(',')[0]),
      ['A4']
    )
  })

  test('沒有符合的訂單時只有標題列', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=orders&from=2026-01-01&to=2026-01-31')

    assert.deepEqual(csvLines(res.body), [HEADER])
  })

  test('含逗號、引號、換行的欄位加上引號；= + - @ 開頭的欄位前面加單引號，避免 Excel 當成公式', async () => {
    const { env, owner } = await createShop()
    await insertMember(env, { id: 3, name: '=HYPERLINK("x"),壞人', email: 'bad@example.com', createdAt: '2026-11-01T00:00:00Z' })
    await insertCourse(env, { id: 3, name: '-1+1 "引號"\n第二行', price: 100 })
    await insertOrder(env, {
      id: 7, orderNo: 'A7', memberId: 3, courseId: 3, amount: 100, status: 'pending',
      createdAt: '2026-12-10T00:00:00Z'
    })

    const res = await exportCsv(env, owner, '?type=orders&from=2026-12-10')

    assert.equal(
      res.body.slice(1).split('\r\n')[1],
      `A7,未付款,100,2026-12-10 08:00:00,,3,"'=HYPERLINK(""x""),壞人",bad@example.com,3,"'-1+1 ""引號""\n第二行"`
    )
  })

  test('沒有 orders.amount 與 members.email 時，金額與會員 Email 兩欄不匯出', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view', 'reports.export'])

    const res = await exportCsv(env, admin.token, '?type=orders&status=pending')

    assert.equal(res.status, 200)
    assert.deepEqual(csvLines(res.body), [
      '訂單編號,狀態,建立時間,付款時間,會員 ID,會員姓名,課程 ID,課程名稱',
      'A4,未付款,2026-12-03 09:00:00,,2,陳美麗,1,JavaScript 入門'
    ])
  })

  test('有 reports.export 但沒有 orders.view 回 403', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['reports.revenue', 'reports.export'])

    assertError(await exportCsv(env, admin.token, '?type=orders'), 403, 'FORBIDDEN')
  })

  test('status 不認得回 400', async () => {
    const { env, owner } = await createShop()

    assertError(await exportCsv(env, owner, '?type=orders&status=refunded'), 400, 'VALIDATION_ERROR')
  })

  test('from 比 to 晚回 400', async () => {
    const { env, owner } = await createShop()

    assertError(await exportCsv(env, owner, '?type=orders&from=2026-12-03&to=2026-12-01'), 400, 'VALIDATION_ERROR')
  })
})

describe('GET /api/reports/export?type=revenue', () => {
  test('依天匯出：每天一列、沒有營收的日子補 0，最後一列是合計', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=revenue&from=2026-11-30&to=2026-12-03&groupBy=day')

    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Content-Type'), 'text/csv; charset=utf-8')
    assert.equal(
      res.headers.get('Content-Disposition'),
      'attachment; filename="revenue_day_2026-11-30_2026-12-03.csv"'
    )
    assert.deepEqual(csvLines(res.body), [
      '期間,營收,已付款訂單數',
      '2026-11-30,3200,1',
      '2026-12-01,1200,1',
      '2026-12-02,0,0',
      '2026-12-03,3200,1',
      '合計,7600,3'
    ])
  })

  test('依月匯出', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=revenue&from=2026-10-01&to=2026-12-31&groupBy=month')

    assert.deepEqual(csvLines(res.body), [
      '期間,營收,已付款訂單數',
      '2026-10,1200,1',
      '2026-11,3200,1',
      '2026-12,4400,2',
      '合計,8800,4'
    ])
  })

  test('依課程匯出：營收高到低，最後一列是合計', async () => {
    const { env, owner } = await createShop()

    const res = await exportCsv(env, owner, '?type=revenue&from=2026-10-01&to=2026-12-31&groupBy=course')

    assert.equal(
      res.headers.get('Content-Disposition'),
      'attachment; filename="revenue_course_2026-10-01_2026-12-31.csv"'
    )
    assert.deepEqual(csvLines(res.body), [
      '課程 ID,課程名稱,營收,已付款訂單數',
      '2,TypeScript 實戰,6400,2',
      '1,JavaScript 入門,2400,2',
      '合計,,8800,4'
    ])
  })

  test('不帶區間時跟營收統計一樣預設近 30 天、依天', async () => {
    const { env, owner } = await createShop()
    const today = taipeiToday()

    const res = await exportCsv(env, owner, '?type=revenue')

    assert.equal(
      res.headers.get('Content-Disposition'),
      `attachment; filename="revenue_day_${addDays(today, -29)}_${today}.csv"`
    )
    assert.equal(csvLines(res.body).length, 1 + 30 + 1)
  })

  test('有 reports.export 但沒有 reports.revenue 回 403', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view', 'reports.export'])

    assertError(await exportCsv(env, admin.token, '?type=revenue'), 403, 'FORBIDDEN')
  })

  test('groupBy 不認得回 400', async () => {
    const { env, owner } = await createShop()

    assertError(await exportCsv(env, owner, '?type=revenue&groupBy=week'), 400, 'VALIDATION_ERROR')
  })
})

describe('GET /api/reports/export 共通', () => {
  test('沒帶 type 或 type 不認得回 400', async () => {
    const { env, owner } = await createShop()

    assertError(await exportCsv(env, owner, ''), 400, 'VALIDATION_ERROR')
    assertError(await exportCsv(env, owner, '?type=members'), 400, 'VALIDATION_ERROR')
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/reports/export?type=orders')).status, 401)
  })

  test('管理員沒有 reports.export 回 403，就算看得到訂單與營收統計', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view', 'reports.revenue'])

    assertError(await exportCsv(env, admin.token, '?type=orders'), 403, 'FORBIDDEN')
    assertError(await exportCsv(env, admin.token, '?type=revenue'), 403, 'FORBIDDEN')
  })

  test('跨來源的前端讀得到下載檔名（Content-Disposition 有對外公開）', async () => {
    const { env, owner } = await createShop()

    const res = await call(env, '/api/reports/export?type=orders', {
      token: owner,
      headers: { Origin: 'http://localhost:3000' }
    })

    assert.match(res.headers.get('Access-Control-Expose-Headers') ?? '', /Content-Disposition/i)
  })
})

describe('報表的權限項目', () => {
  test('reports.export 要先勾 orders.view 或 reports.revenue 其中一個', async () => {
    const { env, owner } = await createShop()
    const post = (name: string, permissions: string[]) =>
      call(env, '/api/admin-levels', { method: 'POST', token: owner, json: { name, permissions } })

    assertError(await post('甲', ['reports.export']), 400, 'VALIDATION_ERROR')
    assert.equal((await post('乙', ['orders.view', 'reports.export'])).status, 201)
    assert.equal((await post('丙', ['reports.revenue', 'reports.export'])).status, 201)
    assert.equal((await post('丁', ['reports.revenue'])).status, 201)
  })
})
