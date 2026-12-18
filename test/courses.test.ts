import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { sign } from 'hono/jwt'
import { call, createEnv, login } from './support/app.ts'
import { createTables, insertCourse } from './support/fixtures.ts'

async function setup() {
  const env = createEnv()
  await createTables(env)
  await insertCourse(env, { id: 1, name: 'JavaScript 入門', price: 1200, isPublished: true })
  await insertCourse(env, { id: 2, name: 'TypeScript 實戰', price: 3200, isPublished: false })
  await insertCourse(env, { id: 3, name: '免費體驗課', price: 0, isPublished: true })
  return { env, token: await login(env) }
}

const assertError = (res: { status: number; body: any }, status: number) => {
  assert.equal(res.status, status)
  assert.equal(typeof res.body.error.code, 'string')
  assert.equal(typeof res.body.error.message, 'string')
}

describe('驗證 token', () => {
  test('沒帶 token 回 401 與統一的錯誤格式', async () => {
    const { env } = await setup()

    assertError(await call(env, '/api/courses'), 401)
  })

  test('token 不是我們簽的回 401', async () => {
    const { env } = await setup()
    const now = Math.floor(Date.now() / 1000)
    const forged = await sign({ sub: 'x', exp: now + 600 }, 'some-other-secret-0123456789abcdef', 'HS256')

    assertError(await call(env, '/api/courses', { token: forged }), 401)
  })

  test('token 過期回 401', async () => {
    const { env } = await setup()
    const now = Math.floor(Date.now() / 1000)
    const expired = await sign({ sub: 'x', exp: now - 60 }, env.JWT_SECRET, 'HS256')

    assertError(await call(env, '/api/courses', { token: expired }), 401)
  })

  test('亂填的 token 回 401', async () => {
    const { env } = await setup()

    assertError(await call(env, '/api/courses', { token: 'not-a-token' }), 401)
  })
})

describe('GET /api/courses', () => {
  test('回傳課程列表，依 id 新到舊', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/courses', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      data: [
        { id: 3, name: '免費體驗課', price: 0, isPublished: true },
        { id: 2, name: 'TypeScript 實戰', price: 3200, isPublished: false },
        { id: 1, name: 'JavaScript 入門', price: 1200, isPublished: true }
      ],
      total: 3,
      page: 1,
      pageSize: 20
    })
  })

  test('每頁 20 筆，page 指定頁碼', async () => {
    const { env, token } = await setup()
    for (let id = 4; id <= 25; id++) await insertCourse(env, { id, name: `課程 ${id}`, price: 100 })

    const first = await call(env, '/api/courses', { token })
    const second = await call(env, '/api/courses?page=2', { token })

    assert.equal(first.body.total, 25)
    assert.deepEqual(
      first.body.data.map((course: any) => course.id),
      [25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6]
    )
    assert.equal(second.body.total, 25)
    assert.equal(second.body.page, 2)
    assert.equal(second.body.pageSize, 20)
    assert.deepEqual(
      second.body.data.map((course: any) => course.id),
      [5, 4, 3, 2, 1]
    )
  })

  test('超過最後一頁回空陣列，total 不變', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/courses?page=9', { token })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { data: [], total: 3, page: 9, pageSize: 20 })
  })

  test('page 留空等於沒帶，回第 1 頁', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/courses?page=', { token })

    assert.equal(res.status, 200)
    assert.equal(res.body.page, 1)
  })

  for (const page of ['0', '-1', 'abc', '1.5']) {
    test(`page=${page} 回 400`, async () => {
      const { env, token } = await setup()

      assertError(await call(env, `/api/courses?page=${page}`, { token }), 400)
    })
  }
})

describe('POST /api/courses', () => {
  const valid = { name: 'Hono 後端開發', price: 2800, isPublished: true }

  test('新增課程回 201 與新課程', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/courses', { method: 'POST', token, json: valid })

    assert.equal(res.status, 201)
    assert.deepEqual(res.body, { id: 4, ...valid })
  })

  test('新增後出現在列表第一筆', async () => {
    const { env, token } = await setup()
    await call(env, '/api/courses', { method: 'POST', token, json: valid })

    const list = await call(env, '/api/courses', { token })

    assert.equal(list.body.total, 4)
    assert.deepEqual(list.body.data[0], { id: 4, ...valid })
  })

  test('價格可以是 0，名稱可以剛好 50 個字', async () => {
    const { env, token } = await setup()
    const name = '課'.repeat(50)

    const res = await call(env, '/api/courses', {
      method: 'POST',
      token,
      json: { name, price: 0, isPublished: false }
    })

    assert.equal(res.status, 201)
    assert.deepEqual(res.body, { id: 4, name, price: 0, isPublished: false })
  })

  const invalid: [string, unknown][] = [
    ['名稱 51 個字', { ...valid, name: '課'.repeat(51) }],
    ['名稱是空字串', { ...valid, name: '' }],
    ['名稱只有空白', { ...valid, name: '   ' }],
    ['名稱不是字串', { ...valid, name: 123 }],
    ['少了名稱', { price: 100, isPublished: true }],
    ['價格是負數', { ...valid, price: -1 }],
    ['價格不是整數', { ...valid, price: 99.5 }],
    ['價格是字串', { ...valid, price: '100' }],
    ['少了價格', { name: 'x', isPublished: true }],
    ['isPublished 不是布林', { ...valid, isPublished: 'true' }],
    ['少了 isPublished', { name: 'x', price: 100 }]
  ]
  for (const [label, json] of invalid) {
    test(`${label}回 400，而且不會新增`, async () => {
      const { env, token } = await setup()

      assertError(await call(env, '/api/courses', { method: 'POST', token, json }), 400)

      const list = await call(env, '/api/courses', { token })
      assert.equal(list.body.total, 3)
    })
  }

  test('沒帶 token 回 401', async () => {
    const { env } = await setup()

    assertError(await call(env, '/api/courses', { method: 'POST', json: valid }), 401)
  })
})

describe('PUT /api/courses/:id', () => {
  const changes = { name: 'TypeScript 完整實戰', price: 2800, isPublished: true }

  test('編輯課程回 200 與更新後的課程', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/courses/2', { method: 'PUT', token, json: changes })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { id: 2, ...changes })
  })

  test('編輯後列表拿到的是新資料，其他課程不變', async () => {
    const { env, token } = await setup()
    await call(env, '/api/courses/2', { method: 'PUT', token, json: changes })

    const list = await call(env, '/api/courses', { token })

    assert.deepEqual(list.body.data, [
      { id: 3, name: '免費體驗課', price: 0, isPublished: true },
      { id: 2, ...changes },
      { id: 1, name: 'JavaScript 入門', price: 1200, isPublished: true }
    ])
  })

  test('找不到課程回 404', async () => {
    const { env, token } = await setup()

    assertError(await call(env, '/api/courses/999', { method: 'PUT', token, json: changes }), 404)
  })

  test('id 不是數字回 404', async () => {
    const { env, token } = await setup()

    assertError(await call(env, '/api/courses/abc', { method: 'PUT', token, json: changes }), 404)
  })

  test('欄位不合規定回 400，而且不會修改', async () => {
    const { env, token } = await setup()

    const res = await call(env, '/api/courses/2', {
      method: 'PUT',
      token,
      json: { ...changes, price: -5 }
    })

    assertError(res, 400)
    const list = await call(env, '/api/courses', { token })
    assert.deepEqual(list.body.data[1], { id: 2, name: 'TypeScript 實戰', price: 3200, isPublished: false })
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await setup()

    assertError(await call(env, '/api/courses/2', { method: 'PUT', json: changes }), 401)
  })
})
