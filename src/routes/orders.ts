import { ApiError, badRequest, notFound } from '../lib/errors.ts'
import { factory } from '../lib/factory.ts'
import { PAGE_SIZE, offsetOf, optional, paginated, parsePage } from '../lib/pagination.ts'
import type { Permission } from '../lib/permissions.ts'
import { LIKE_ESCAPE, likePattern } from '../lib/search.ts'
import { toIso } from '../lib/time.ts'
import { requireAuth, requirePermission } from '../middleware/auth.ts'

const STATUSES = ['pending', 'paid', 'cancelled']

type OrderRow = {
  id: number
  order_no: string
  amount: number
  status: string
  created_at: string
  paid_at: string | null
  member_id: number
  member_name: string
  member_email: string
  course_id: number
  course_name: string
}

// 每筆訂單都帶會員與課程，列表和單筆共用同一段查詢。
const FROM = `FROM orders o
  JOIN members m ON m.id = o.member_id
  JOIN courses c ON c.id = o.course_id`

const SELECT = `SELECT o.id, o.order_no, o.amount, o.status, o.created_at, o.paid_at,
  m.id AS member_id, m.name AS member_name, m.email AS member_email,
  c.id AS course_id, c.name AS course_name
  ${FROM}`

// 沒有權限看的欄位直接不放進回應，不是回 null。
const toOrder = (row: OrderRow, permissions: Set<Permission>) => ({
  id: row.id,
  orderNo: row.order_no,
  ...(permissions.has('orders.amount') ? { amount: row.amount } : {}),
  status: row.status,
  createdAt: row.created_at,
  paidAt: row.paid_at,
  member: {
    id: row.member_id,
    name: row.member_name,
    ...(permissions.has('members.email') ? { email: row.member_email } : {})
  },
  course: { id: row.course_id, name: row.course_name }
})

// 3 張數字卡算的是全部訂單，不套任何篩選條件。
async function readSummary(db: D1Database) {
  const row = await db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'paid' THEN amount END), 0) AS revenue,
         COUNT(CASE WHEN status = 'paid' THEN 1 END) AS paid_count,
         COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending_count
       FROM orders`
    )
    .first<{ revenue: number; paid_count: number; pending_count: number }>()
  return {
    revenue: row?.revenue ?? 0,
    paidCount: row?.paid_count ?? 0,
    pendingCount: row?.pending_count ?? 0
  }
}

const parseListQuery = (value: Record<string, unknown>) => {
  const status = optional(value.status)
  if (status !== undefined && !STATUSES.includes(status)) {
    throw badRequest('status 必須是 pending、paid 或 cancelled')
  }
  const memberId = optional(value.memberId)
  if (memberId !== undefined && !/^\d+$/.test(memberId)) throw badRequest('memberId 必須是數字')

  return {
    q: optional(value.q),
    status,
    memberId: memberId === undefined ? undefined : Number(memberId),
    page: parsePage(value.page)
  }
}

const parseStatusChange = (value: unknown) => {
  const { status } = (value ?? {}) as Record<string, unknown>
  if (status !== 'paid' && status !== 'cancelled') throw badRequest('status 只能是 paid 或 cancelled')
  return { status }
}

const app = factory.createApp()

app.use(requireAuth)

// 只看統計、不看訂單明細的人用這支拿 3 張數字卡。
app.get(
  '/summary',
  requirePermission('orders.summary'),
  factory.defineHandler((c) => readSummary(c.env.DB))
)

app.get(
  '/',
  requirePermission('orders.view'),
  factory.defineHandler({ query: parseListQuery })(async (c, { query }) => {
    const permissions = c.var.identity.permissions
    const conditions: string[] = []
    const params: (string | number)[] = []
    if (query.q !== undefined) {
      if (permissions.has('members.email')) {
        conditions.push(`(o.order_no LIKE ? ${LIKE_ESCAPE} OR m.email LIKE ? ${LIKE_ESCAPE})`)
        params.push(likePattern(query.q), likePattern(query.q))
      } else {
        // 看不到 Email 的人不能用搜尋去猜 Email，只比對訂單編號。
        conditions.push(`o.order_no LIKE ? ${LIKE_ESCAPE}`)
        params.push(likePattern(query.q))
      }
    }
    if (query.status !== undefined) {
      conditions.push('o.status = ?')
      params.push(query.status)
    }
    if (query.memberId !== undefined) {
      conditions.push('o.member_id = ?')
      params.push(query.memberId)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    const [rows, count, summary] = await Promise.all([
      c.env.DB.prepare(`${SELECT} ${where} ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`)
        .bind(...params, PAGE_SIZE, offsetOf(query.page))
        .all<OrderRow>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS total ${FROM} ${where}`)
        .bind(...params)
        .first<{ total: number }>(),
      permissions.has('orders.summary') ? readSummary(c.env.DB) : undefined
    ])

    return {
      ...paginated(
        rows.results.map((row) => toOrder(row, permissions)),
        count?.total ?? 0,
        query.page
      ),
      ...(summary ? { summary } : {})
    }
  })
)

app.patch(
  '/:id',
  requirePermission('orders.update'),
  factory.defineHandler({ json: parseStatusChange })(async (c, { json }) => {
    const param = c.req.param('id') ?? ''
    if (!/^\d+$/.test(param)) throw notFound('找不到這筆訂單')
    const id = Number(param)

    // 把「必須是未付款」寫進 WHERE，兩個請求同時改同一筆時只有一個會成功。
    const paidAt = json.status === 'paid' ? toIso(new Date()) : null
    const result = await c.env.DB.prepare(
      `UPDATE orders SET status = ?, paid_at = ? WHERE id = ? AND status = 'pending'`
    )
      .bind(json.status, paidAt, id)
      .run()

    if (result.meta.changes === 0) {
      const existing = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(id).first()
      if (!existing) throw notFound('找不到這筆訂單')
      throw new ApiError(409, 'ORDER_NOT_PENDING', '只有未付款的訂單可以修改狀態')
    }

    const row = await c.env.DB.prepare(`${SELECT} WHERE o.id = ?`).bind(id).first<OrderRow>()
    return toOrder(row!, c.var.identity.permissions)
  })
)

export default app
