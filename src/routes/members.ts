import { ApiError, badRequest, notFound } from '../lib/errors.ts'
import type { Identity } from '../lib/factory.ts'
import { factory } from '../lib/factory.ts'
import { PAGE_SIZE, offsetOf, optional, paginated, parsePage } from '../lib/pagination.ts'
import { LIKE_ESCAPE, likePattern } from '../lib/search.ts'
import { toIso } from '../lib/time.ts'
import { requireAuth, requirePermission } from '../middleware/auth.ts'

type MemberRow = {
  id: number
  name: string
  email: string
  created_at: string
  order_count: number
  total_spent: number
  level_id: number | null
  level_name: string | null
}

// 沒有權限看的欄位直接不放進回應，不是回 null。
const toMember = (row: MemberRow, identity: Identity) => ({
  id: row.id,
  name: row.name,
  ...(identity.permissions.has('members.email') ? { email: row.email } : {}),
  createdAt: row.created_at,
  orderCount: row.order_count,
  ...(identity.permissions.has('members.spending') ? { totalSpent: row.total_spent } : {}),
  // 誰是管理員只有擁有者看得到，用來在會員列表上指派與拔除。
  ...(identity.role === 'owner'
    ? { admin: row.level_id === null ? null : { levelId: row.level_id, levelName: row.level_name } }
    : {})
})

const emailTaken = () => new ApiError(409, 'EMAIL_TAKEN', '這個 Email 已經有會員在用')
const memberIsAdmin = () =>
  new ApiError(409, 'MEMBER_IS_ADMIN', '這位會員是管理員，請先拔除管理員身分再刪除')

// 不求完整符合 RFC，只擋掉明顯打錯的：要有 @、網域要有點、不能有空白。
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const parseNewMember = (value: unknown) => {
  const { name, email } = (value ?? {}) as Record<string, unknown>

  if (typeof name !== 'string') throw badRequest('name 必填，且必須是字串')
  const trimmedName = name.trim()
  // 用展開計算字數，中文字與 emoji 都算一個字。
  const length = [...trimmedName].length
  if (length < 1 || length > 50) throw badRequest('name 必須是 1 到 50 個字')

  if (typeof email !== 'string') throw badRequest('email 必填，且必須是字串')
  // 存成小寫，同一個信箱換個大小寫也不會變成兩位會員。
  const normalized = email.trim().toLowerCase()
  if (normalized.length > 254 || !EMAIL_PATTERN.test(normalized)) throw badRequest('email 格式不正確')

  return { name: trimmedName, email: normalized }
}

// 會員是管理員時不能刪：管理員只能由擁有者拔除，也避免管理員把自己刪掉。
const NOT_ADMIN = 'NOT EXISTS (SELECT 1 FROM admins WHERE member_id = ?)'

const app = factory.createApp()

app.use(requireAuth)

app.get(
  '/',
  requirePermission('members.view'),
  factory.defineHandler({
    query: (value) => ({ q: optional(value.q), page: parsePage(value.page) })
  })(async (c, { query }) => {
    const identity = c.var.identity
    let where = ''
    let params: string[] = []
    if (query.q !== undefined) {
      if (identity.permissions.has('members.email')) {
        where = `WHERE m.name LIKE ? ${LIKE_ESCAPE} OR m.email LIKE ? ${LIKE_ESCAPE}`
        params = [likePattern(query.q), likePattern(query.q)]
      } else {
        // 看不到 Email 的人不能用搜尋去猜 Email，只比對姓名。
        where = `WHERE m.name LIKE ? ${LIKE_ESCAPE}`
        params = [likePattern(query.q)]
      }
    }

    const [rows, count] = await Promise.all([
      // 訂單數三種狀態都算，累計消費只算已付款。
      c.env.DB.prepare(
        `SELECT m.id, m.name, m.email, m.created_at,
           (SELECT COUNT(*) FROM orders o WHERE o.member_id = m.id) AS order_count,
           (SELECT COALESCE(SUM(o.amount), 0) FROM orders o
             WHERE o.member_id = m.id AND o.status = 'paid') AS total_spent,
           l.id AS level_id, l.name AS level_name
         FROM members m
         LEFT JOIN admins a ON a.member_id = m.id
         LEFT JOIN admin_levels l ON l.id = a.level_id
         ${where}
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT ? OFFSET ?`
      )
        .bind(...params, PAGE_SIZE, offsetOf(query.page))
        .all<MemberRow>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS total FROM members m ${where}`)
        .bind(...params)
        .first<{ total: number }>()
    ])
    return paginated(
      rows.results.map((row) => toMember(row, identity)),
      count?.total ?? 0,
      query.page
    )
  })
)

app.post(
  '/',
  requirePermission('members.write'),
  factory.defineHandler({ json: parseNewMember })(async (c, { json }) => {
    const db = c.env.DB
    const existing = await db.prepare('SELECT 1 FROM members WHERE lower(email) = ?').bind(json.email).first()
    if (existing) throw emailTaken()

    let row: { id: number; name: string; email: string; created_at: string } | null
    try {
      row = await db
        .prepare('INSERT INTO members (name, email, created_at) VALUES (?, ?, ?) RETURNING id, name, email, created_at')
        .bind(json.name, json.email, toIso(new Date()))
        .first()
    } catch (error) {
      // 兩個請求同時用同一個 Email 新增時，會撞到資料表的 UNIQUE 限制。
      if (error instanceof Error && /UNIQUE/i.test(error.message)) throw emailTaken()
      throw error
    }

    c.status(201)
    return toMember(
      { ...row!, order_count: 0, total_spent: 0, level_id: null, level_name: null },
      c.var.identity
    )
  })
)

// 刪除會員會連同他的所有訂單一起刪掉，營業額等統計跟著變少，無法復原。
app.delete(
  '/:id',
  requirePermission('members.write'),
  factory.defineHandler(async (c) => {
    const id = c.req.param('id') ?? ''
    if (!/^\d+$/.test(id)) throw notFound('找不到這位會員')
    const memberId = Number(id)
    const db = c.env.DB

    const member = await db
      .prepare('SELECT m.id, a.member_id AS admin_id FROM members m LEFT JOIN admins a ON a.member_id = m.id WHERE m.id = ?')
      .bind(memberId)
      .first<{ id: number; admin_id: number | null }>()
    if (!member) throw notFound('找不到這位會員')
    if (member.admin_id !== null) throw memberIsAdmin()

    // 兩句包在同一個 batch（同一個交易）。查完到刪除之間若剛好被指派成管理員，兩句都不會刪。
    const [, deleted] = await db.batch([
      db.prepare(`DELETE FROM orders WHERE member_id = ? AND ${NOT_ADMIN}`).bind(memberId, memberId),
      db.prepare(`DELETE FROM members WHERE id = ? AND ${NOT_ADMIN} RETURNING id`).bind(memberId, memberId)
    ])
    if (deleted.results.length === 0) {
      const admin = await db.prepare('SELECT 1 FROM admins WHERE member_id = ?').bind(memberId).first()
      throw admin ? memberIsAdmin() : notFound('找不到這位會員')
    }

    return c.body(null, 204)
  })
)

export default app
