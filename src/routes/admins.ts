import { ApiError, badRequest, notFound } from '../lib/errors.ts'
import { factory } from '../lib/factory.ts'
import { PAGE_SIZE, offsetOf, paginated, parsePage } from '../lib/pagination.ts'
import { hashPassword, newTokenKey, parsePassword } from '../lib/password.ts'
import { toIso } from '../lib/time.ts'
import { requireAuth, requireOwner } from '../middleware/auth.ts'

type AdminRow = {
  member_id: number
  name: string
  email: string
  level_id: number
  level_name: string
  created_at: string
}

// 只選得到這幾個欄位，密碼雜湊與 token_key 不會跑進回應。
const SELECT = `SELECT a.member_id, m.name, m.email, l.id AS level_id, l.name AS level_name, a.created_at
  FROM admins a
  JOIN members m ON m.id = a.member_id
  JOIN admin_levels l ON l.id = a.level_id`

const toAdmin = (row: AdminRow) => ({
  memberId: row.member_id,
  name: row.name,
  email: row.email,
  level: { id: row.level_id, name: row.level_name },
  assignedAt: row.created_at
})

const adminNotFound = () => notFound('這位會員不是管理員')
const alreadyAdmin = () => new ApiError(409, 'ALREADY_ADMIN', '這位會員已經是管理員')

const parseInteger = (value: unknown, field: string) => {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw badRequest(`${field} 必填，且必須是整數`)
  return value
}

const parseAssignment = (value: unknown) => {
  const { memberId, levelId, password } = (value ?? {}) as Record<string, unknown>
  return {
    memberId: parseInteger(memberId, 'memberId'),
    levelId: parseInteger(levelId, 'levelId'),
    password: parsePassword(password, 'password')
  }
}

const parseChange = (value: unknown) => {
  const { levelId, password } = (value ?? {}) as Record<string, unknown>
  if (levelId === undefined && password === undefined) throw badRequest('levelId 與 password 至少要給一個')
  return {
    levelId: levelId === undefined ? undefined : parseInteger(levelId, 'levelId'),
    password: password === undefined ? undefined : parsePassword(password, 'password')
  }
}

const parseMemberId = (value: string | undefined) => {
  if (!/^\d+$/.test(value ?? '')) throw adminNotFound()
  return Number(value)
}

const findAdmin = (db: D1Database, memberId: number) =>
  db.prepare(`${SELECT} WHERE a.member_id = ?`).bind(memberId).first<AdminRow>()

async function assertLevelExists(db: D1Database, levelId: number) {
  const level = await db.prepare('SELECT id FROM admin_levels WHERE id = ?').bind(levelId).first()
  if (!level) throw badRequest('levelId 指到的等級不存在')
}

const app = factory.createApp()

app.use(requireAuth, requireOwner)

app.get(
  '/',
  factory.defineHandler({ query: (value) => ({ page: parsePage(value.page) }) })(async (c, { query }) => {
    const [rows, count] = await Promise.all([
      c.env.DB.prepare(`${SELECT} ORDER BY a.created_at DESC, a.member_id DESC LIMIT ? OFFSET ?`)
        .bind(PAGE_SIZE, offsetOf(query.page))
        .all<AdminRow>(),
      c.env.DB.prepare('SELECT COUNT(*) AS total FROM admins').first<{ total: number }>()
    ])
    return paginated(rows.results.map(toAdmin), count?.total ?? 0, query.page)
  })
)

app.post(
  '/',
  factory.defineHandler({ json: parseAssignment })(async (c, { json }) => {
    const db = c.env.DB
    await assertLevelExists(db, json.levelId)
    const member = await db.prepare('SELECT id FROM members WHERE id = ?').bind(json.memberId).first()
    if (!member) throw notFound('找不到這位會員')
    if (await findAdmin(db, json.memberId)) throw alreadyAdmin()

    try {
      await db
        .prepare(
          `INSERT INTO admins (member_id, level_id, password_hash, token_key, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(json.memberId, json.levelId, await hashPassword(json.password), newTokenKey(), toIso(new Date()))
        .run()
    } catch (error) {
      // 兩個請求同時指派同一位會員，第二個會撞到主鍵。
      if (error instanceof Error && /UNIQUE|PRIMARY/i.test(error.message)) throw alreadyAdmin()
      // 檢查完到寫入之間等級剛好被刪掉。
      if (error instanceof Error && /FOREIGN KEY/i.test(error.message)) throw badRequest('levelId 指到的等級不存在')
      throw error
    }

    c.status(201)
    return toAdmin((await findAdmin(db, json.memberId))!)
  })
)

app.patch(
  '/:memberId',
  factory.defineHandler({ json: parseChange })(async (c, { json }) => {
    const db = c.env.DB
    const memberId = parseMemberId(c.req.param('memberId'))
    if (!(await findAdmin(db, memberId))) throw adminNotFound()

    const sets: string[] = []
    const params: (string | number)[] = []
    if (json.levelId !== undefined) {
      await assertLevelExists(db, json.levelId)
      sets.push('level_id = ?')
      params.push(json.levelId)
    }
    if (json.password !== undefined) {
      // 重設密碼時換一把 token_key，對方原本的 token 就不能用了。
      sets.push('password_hash = ?', 'token_key = ?')
      params.push(await hashPassword(json.password), newTokenKey())
    }
    await db
      .prepare(`UPDATE admins SET ${sets.join(', ')} WHERE member_id = ?`)
      .bind(...params, memberId)
      .run()

    const row = await findAdmin(db, memberId)
    if (!row) throw adminNotFound()
    return toAdmin(row)
  })
)

// 拔除：只刪掉管理員這一列，會員本身留著。
app.delete(
  '/:memberId',
  factory.defineHandler(async (c) => {
    const memberId = parseMemberId(c.req.param('memberId'))
    const result = await c.env.DB.prepare('DELETE FROM admins WHERE member_id = ?').bind(memberId).run()
    if (result.meta.changes === 0) throw adminNotFound()
    return c.body(null, 204)
  })
)

export default app
