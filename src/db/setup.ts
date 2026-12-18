import { factory } from '../lib/factory.ts'
import { schemaStatements } from './schema.ts'
import { toIso } from '../lib/time.ts'
import { SAMPLE_LEVELS, buildSeed } from './seed.ts'

// D1 一個查詢最多 100 個參數，所以多筆 INSERT 要分批。
const MAX_PARAMS = 100

type Value = string | number | null

function insertStatements(db: D1Database, table: string, columns: string[], rows: Value[][]) {
  const rowsPerStatement = Math.floor(MAX_PARAMS / columns.length)
  const placeholder = `(${columns.map(() => '?').join(', ')})`
  const statements: D1PreparedStatement[] = []
  for (let start = 0; start < rows.length; start += rowsPerStatement) {
    const chunk = rows.slice(start, start + rowsPerStatement)
    statements.push(
      // OR IGNORE：萬一兩個請求同時灌資料，第二次會被主鍵擋掉，不會重複。
      db
        .prepare(
          `INSERT OR IGNORE INTO ${table} (${columns.join(', ')}) VALUES ${chunk.map(() => placeholder).join(', ')}`
        )
        .bind(...chunk.flat())
    )
  }
  return statements
}

async function setUp(db: D1Database) {
  await db.batch(schemaStatements.map((sql) => db.prepare(sql)))

  // 三張表都是空的才灌假資料；只要有任何資料就不動它。
  const existing = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM members) + (SELECT COUNT(*) FROM courses)
            + (SELECT COUNT(*) FROM orders) AS total`
    )
    .first<{ total: number }>()
  if (existing && existing.total > 0) return

  const now = new Date()
  const seed = buildSeed(now)
  await db.batch([
    ...insertStatements(
      db,
      'members',
      ['id', 'name', 'email', 'created_at'],
      seed.members.map((member) => [member.id, member.name, member.email, member.createdAt])
    ),
    ...insertStatements(
      db,
      'courses',
      ['id', 'name', 'price', 'is_published'],
      seed.courses.map((course) => [course.id, course.name, course.price, course.isPublished ? 1 : 0])
    ),
    ...insertStatements(
      db,
      'orders',
      ['id', 'order_no', 'member_id', 'course_id', 'amount', 'status', 'created_at', 'paid_at'],
      seed.orders.map((order) => [
        order.id,
        order.orderNo,
        order.memberId,
        order.courseId,
        order.amount,
        order.status,
        order.createdAt,
        order.paidAt
      ])
    ),
    // 範例等級只跟著假資料一起建；已經有資料的資料庫不會多出等級。
    ...insertStatements(
      db,
      'admin_levels',
      ['id', 'name', 'description', 'created_at'],
      SAMPLE_LEVELS.map((level) => [level.id, level.name, level.description, toIso(now)])
    ),
    ...insertStatements(
      db,
      'admin_level_permissions',
      ['level_id', 'permission'],
      SAMPLE_LEVELS.flatMap((level) => level.permissions.map((permission) => [level.id, permission]))
    )
  ])
}

// 每個資料庫只準備一次，之後的請求直接沿用同一個結果。
const prepared = new WeakMap<D1Database, Promise<void>>()

export const prepareDatabase = factory.defineMiddleware(async (c, next) => {
  const db = c.env.DB
  let ready = prepared.get(db)
  if (!ready) {
    ready = setUp(db)
    prepared.set(db, ready)
    // 失敗就清掉，下一個請求可以重試。
    ready.catch(() => prepared.delete(db))
  }
  await ready
  await next()
})
