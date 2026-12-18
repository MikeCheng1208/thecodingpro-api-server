import { sign } from 'hono/jwt'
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
  if (payload.sub === OWNER_SUBJECT) return ownerIdentity(env)

  const match = typeof payload.sub === 'string' ? ADMIN_SUBJECT.exec(payload.sub) : null
  if (!match) return null
  // 每次都查資料庫：被拔除、換等級、等級改權限，下一個請求就生效。
  const row = await findAdminById(env.DB, Number(match[1]))
  // key 對不上代表密碼改過，或是拔除後重新指派。
  if (!row || row.token_key !== payload.key) return null
  return adminIdentity(row)
}

export function issueToken(env: Env, subject: { role: 'owner' } | { role: 'admin'; memberId: number; key: string }) {
  const now = Math.floor(Date.now() / 1000)
  const claims =
    subject.role === 'owner' ? { sub: OWNER_SUBJECT } : { sub: `admin:${subject.memberId}`, key: subject.key }
  return sign({ ...claims, iat: now, exp: now + TOKEN_TTL_SECONDS }, env.JWT_SECRET, 'HS256')
}

// 登入與 GET /api/auth/me 回傳的身分。
export const describeIdentity = (identity: Identity) => ({
  name: identity.name,
  role: identity.role,
  level: identity.level,
  permissions: sortPermissions(identity.permissions)
})
