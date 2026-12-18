import { toCsv } from '../lib/csv.ts'
import {
  TIMEZONE,
  addDays,
  assertOrder,
  dayCount,
  parseDate,
  periodsBetween,
  taipeiToday,
  toTaipeiText,
  utcStartOf
} from '../lib/dates.ts'
import { badRequest, forbidden } from '../lib/errors.ts'
import { factory } from '../lib/factory.ts'
import { optional } from '../lib/pagination.ts'
import { requireAuth, requirePermission } from '../middleware/auth.ts'

// 營收統計的區間不帶時預設近 30 天（含今天），最長 3 年。
const DEFAULT_DAYS = 30
const MAX_DAYS = 1096

type TimeGroup = 'day' | 'month'

const STATUS_LABELS: Record<string, string> = { pending: '未付款', paid: '已付款', cancelled: '已取消' }

function parseGroupBy<T extends string>(value: unknown, allowed: readonly T[]): T {
  const text = optional(value) ?? 'day'
  if (!(allowed as readonly string[]).includes(text)) throw badRequest(`groupBy 必須是 ${allowed.join('、')}`)
  return text as T
}

// 營收的區間：沒帶 to 是台灣時間今天，沒帶 from 是 to 往前共 30 天。
function parseRevenueRange(value: Record<string, unknown>) {
  const from = parseDate(value.from, 'from')
  const to = parseDate(value.to, 'to') ?? taipeiToday()
  assertOrder(from, to)
  const start = from ?? addDays(to, -(DEFAULT_DAYS - 1))
  if (dayCount(start, to) > MAX_DAYS) throw badRequest('區間最長 3 年（1096 天）')
  return { from: start, to }
}

type Totals = { revenue: number; paidCount: number }
type CourseRevenue = { courseId: number; courseName: string } & Totals

// 營收只算已付款的訂單，日期看付款時間（台灣時間）。
const PAID_IN_RANGE = `o.status = 'paid' AND o.paid_at >= ? AND o.paid_at < ?`

async function readRevenue(db: D1Database, from: string, to: string, groupBy: TimeGroup) {
  const range = [utcStartOf(from), utcStartOf(addDays(to, 1))]
  const format = groupBy === 'day' ? '%Y-%m-%d' : '%Y-%m'

  const [series, courses] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT strftime('${format}', o.paid_at, '+8 hours') AS period,
           SUM(o.amount) AS revenue, COUNT(*) AS paid_count
         FROM orders o
         WHERE ${PAID_IN_RANGE}
         GROUP BY period`
      )
      .bind(...range),
    db
      .prepare(
        `SELECT c.id AS course_id, c.name AS course_name,
           SUM(o.amount) AS revenue, COUNT(*) AS paid_count
         FROM orders o
         JOIN courses c ON c.id = o.course_id
         WHERE ${PAID_IN_RANGE}
         GROUP BY c.id
         ORDER BY revenue DESC, c.id ASC`
      )
      .bind(...range)
  ])

  const byPeriod = new Map(
    series.results.map((row) => [row.period as string, { revenue: row.revenue as number, paidCount: row.paid_count as number }])
  )
  const filled = periodsBetween(from, to, groupBy).map((period) => ({
    period,
    ...(byPeriod.get(period) ?? { revenue: 0, paidCount: 0 })
  }))
  const byCourse: CourseRevenue[] = courses.results.map((row) => ({
    courseId: row.course_id as number,
    courseName: row.course_name as string,
    revenue: row.revenue as number,
    paidCount: row.paid_count as number
  }))
  const total: Totals = filled.reduce(
    (sum, item) => ({ revenue: sum.revenue + item.revenue, paidCount: sum.paidCount + item.paidCount }),
    { revenue: 0, paidCount: 0 }
  )
  return { total, series: filled, byCourse }
}

// 檔名只用英數字、底線、連字號與日期，不用另外編碼。
const csvHeaders = (filename: string) => ({
  'Content-Type': 'text/csv; charset=utf-8',
  'Content-Disposition': `attachment; filename="${filename}"`
})

type ExportOrderRow = {
  order_no: string
  status: string
  amount: number
  created_at: string
  paid_at: string | null
  member_id: number
  member_name: string
  member_email: string
  course_id: number
  course_name: string
}

const app = factory.createApp()

app.use(requireAuth)

app.get(
  '/revenue',
  requirePermission('reports.revenue'),
  factory.defineHandler({
    query: (value) => ({ ...parseRevenueRange(value), groupBy: parseGroupBy(value.groupBy, ['day', 'month'] as const) })
  })(async (c, { query }) => {
    const report = await readRevenue(c.env.DB, query.from, query.to, query.groupBy)
    return { from: query.from, to: query.to, groupBy: query.groupBy, timezone: TIMEZONE, ...report }
  })
)

const parseExportQuery = (value: Record<string, unknown>) => {
  const type = optional(value.type)
  if (type === 'orders') {
    const from = parseDate(value.from, 'from')
    const to = parseDate(value.to, 'to')
    assertOrder(from, to)
    const status = optional(value.status)
    if (status !== undefined && !(status in STATUS_LABELS)) throw badRequest('status 必須是 pending、paid 或 cancelled')
    return { type, from, to, status } as const
  }
  if (type === 'revenue') {
    return {
      type,
      ...parseRevenueRange(value),
      groupBy: parseGroupBy(value.groupBy, ['day', 'month', 'course'] as const)
    } as const
  }
  throw badRequest('type 必須是 orders 或 revenue')
}

app.get(
  '/export',
  requirePermission('reports.export'),
  factory.defineHandler({ query: parseExportQuery })(async (c, { query }) => {
    const permissions = c.var.identity.permissions

    if (query.type === 'orders') {
      if (!permissions.has('orders.view')) throw forbidden('匯出訂單明細還需要看訂單列表的權限')
      const showAmount = permissions.has('orders.amount')
      const showEmail = permissions.has('members.email')

      const where: string[] = []
      const params: string[] = []
      // 跟訂單列表一樣看建立時間，日期是台灣時間。
      if (query.from !== undefined) {
        where.push('o.created_at >= ?')
        params.push(utcStartOf(query.from))
      }
      if (query.to !== undefined) {
        where.push('o.created_at < ?')
        params.push(utcStartOf(addDays(query.to, 1)))
      }
      if (query.status !== undefined) {
        where.push('o.status = ?')
        params.push(query.status)
      }
      const rows = await c.env.DB.prepare(
        `SELECT o.order_no, o.status, o.amount, o.created_at, o.paid_at,
           m.id AS member_id, m.name AS member_name, m.email AS member_email,
           c.id AS course_id, c.name AS course_name
         FROM orders o
         JOIN members m ON m.id = o.member_id
         JOIN courses c ON c.id = o.course_id
         ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY o.created_at ASC, o.id ASC`
      )
        .bind(...params)
        .all<ExportOrderRow>()

      // 沒有權限看的欄位整欄不匯出，跟 API 回應拿掉欄位的規則一樣。
      const header = [
        '訂單編號',
        '狀態',
        ...(showAmount ? ['金額'] : []),
        '建立時間',
        '付款時間',
        '會員 ID',
        '會員姓名',
        ...(showEmail ? ['會員 Email'] : []),
        '課程 ID',
        '課程名稱'
      ]
      const body = rows.results.map((row) => [
        row.order_no,
        STATUS_LABELS[row.status] ?? row.status,
        ...(showAmount ? [row.amount] : []),
        toTaipeiText(row.created_at),
        row.paid_at === null ? null : toTaipeiText(row.paid_at),
        row.member_id,
        row.member_name,
        ...(showEmail ? [row.member_email] : []),
        row.course_id,
        row.course_name
      ])
      const filename =
        query.from === undefined && query.to === undefined
          ? 'orders.csv'
          : `orders_${query.from ?? 'all'}_${query.to ?? 'all'}.csv`
      return c.body(toCsv([header, ...body]), 200, csvHeaders(filename))
    }

    if (!permissions.has('reports.revenue')) throw forbidden('匯出營收統計還需要看營收統計的權限')
    const timeGroup: TimeGroup = query.groupBy === 'month' ? 'month' : 'day'
    const report = await readRevenue(c.env.DB, query.from, query.to, timeGroup)
    const filename = `revenue_${query.groupBy}_${query.from}_${query.to}.csv`

    if (query.groupBy === 'course') {
      const csv = toCsv([
        ['課程 ID', '課程名稱', '營收', '已付款訂單數'],
        ...report.byCourse.map((row) => [row.courseId, row.courseName, row.revenue, row.paidCount]),
        ['合計', null, report.total.revenue, report.total.paidCount]
      ])
      return c.body(csv, 200, csvHeaders(filename))
    }
    const csv = toCsv([
      ['期間', '營收', '已付款訂單數'],
      ...report.series.map((row) => [row.period, row.revenue, row.paidCount]),
      ['合計', report.total.revenue, report.total.paidCount]
    ])
    return c.body(csv, 200, csvHeaders(filename))
  })
)

export default app
