import { timingSafeEqual } from 'hono/utils/buffer'
import { ApiError, badRequest, forbidden } from '../lib/errors.ts'
import { factory } from '../lib/factory.ts'
import {
  adminIdentity,
  describeIdentity,
  findAdminByEmail,
  findAdminById,
  issueToken,
  ownerIdentity
} from '../lib/identity.ts'
import { hashPassword, newTokenKey, parsePassword, verifyPassword } from '../lib/password.ts'
import { requireAuth } from '../middleware/auth.ts'

const invalidCredentials = (message: string) => new ApiError(401, 'INVALID_CREDENTIALS', message)

// Email 找不到人的時候也拿這個雜湊值驗一次，回應時間才不會洩漏帳號存不存在。
let placeholderHash: Promise<string> | undefined

const app = factory.createApp()

const parseLogin = (value: unknown) => {
  const { email, password } = (value ?? {}) as Record<string, unknown>
  if (typeof email !== 'string' || email === '') throw badRequest('email 必填，且必須是字串')
  if (typeof password !== 'string' || password === '') throw badRequest('password 必填，且必須是字串')
  return { email, password }
}

app.post(
  '/login',
  factory.defineHandler({ json: parseLogin })(async (c, { json }) => {
    // 先比對擁有者。兩個欄位都比完再判斷，避免從回應時間猜出是哪一個錯。
    const emailMatches = await timingSafeEqual(json.email, c.env.ADMIN_EMAIL)
    const passwordMatches = await timingSafeEqual(json.password, c.env.ADMIN_PASSWORD)
    if (emailMatches && passwordMatches) {
      const token = await issueToken(c.env, { role: 'owner' })
      return { token, ...describeIdentity(ownerIdentity(c.env)) }
    }

    // 再找被指派成管理員的會員。
    const admin = await findAdminByEmail(c.env.DB, json.email)
    placeholderHash ??= hashPassword('placeholder-password')
    const matches = await verifyPassword(json.password, admin?.password_hash ?? (await placeholderHash))
    if (!admin || !matches) throw invalidCredentials('Email 或密碼錯誤')

    const token = await issueToken(c.env, { role: 'admin', memberId: admin.member_id, key: admin.token_key })
    return { token, ...describeIdentity(adminIdentity(admin)) }
  })
)

// 前端重新整理後，用手上的 token 問自己是誰、有哪些權限。
app.get(
  '/me',
  requireAuth,
  factory.defineHandler((c) => describeIdentity(c.var.identity))
)

const parsePasswordChange = (value: unknown) => {
  const { currentPassword, newPassword } = (value ?? {}) as Record<string, unknown>
  if (typeof currentPassword !== 'string' || currentPassword === '') {
    throw badRequest('currentPassword 必填，且必須是字串')
  }
  return { currentPassword, newPassword: parsePassword(newPassword, 'newPassword') }
}

app.put(
  '/password',
  requireAuth,
  factory.defineHandler({ json: parsePasswordChange })(async (c, { json }) => {
    const identity = c.var.identity
    if (identity.role !== 'admin') throw forbidden('擁有者的密碼設定在環境變數，不能從這裡修改')

    const admin = await findAdminById(c.env.DB, identity.memberId)
    if (!admin || !(await verifyPassword(json.currentPassword, admin.password_hash))) {
      throw invalidCredentials('目前的密碼不正確')
    }

    // 換一把 token_key，其他裝置上用舊密碼登入的 token 一起失效。
    const key = newTokenKey()
    await c.env.DB.prepare('UPDATE admins SET password_hash = ?, token_key = ? WHERE member_id = ?')
      .bind(await hashPassword(json.newPassword), key, identity.memberId)
      .run()
    return { token: await issueToken(c.env, { role: 'admin', memberId: identity.memberId, key }) }
  })
)

export default app
