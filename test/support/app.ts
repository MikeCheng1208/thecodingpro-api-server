// 測試共用：建立一份獨立的環境（各自一個空的記憶體資料庫），並對 app 發請求。
import app from '../../src/index.ts'
import { createD1 } from './d1.ts'

export const ADMIN = {
  email: 'admin@test.local',
  name: '測試管理員',
  password: 'correct-test-password'
}

export function createEnv(overrides: { CORS_ORIGIN?: string } = {}) {
  return {
    DB: createD1(),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_NAME: ADMIN.name,
    ADMIN_PASSWORD: ADMIN.password,
    JWT_SECRET: 'test-only-secret-0123456789abcdef0123456789abcdef',
    CORS_ORIGIN: '*',
    ...overrides
  }
}

export type TestEnv = ReturnType<typeof createEnv>

type Options = {
  method?: string
  json?: unknown
  body?: string
  token?: string
  headers?: Record<string, string>
}

export async function call(env: TestEnv, path: string, options: Options = {}) {
  const headers: Record<string, string> = { ...options.headers }
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  let body = options.body
  if (options.json !== undefined) body = JSON.stringify(options.json)
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const res = await app.request(path, { method: options.method ?? 'GET', headers, body }, env)
  // res.text() 會默默吃掉開頭的 BOM；匯出的 CSV 要驗證 BOM 有沒有送出，所以自己解碼並保留。
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer())
  let data: any = text
  try {
    data = JSON.parse(text)
  } catch {}
  return { status: res.status, body: data, headers: res.headers }
}

export async function login(env: TestEnv) {
  const res = await call(env, '/api/auth/login', {
    method: 'POST',
    json: { email: ADMIN.email, password: ADMIN.password }
  })
  return res.body.token as string
}
