import { badRequest, notFound } from '../lib/errors.ts'
import { factory } from '../lib/factory.ts'
import { PAGE_SIZE, offsetOf, paginated, parsePage } from '../lib/pagination.ts'
import type { Permission } from '../lib/permissions.ts'
import { requireAuth, requirePermission } from '../middleware/auth.ts'

type CourseRow = { id: number; name: string; price: number; is_published: number }

const COLUMNS = 'id, name, price, is_published'

// 沒有權限看價格的人，回應裡直接沒有 price。
const toCourse = (row: CourseRow, permissions: Set<Permission>) => ({
  id: row.id,
  name: row.name,
  ...(permissions.has('courses.price') ? { price: row.price } : {}),
  isPublished: row.is_published === 1
})

// 新增與編輯共用同一組欄位規則。
const parseCourse = (value: unknown) => {
  const { name, price, isPublished } = (value ?? {}) as Record<string, unknown>

  if (typeof name !== 'string') throw badRequest('name 必填，且必須是字串')
  const trimmed = name.trim()
  // 用展開計算字數，中文字與 emoji 都算一個字。
  const length = [...trimmed].length
  if (length < 1 || length > 50) throw badRequest('name 必須是 1 到 50 個字')

  if (typeof price !== 'number' || !Number.isInteger(price) || price < 0) {
    throw badRequest('price 必須是 0 以上的整數')
  }
  if (typeof isPublished !== 'boolean') throw badRequest('isPublished 必填，且必須是布林值')

  return { name: trimmed, price, isPublished }
}

const app = factory.createApp()

app.use(requireAuth)

app.get(
  '/',
  requirePermission('courses.view'),
  factory.defineHandler({ query: (value) => ({ page: parsePage(value.page) }) })(async (c, { query }) => {
    const [rows, count] = await Promise.all([
      c.env.DB.prepare(`SELECT ${COLUMNS} FROM courses ORDER BY id DESC LIMIT ? OFFSET ?`)
        .bind(PAGE_SIZE, offsetOf(query.page))
        .all<CourseRow>(),
      c.env.DB.prepare('SELECT COUNT(*) AS total FROM courses').first<{ total: number }>()
    ])
    const permissions = c.var.identity.permissions
    return paginated(
      rows.results.map((row) => toCourse(row, permissions)),
      count?.total ?? 0,
      query.page
    )
  })
)

app.post(
  '/',
  requirePermission('courses.write'),
  factory.defineHandler({ json: parseCourse })(async (c, { json }) => {
    const row = await c.env.DB.prepare(
      `INSERT INTO courses (name, price, is_published) VALUES (?, ?, ?) RETURNING ${COLUMNS}`
    )
      .bind(json.name, json.price, json.isPublished ? 1 : 0)
      .first<CourseRow>()

    c.status(201)
    return toCourse(row!, c.var.identity.permissions)
  })
)

app.put(
  '/:id',
  requirePermission('courses.write'),
  factory.defineHandler({ json: parseCourse })(async (c, { json }) => {
    const id = c.req.param('id') ?? ''
    if (!/^\d+$/.test(id)) throw notFound('找不到這門課程')

    // 只改課程本身。訂單的 amount 是下單當時的價格，不會跟著變。
    const row = await c.env.DB.prepare(
      `UPDATE courses SET name = ?, price = ?, is_published = ? WHERE id = ? RETURNING ${COLUMNS}`
    )
      .bind(json.name, json.price, json.isPublished ? 1 : 0, Number(id))
      .first<CourseRow>()
    if (!row) throw notFound('找不到這門課程')

    return toCourse(row, c.var.identity.permissions)
  })
)

export default app
