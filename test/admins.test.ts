import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ADMIN, call } from './support/app.ts'
import type { TestEnv } from './support/app.ts'
import {
  INITIAL_PASSWORD,
  alice,
  createAdmin,
  createLevel,
  createShop,
  loginWith,
  mei,
  ming
} from './support/admins.ts'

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
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

const assign = (env: TestEnv, token: string, json: unknown) =>
  call(env, '/api/admins', { method: 'POST', token, json })
const patch = (env: TestEnv, token: string, memberId: number | string, json: unknown) =>
  call(env, `/api/admins/${memberId}`, { method: 'PATCH', token, json })
const remove = (env: TestEnv, token: string, memberId: number | string) =>
  call(env, `/api/admins/${memberId}`, { method: 'DELETE', token })
const me = (env: TestEnv, token: string) => call(env, '/api/auth/me', { token })

describe('POST /api/admins', () => {
  test('把會員指派成管理員，回 201 與管理員資料', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', ['orders.view'])

    const res = await assign(env, owner, { memberId: ming.id, levelId: level.id, password: INITIAL_PASSWORD })

    assert.equal(res.status, 201)
    assert.match(res.body.assignedAt, ISO)
    assert.deepEqual(res.body, {
      memberId: ming.id,
      name: ming.name,
      email: ming.email,
      level: { id: level.id, name: '客服' },
      assignedAt: res.body.assignedAt
    })
  })

  test('回應與列表都不會出現密碼', async () => {
    const { env, owner } = await createShop()
    await createAdmin(env, owner, ming, ['orders.view'])

    const list = await call(env, '/api/admins', { token: owner })

    assert.ok(!JSON.stringify(list.body).includes(INITIAL_PASSWORD))
    assert.ok(!/password|hash|key/i.test(JSON.stringify(list.body)))
  })

  const invalid: [string, (levelId: number) => unknown][] = [
    ['沒有 memberId', (levelId) => ({ levelId, password: INITIAL_PASSWORD })],
    ['memberId 不是整數', (levelId) => ({ memberId: '1', levelId, password: INITIAL_PASSWORD })],
    ['沒有 levelId', () => ({ memberId: 1, password: INITIAL_PASSWORD })],
    ['levelId 指到不存在的等級', () => ({ memberId: 1, levelId: 999, password: INITIAL_PASSWORD })],
    ['沒有 password', (levelId) => ({ memberId: 1, levelId })],
    ['password 不是字串', (levelId) => ({ memberId: 1, levelId, password: 12345678 })],
    ['password 少於 8 個字元', (levelId) => ({ memberId: 1, levelId, password: '1234567' })],
    ['password 超過 72 個字元', (levelId) => ({ memberId: 1, levelId, password: 'x'.repeat(73) })]
  ]
  for (const [title, body] of invalid) {
    test(`${title}：回 400，而且沒有指派成功`, async () => {
      const { env, owner } = await createShop()
      const level = await createLevel(env, owner, '客服', [])

      const res = await assign(env, owner, body(level.id))

      assert.equal(res.status, 400)
      assert.equal(res.body.error.code, 'VALIDATION_ERROR')
      assert.equal((await call(env, '/api/admins', { token: owner })).body.total, 0)
    })
  }

  test('會員不存在回 404', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', [])

    const res = await assign(env, owner, { memberId: 999, levelId: level.id, password: INITIAL_PASSWORD })

    assert.equal(res.status, 404)
    assert.equal(res.body.error.code, 'NOT_FOUND')
  })

  test('已經是管理員回 409', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])

    const res = await assign(env, owner, { memberId: ming.id, levelId: admin.level.id, password: 'another-pass-2' })

    assert.equal(res.status, 409)
    assert.equal(res.body.error.code, 'ALREADY_ADMIN')
  })
})

describe('GET /api/admins', () => {
  test('回傳管理員列表，依指派時間新到舊，帶分頁資訊', async () => {
    const { env, owner } = await createShop()
    const first = await createAdmin(env, owner, ming, ['orders.view'])
    const second = await createAdmin(env, owner, mei, ['courses.view'])

    const res = await call(env, '/api/admins', { token: owner })

    assert.equal(res.status, 200)
    assert.equal(res.body.total, 2)
    assert.equal(res.body.page, 1)
    assert.equal(res.body.pageSize, 20)
    assert.deepEqual(
      res.body.data.map((admin: any) => [admin.memberId, admin.email, admin.level.id]),
      [
        [mei.id, mei.email, second.level.id],
        [ming.id, ming.email, first.level.id]
      ]
    )
  })

  test('沒有管理員時回空陣列', async () => {
    const { env, owner } = await createShop()

    const res = await call(env, '/api/admins', { token: owner })

    assert.deepEqual(res.body, { data: [], total: 0, page: 1, pageSize: 20 })
  })

  test('page 不合法回 400', async () => {
    const { env, owner } = await createShop()

    assert.equal((await call(env, '/api/admins?page=0', { token: owner })).status, 400)
  })
})

describe('管理員登入', () => {
  test('用初始密碼登入，回傳身分、等級與權限', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', ['orders.view', 'orders.update'])
    await assign(env, owner, { memberId: ming.id, levelId: level.id, password: INITIAL_PASSWORD })

    const res = await loginWith(env, ming.email, INITIAL_PASSWORD)

    assert.equal(res.status, 200)
    assert.equal(typeof res.body.token, 'string')
    assert.deepEqual(
      { ...res.body, token: undefined },
      {
        token: undefined,
        name: ming.name,
        role: 'admin',
        level: { id: level.id, name: '客服' },
        permissions: ['orders.view', 'orders.update']
      }
    )
  })

  test('密碼錯誤回 401', async () => {
    const { env, owner } = await createShop()
    await createAdmin(env, owner, ming, ['orders.view'])

    const res = await loginWith(env, ming.email, 'wrong-password')

    assert.equal(res.status, 401)
    assert.equal(res.body.error.code, 'INVALID_CREDENTIALS')
  })

  test('不是管理員的會員不能登入', async () => {
    const { env } = await createShop()

    const res = await loginWith(env, alice.email, INITIAL_PASSWORD)

    assert.equal(res.status, 401)
    assert.equal(res.body.error.code, 'INVALID_CREDENTIALS')
  })

  test('擁有者登入回傳 owner 身分與全部權限', async () => {
    const { env } = await createShop()

    const res = await loginWith(env, ADMIN.email, ADMIN.password)

    assert.equal(res.status, 200)
    assert.equal(res.body.name, ADMIN.name)
    assert.equal(res.body.role, 'owner')
    assert.equal(res.body.level, null)
    assert.deepEqual(res.body.permissions, ALL)
  })
})

describe('GET /api/auth/me', () => {
  test('擁有者', async () => {
    const { env, owner } = await createShop()

    const res = await me(env, owner)

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { name: ADMIN.name, role: 'owner', level: null, permissions: ALL })
  })

  test('管理員', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, mei, ['courses.view', 'courses.price'])

    const res = await me(env, admin.token)

    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      name: mei.name,
      role: 'admin',
      level: { id: admin.level.id, name: admin.level.name },
      permissions: ['courses.view', 'courses.price']
    })
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/auth/me')).status, 401)
  })
})

describe('PATCH /api/admins/:memberId', () => {
  test('換等級：同一個 token 下一個請求就是新權限', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])
    const finance = await createLevel(env, owner, '財務', ['orders.view', 'orders.amount', 'orders.summary'])

    const res = await patch(env, owner, ming.id, { levelId: finance.id })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.level, { id: finance.id, name: '財務' })
    assert.equal(res.body.memberId, ming.id)
    const identity = await me(env, admin.token)
    assert.deepEqual(identity.body.permissions, ['orders.view', 'orders.amount', 'orders.summary'])
  })

  test('重設密碼：舊 token 與舊密碼都失效，新密碼可以登入', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])

    const res = await patch(env, owner, ming.id, { password: 'brand-new-pass-9' })

    assert.equal(res.status, 200)
    assert.equal((await me(env, admin.token)).status, 401)
    assert.equal((await loginWith(env, ming.email, INITIAL_PASSWORD)).status, 401)
    assert.equal((await loginWith(env, ming.email, 'brand-new-pass-9')).status, 200)
  })

  test('只換等級不會讓原本的 token 失效', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])
    const other = await createLevel(env, owner, '其他', [])

    await patch(env, owner, ming.id, { levelId: other.id })

    assert.equal((await me(env, admin.token)).status, 200)
    assert.equal((await loginWith(env, ming.email, INITIAL_PASSWORD)).status, 200)
  })

  const invalid: [string, unknown][] = [
    ['什麼都沒給', {}],
    ['levelId 指到不存在的等級', { levelId: 999 }],
    ['levelId 不是整數', { levelId: '1' }],
    ['password 太短', { password: 'short' }]
  ]
  for (const [title, body] of invalid) {
    test(`${title}：回 400`, async () => {
      const { env, owner } = await createShop()
      await createAdmin(env, owner, ming, ['orders.view'])

      const res = await patch(env, owner, ming.id, body)

      assert.equal(res.status, 400)
      assert.equal(res.body.error.code, 'VALIDATION_ERROR')
    })
  }

  test('對象不是管理員回 404', async () => {
    const { env, owner } = await createShop()
    const level = await createLevel(env, owner, '客服', [])

    assert.equal((await patch(env, owner, alice.id, { levelId: level.id })).status, 404)
    assert.equal((await patch(env, owner, 'abc', { levelId: level.id })).status, 404)
  })
})

describe('DELETE /api/admins/:memberId', () => {
  test('拔除回 204，從管理員列表消失', async () => {
    const { env, owner } = await createShop()
    await createAdmin(env, owner, ming, ['orders.view'])

    const res = await remove(env, owner, ming.id)

    assert.equal(res.status, 204)
    assert.equal((await call(env, '/api/admins', { token: owner })).body.total, 0)
  })

  test('被拔除的人手上的 token 立刻失效，也不能再登入', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])
    assert.equal((await call(env, '/api/orders', { token: admin.token })).status, 200)

    await remove(env, owner, ming.id)

    const res = await call(env, '/api/orders', { token: admin.token })
    assert.equal(res.status, 401)
    assert.equal(res.body.error.code, 'UNAUTHORIZED')
    assert.equal((await loginWith(env, ming.email, INITIAL_PASSWORD)).status, 401)
  })

  test('拔除只拿掉管理員身分，會員還在', async () => {
    const { env, owner } = await createShop()
    await createAdmin(env, owner, ming, ['orders.view'])

    await remove(env, owner, ming.id)

    const members = await call(env, '/api/members', { token: owner })
    assert.equal(members.body.total, 3)
  })

  test('拔除後重新指派，拔除前簽的 token 不會復活', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])
    await remove(env, owner, ming.id)

    await assign(env, owner, { memberId: ming.id, levelId: admin.level.id, password: INITIAL_PASSWORD })

    assert.equal((await me(env, admin.token)).status, 401)
    assert.equal((await loginWith(env, ming.email, INITIAL_PASSWORD)).status, 200)
  })

  test('對象不是管理員回 404', async () => {
    const { env, owner } = await createShop()

    assert.equal((await remove(env, owner, alice.id)).status, 404)
    assert.equal((await remove(env, owner, 'abc')).status, 404)
  })
})

describe('PUT /api/auth/password', () => {
  const change = (env: TestEnv, token: string, json: unknown) =>
    call(env, '/api/auth/password', { method: 'PUT', token, json })

  test('管理員改自己的密碼，回傳新的 token', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])

    const res = await change(env, admin.token, { currentPassword: INITIAL_PASSWORD, newPassword: 'my-own-pass-77' })

    assert.equal(res.status, 200)
    assert.equal(typeof res.body.token, 'string')
    assert.equal((await me(env, res.body.token)).status, 200)
    assert.equal((await me(env, admin.token)).status, 401)
    assert.equal((await loginWith(env, ming.email, INITIAL_PASSWORD)).status, 401)
    assert.equal((await loginWith(env, ming.email, 'my-own-pass-77')).status, 200)
  })

  test('目前密碼不對回 401，密碼沒有變', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])

    const res = await change(env, admin.token, { currentPassword: 'not-my-password', newPassword: 'my-own-pass-77' })

    assert.equal(res.status, 401)
    assert.equal(res.body.error.code, 'INVALID_CREDENTIALS')
    assert.equal((await loginWith(env, ming.email, INITIAL_PASSWORD)).status, 200)
  })

  test('新密碼太短回 400', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ['orders.view'])

    const res = await change(env, admin.token, { currentPassword: INITIAL_PASSWORD, newPassword: 'short' })

    assert.equal(res.status, 400)
    assert.equal(res.body.error.code, 'VALIDATION_ERROR')
  })

  test('擁有者的密碼在環境變數，不能從這裡改，回 403', async () => {
    const { env, owner } = await createShop()

    const res = await change(env, owner, { currentPassword: ADMIN.password, newPassword: 'whatever-pass-1' })

    assert.equal(res.status, 403)
    assert.equal(res.body.error.code, 'FORBIDDEN')
    assert.equal((await loginWith(env, ADMIN.email, ADMIN.password)).status, 200)
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/auth/password', { method: 'PUT', json: {} })).status, 401)
  })
})

describe('只有擁有者能管理管理員', () => {
  test('管理員呼叫四支管理員 API 都回 403', async () => {
    const { env, owner } = await createShop()
    const admin = await createAdmin(env, owner, ming, ALL)
    const body = { memberId: alice.id, levelId: admin.level.id, password: INITIAL_PASSWORD }

    const results = [
      await call(env, '/api/admins', { token: admin.token }),
      await assign(env, admin.token, body),
      await patch(env, admin.token, ming.id, { password: 'another-pass-2' }),
      await remove(env, admin.token, ming.id)
    ]

    for (const res of results) {
      assert.equal(res.status, 403)
      assert.equal(res.body.error.code, 'FORBIDDEN')
    }
    assert.equal((await call(env, '/api/admins', { token: owner })).body.total, 1)
  })

  test('沒帶 token 回 401', async () => {
    const { env } = await createShop()

    assert.equal((await call(env, '/api/admins')).status, 401)
  })
})

describe('擁有者與會員的 Email 相同時', () => {
  test('用擁有者的密碼登入就是擁有者', async () => {
    const { env, owner } = await createShop()
    await env.DB.prepare('INSERT INTO members (id, name, email, created_at) VALUES (?, ?, ?, ?)')
      .bind(9, '同名會員', ADMIN.email, '2026-12-10T00:00:00Z')
      .run()
    const level = await createLevel(env, owner, '客服', ['orders.view'])
    await assign(env, owner, { memberId: 9, levelId: level.id, password: INITIAL_PASSWORD })

    const res = await loginWith(env, ADMIN.email, ADMIN.password)

    assert.equal(res.body.role, 'owner')
  })
})
