import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADMIN, call, createEnv } from './support/app.ts'

const post = (json: unknown) => call(createEnv(), '/api/auth/login', { method: 'POST', json })

test('登入成功回傳 token 與管理者名稱', async () => {
  const res = await post({ email: ADMIN.email, password: ADMIN.password })

  assert.equal(res.status, 200)
  assert.equal(typeof res.body.token, 'string')
  assert.ok(res.body.token.length > 0)
  assert.equal(res.body.name, ADMIN.name)
})

test('密碼錯誤回 401 與統一的錯誤格式', async () => {
  const res = await post({ email: ADMIN.email, password: 'wrong-password' })

  assert.equal(res.status, 401)
  assert.equal(typeof res.body.error.code, 'string')
  assert.equal(typeof res.body.error.message, 'string')
  assert.equal(res.body.token, undefined)
})

test('Email 錯誤回 401', async () => {
  const res = await post({ email: 'someone-else@test.local', password: ADMIN.password })

  assert.equal(res.status, 401)
})

test('少了 password 回 400', async () => {
  const res = await post({ email: ADMIN.email })

  assert.equal(res.status, 400)
  assert.equal(typeof res.body.error.code, 'string')
  assert.equal(typeof res.body.error.message, 'string')
})

test('password 不是字串回 400', async () => {
  const res = await post({ email: ADMIN.email, password: 12345 })

  assert.equal(res.status, 400)
})

test('請求內容不是合法 JSON 回 400 與統一的錯誤格式', async () => {
  const res = await call(createEnv(), '/api/auth/login', { method: 'POST', body: '{"email":' })

  assert.equal(res.status, 400)
  assert.equal(typeof res.body.error.code, 'string')
  assert.equal(typeof res.body.error.message, 'string')
})
