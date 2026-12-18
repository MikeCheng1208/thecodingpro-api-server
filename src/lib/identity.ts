import { sign } from 'hono/jwt'
import { timingSafeEqual } from 'hono/utils/buffer'
import type { Identity } from './factory.ts'
import { ALL_PERMISSIONS, permissionsFromColumn, sortPermissions } from './permissions.ts'

// token 有效 7 天。規格沒有定義期限，這是實作時選的值。
export const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7

export const OWNER_SUBJECT = 'owner'
const ADMIN_SUBJECT = /^admin:(\d+)$/

export const ownerIdentity = (env: Env): Identity => ({
  role: 'owner',
  name: env.ADMIN_NAME,
  level: null,
  permissions: new Set(ALL_PERMISSIONS)
})

// 擁有者沒有資料庫裡的 token_key，改用 JWT_SECRET 對目前的 Email 與密碼算 HMAC。
// 環境變數裡的 Email 或密碼一改，算出來的值就不同，之前簽出去的擁有者 token 全部失效。
// token 裡只放 HMAC 的結果，拿到 token 也推不回密碼。
export async function ownerTokenKey(env: Env) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(env.JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const message = encoder.encode(JSON.stringify(['owner-token', env.ADMIN_EMAIL, env.ADMIN_PASSWORD]))
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
  return Array.from(mac, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export type AdminRow = {
  member_id: number
  password_hash: string
  token_key: string
  name: string
  level_id: number
  level_name: string
  permissions: string | null
}

// 管理員、他的等級與該等級的權限，一次查完。
const SELECT_ADMIN = `SELECT a.member_id, a.password_hash, a.token_key, m.name,
    l.id AS level_id, l.name AS level_name,
    (SELECT group_concat(p.permission) FROM admin_level_permissions p
      WHERE p.level_id = a.level_id) AS permissions
  FROM admins a
  JOIN members m ON m.id = a.member_id
  JOIN admin_levels l ON l.id = a.level_id`

export const findAdminById = (db: D1Database, memberId: number) =>
  db.prepare(`${SELECT_ADMIN} WHERE a.member_id = ?`).bind(memberId).first<AdminRow>()

export const findAdminByEmail = (db: D1Database, email: string) =>
  db.prepare(`${SELECT_ADMIN} WHERE m.email = ?`).bind(email).first<AdminRow>()

export const adminIdentity = (row: AdminRow): Identity => ({
  role: 'admin',
  memberId: row.member_id,
  name: row.name,
  level: { id: row.level_id, name: row.level_name },
  permissions: new Set(permissionsFromColumn(row.permissions))
})

// token 裡的 sub 是 'owner' 或 'admin:<會員 id>'。回傳 null 代表這個 token 不能用了。
export async function identityOfToken(env: Env, payload: Record<string, unknown>) {
  if (payload.sub === OWNER_SUBJECT) {
    // key 對不上代表擁有者的 Email 或密碼改過。
    if (typeof payload.key !== 'string') return null
    return (await timingSafeEqual(payload.key, await ownerTokenKey(env))) ? ownerIdentity(env) : null
  }

  const match = typeof payload.sub === 'string' ? ADMIN_SUBJECT.exec(payload.sub) : null
  if (!match) return null
  // 每次都查資料庫：被拔除、換等級、等級改權限，下一個請求就生效。
  const row = await findAdminById(env.DB, Number(match[1]))
  // key 對不上代表密碼改過，或是拔除後重新指派。
  if (!row || row.token_key !== payload.key) return null
  return adminIdentity(row)
}

export async function issueToken(
  env: Env,
  subject: { role: 'owner' } | { role: 'admin'; memberId: number; key: string }
) {
  const now = Math.floor(Date.now() / 1000)
  const claims =
    subject.role === 'owner'
      ? { sub: OWNER_SUBJECT, key: await ownerTokenKey(env) }
      : { sub: `admin:${subject.memberId}`, key: subject.key }
  return sign({ ...claims, iat: now, exp: now + TOKEN_TTL_SECONDS }, env.JWT_SECRET, 'HS256')
}

// 登入與 GET /api/auth/me 回傳的身分。
export const describeIdentity = (identity: Identity) => ({
  name: identity.name,
  role: identity.role,
  level: identity.level,
  permissions: sortPermissions(identity.permissions)
})
