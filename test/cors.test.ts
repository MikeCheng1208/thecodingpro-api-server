import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { call, createEnv, login } from './support/app.ts'

const FRONTEND = 'https://admin.example.com'

// 瀏覽器在跨來源的 PATCH、帶 Authorization 的請求之前，會先送這種預檢請求。
function preflight(method: string, origin = FRONTEND) {
  return {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': 'authorization,content-type'
    }
  }
}

function list(value: string | null) {
  return (value ?? '').split(',').map((item) => item.trim().toLowerCase())
}

describe('預檢請求（OPTIONS）', () => {
  test('不用帶 token 就回 204', async () => {
    const res = await call(createEnv(), '/api/orders/1', preflight('PATCH'))

    assert.equal(res.status, 204)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*')
  })

  test('允許 API 用到的五種方法', async () => {
    const res = await call(createEnv(), '/api/courses/1', preflight('PUT'))

    const methods = list(res.headers.get('Access-Control-Allow-Methods'))
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      assert.ok(methods.includes(method), `缺少 ${method}`)
    }
  })

  test('允許 Authorization 與 Content-Type 標頭', async () => {
    const res = await call(createEnv(), '/api/orders/1', preflight('PATCH'))

    const headers = list(res.headers.get('Access-Control-Allow-Headers'))
    assert.ok(headers.includes('authorization'))
    assert.ok(headers.includes('content-type'))
  })

  test('告訴瀏覽器預檢結果可以快取', async () => {
    const res = await call(createEnv(), '/api/orders/1', preflight('PATCH'))

    assert.ok(Number(res.headers.get('Access-Control-Max-Age')) > 0)
  })

  test('登入也能預檢', async () => {
    const res = await call(createEnv(), '/api/auth/login', preflight('POST'))

    assert.equal(res.status, 204)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*')
  })
})

describe('一般請求的 CORS 標頭', () => {
  test('成功的回應帶 Access-Control-Allow-Origin', async () => {
    const env = createEnv()

    const res = await call(env, '/api/courses', { token: await login(env), headers: { Origin: FRONTEND } })

    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*')
  })

  test('登入的回應帶 Access-Control-Allow-Origin', async () => {
    const res = await call(createEnv(), '/api/auth/login', {
      method: 'POST',
      json: { email: 'nobody@test.local', password: 'wrong' },
      headers: { Origin: FRONTEND }
    })

    assert.equal(res.status, 401)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*')
  })

  test('401 的錯誤回應也帶，前端才讀得到錯誤內容', async () => {
    const res = await call(createEnv(), '/api/orders', { headers: { Origin: FRONTEND } })

    assert.equal(res.status, 401)
    assert.equal(res.body.error.code, 'UNAUTHORIZED')
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*')
  })

  test('400 的錯誤回應也帶', async () => {
    const env = createEnv()

    const res = await call(env, '/api/orders?status=refunded', {
      token: await login(env),
      headers: { Origin: FRONTEND }
    })

    assert.equal(res.status, 400)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*')
  })

  test('404 的錯誤回應也帶', async () => {
    const env = createEnv()

    const res = await call(env, '/api/unknown', { token: await login(env), headers: { Origin: FRONTEND } })

    assert.equal(res.status, 404)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*')
  })

  test('GET / 不是 API，不加 CORS 標頭', async () => {
    const res = await call(createEnv(), '/', { headers: { Origin: FRONTEND } })

    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
  })
})

describe('CORS_ORIGIN 指定了允許的來源', () => {
  const OTHER = 'https://staging.example.com'
  const restricted = () => createEnv({ CORS_ORIGIN: `${FRONTEND}, ${OTHER}` })

  test('清單內的來源：回傳該來源', async () => {
    const env = restricted()

    const res = await call(env, '/api/courses', { token: await login(env), headers: { Origin: OTHER } })

    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), OTHER)
  })

  test('清單外的來源：不給 Access-Control-Allow-Origin', async () => {
    const env = restricted()

    const res = await call(env, '/api/courses', {
      token: await login(env),
      headers: { Origin: 'https://evil.example.com' }
    })

    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
  })

  test('清單外的來源：預檢也不給', async () => {
    const res = await call(restricted(), '/api/orders/1', preflight('PATCH', 'https://evil.example.com'))

    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
  })

  test('清單內的來源：預檢回傳該來源', async () => {
    const res = await call(restricted(), '/api/orders/1', preflight('PATCH'))

    assert.equal(res.status, 204)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), FRONTEND)
  })

  test('回應會依來源不同，所以帶 Vary: Origin', async () => {
    const env = restricted()

    const res = await call(env, '/api/courses', { token: await login(env), headers: { Origin: FRONTEND } })

    assert.ok(list(res.headers.get('Vary')).includes('origin'))
  })
})
