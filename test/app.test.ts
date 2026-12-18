import assert from 'node:assert/strict'
import { test } from 'node:test'
import { call, createEnv, login } from './support/app.ts'

test('GET / 維持回傳純文字 Hello Hono!', async () => {
  const res = await call(createEnv(), '/')

  assert.equal(res.status, 200)
  assert.equal(res.body, 'Hello Hono!')
})

test('不存在的 API 路徑回 404 與統一的錯誤格式', async () => {
  const env = createEnv()

  const res = await call(env, '/api/unknown', { token: await login(env) })

  assert.equal(res.status, 404)
  assert.equal(typeof res.body.error.code, 'string')
  assert.equal(typeof res.body.error.message, 'string')
})

test('路徑存在但方法不支援時回 404 與統一的錯誤格式', async () => {
  const env = createEnv()

  const res = await call(env, '/api/courses/1', { method: 'DELETE', token: await login(env) })

  assert.equal(res.status, 404)
  assert.equal(typeof res.body.error.code, 'string')
})
