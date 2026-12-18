// 測試共用：一間有固定資料的小店，以及透過 API 建立等級與管理員。
import { call, createEnv, login } from './app.ts'
import type { TestEnv } from './app.ts'
import { createTables, insertCourse, insertMember, insertOrder } from './fixtures.ts'

export const ming = { id: 1, name: '王小明', email: 'ming@example.com', createdAt: '2026-10-01T08:00:00Z' }
export const mei = { id: 2, name: '陳美麗', email: 'mei@example.com', createdAt: '2026-11-15T09:30:00Z' }
export const alice = { id: 3, name: 'Alice Lin', email: 'alice@test.dev', createdAt: '2026-12-01T00:00:00Z' }

export const INITIAL_PASSWORD = 'initial-pass-1'

// 3 位會員、2 門課、3 筆訂單（已付款 3200、未付款 1200、已取消 3200）。
export async function createShop() {
  const env = createEnv()
  await createTables(env)
  await insertCourse(env, { id: 1, name: 'JavaScript 入門', price: 1200 })
  await insertCourse(env, { id: 2, name: 'TypeScript 實戰', price: 3200, isPublished: false })
  for (const member of [ming, mei, alice]) await insertMember(env, member)
  await insertOrder(env, {
    id: 1,
    orderNo: 'ORD20261201001',
    memberId: 1,
    courseId: 2,
    amount: 3200,
    status: 'paid',
    createdAt: '2026-12-01T01:00:00Z',
    paidAt: '2026-12-01T01:05:00Z'
  })
  await insertOrder(env, {
    id: 2,
    orderNo: 'ORD20261202001',
    memberId: 2,
    courseId: 1,
    amount: 1200,
    status: 'pending',
    createdAt: '2026-12-02T01:00:00Z'
  })
  await insertOrder(env, {
    id: 3,
    orderNo: 'ORD20261203001',
    memberId: 2,
    courseId: 2,
    amount: 3200,
    status: 'cancelled',
    createdAt: '2026-12-03T01:00:00Z'
  })
  return { env, owner: await login(env) }
}

export async function createLevel(env: TestEnv, owner: string, name: string, permissions: string[]) {
  const res = await call(env, '/api/admin-levels', { method: 'POST', token: owner, json: { name, permissions } })
  if (res.status !== 201) throw new Error(`建立等級失敗：${res.status} ${JSON.stringify(res.body)}`)
  return res.body as { id: number; name: string; permissions: string[] }
}

export function loginWith(env: TestEnv, email: string, password: string) {
  return call(env, '/api/auth/login', { method: 'POST', json: { email, password } })
}

type Member = { id: number; email: string }

// 建一個等級、把會員指派進去，再用初始密碼登入，回傳他的 token。
export async function createAdmin(env: TestEnv, owner: string, member: Member, permissions: string[]) {
  const level = await createLevel(env, owner, `等級-${member.id}-${permissions.length}`, permissions)
  const assigned = await call(env, '/api/admins', {
    method: 'POST',
    token: owner,
    json: { memberId: member.id, levelId: level.id, password: INITIAL_PASSWORD }
  })
  if (assigned.status !== 201) throw new Error(`指派失敗：${assigned.status} ${JSON.stringify(assigned.body)}`)
  const res = await loginWith(env, member.email, INITIAL_PASSWORD)
  if (res.status !== 200) throw new Error(`管理員登入失敗：${res.status} ${JSON.stringify(res.body)}`)
  return { token: res.body.token as string, level }
}
