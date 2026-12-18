import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sign } from 'hono/jwt'
import { ADMIN, call, createEnv, login } from './support/app.ts'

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

// 擁有者的密碼設定在環境變數。改了密碼或 Email，之前簽出去的擁有者 token 要立刻失效。
test('擁有者改密碼後，舊的擁有者 token 回 401', async () => {
  const env = createEnv()
  const token = await login(env)
  assert.equal((await call(env, '/api/auth/me', { token })).status, 200)

  const changed = { ...env, ADMIN_PASSWORD: 'another-test-password' }
  const res = await call(changed, '/api/auth/me', { token })
  assert.equal(res.status, 401)
  assert.equal(res.body.error.code, 'UNAUTHORIZED')
})

test('擁有者改 Email 後，舊的擁有者 token 回 401', async () => {
  const env = createEnv()
  const token = await login(env)

  const changed = { ...env, ADMIN_EMAIL: 'new-owner@test.local' }
  assert.equal((await call(changed, '/api/auth/me', { token })).status, 401)
})

test('擁有者重新登入拿到的新 token 可以用', async () => {
  const env = createEnv()
  const changed = { ...env, ADMIN_PASSWORD: 'another-test-password' }
  const res = await call(changed, '/api/auth/login', {
    method: 'POST',
    json: { email: ADMIN.email, password: 'another-test-password' }
  })
  assert.equal(res.status, 200)
  assert.equal((await call(changed, '/api/auth/me', { token: res.body.token })).status, 200)
})

test('只有 sub 是 owner、沒有 key 的 token 回 401', async () => {
  const env = createEnv()
  const now = Math.floor(Date.now() / 1000)
  const bare = await sign({ sub: 'owner', iat: now, exp: now + 600 }, env.JWT_SECRET, 'HS256')
  assert.equal((await call(env, '/api/auth/me', { token: bare })).status, 401)
})

test('擁有者 token 的 key 不是用擁有者密碼算出來的', async () => {
  const env = createEnv()
  const token = await login(env)
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
  assert.equal(typeof payload.key, 'string')
  assert.ok(payload.key.length >= 32)
  assert.ok(!payload.key.includes(ADMIN.password))
})
