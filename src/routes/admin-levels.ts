import { ApiError, badRequest, notFound } from '../lib/errors.ts'
import { factory } from '../lib/factory.ts'
import { parsePermissions, permissionsFromColumn } from '../lib/permissions.ts'
import { toIso } from '../lib/time.ts'
import { requireAuth, requireOwner } from '../middleware/auth.ts'

type LevelRow = {
  id: number
  name: string
  description: string
  permissions: string | null
  admin_count: number
}

const SELECT = `SELECT l.id, l.name, l.description,
    (SELECT group_concat(p.permission) FROM admin_level_permissions p WHERE p.level_id = l.id) AS permissions,
    (SELECT COUNT(*) FROM admins a WHERE a.level_id = l.id) AS admin_count
  FROM admin_levels l`

const toLevel = (row: LevelRow) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  permissions: permissionsFromColumn(row.permissions),
  adminCount: row.admin_count
})

const nameTaken = () => new ApiError(409, 'LEVEL_NAME_TAKEN', '已經有同名的等級')
const levelNotFound = () => notFound('找不到這個等級')

// 新增與修改共用同一組欄位規則。
const parseLevel = (value: unknown) => {
  const { name, description, permissions } = (value ?? {}) as Record<string, unknown>

  if (typeof name !== 'string') throw badRequest('name 必填，且必須是字串')
  const trimmed = name.trim()
  const length = [...trimmed].length
  if (length < 1 || length > 30) throw badRequest('name 必須是 1 到 30 個字')

  if (description !== undefined && typeof description !== 'string') throw badRequest('description 必須是字串')
  if ([...(description ?? '')].length > 200) throw badRequest('description 最多 200 個字')

  return { name: trimmed, description: description ?? '', permissions: parsePermissions(permissions) }
}

const parseId = (value: string | undefined) => {
  if (!/^\d+$/.test(value ?? '')) throw levelNotFound()
  return Number(value)
}

const findLevel = (db: D1Database, id: number) => db.prepare(`${SELECT} WHERE l.id = ?`).bind(id).first<LevelRow>()

// 兩個請求同時搶同一個名稱時，會撞到資料表的 UNIQUE 限制。
const isUniqueViolation = (error: unknown) => error instanceof Error && /UNIQUE/i.test(error.message)

const app = factory.createApp()

app.use(requireAuth, requireOwner)

app.get(
  '/',
  factory.defineHandler(async (c) => {
    const rows = await c.env.DB.prepare(`${SELECT} ORDER BY l.id`).all<LevelRow>()
    return { data: rows.results.map(toLevel) }
  })
)

app.post(
  '/',
  factory.defineHandler({ json: parseLevel })(async (c, { json }) => {
    const db = c.env.DB
    const existing = await db.prepare('SELECT id FROM admin_levels WHERE name = ?').bind(json.name).first()
    if (existing) throw nameTaken()

    // 等級與它的權限放在同一批，不會出現建了等級卻沒寫到權限的情況。
    try {
      await db.batch([
        db
          .prepare('INSERT INTO admin_levels (name, description, created_at) VALUES (?, ?, ?)')
          .bind(json.name, json.description, toIso(new Date())),
        ...json.permissions.map((permission) =>
          db
            .prepare(
              `INSERT INTO admin_level_permissions (level_id, permission)
               SELECT id, ? FROM admin_levels WHERE name = ?`
            )
            .bind(permission, json.name)
        )
      ])
    } catch (error) {
      if (isUniqueViolation(error)) throw nameTaken()
      throw error
    }

    const row = await db.prepare(`${SELECT} WHERE l.name = ?`).bind(json.name).first<LevelRow>()
    c.status(201)
    return toLevel(row!)
  })
)

app.put(
  '/:id',
  factory.defineHandler({ json: parseLevel })(async (c, { json }) => {
    const db = c.env.DB
    const id = parseId(c.req.param('id'))
    if (!(await findLevel(db, id))) throw levelNotFound()

    const sameName = await db
      .prepare('SELECT id FROM admin_levels WHERE name = ? AND id != ?')
      .bind(json.name, id)
      .first()
    if (sameName) throw nameTaken()

    // 權限整份取代：先清掉舊的再寫新的。
    try {
      await db.batch([
        db.prepare('UPDATE admin_levels SET name = ?, description = ? WHERE id = ?').bind(json.name, json.description, id),
        db.prepare('DELETE FROM admin_level_permissions WHERE level_id = ?').bind(id),
        ...json.permissions.map((permission) =>
          db.prepare('INSERT INTO admin_level_permissions (level_id, permission) VALUES (?, ?)').bind(id, permission)
        )
      ])
    } catch (error) {
      if (isUniqueViolation(error)) throw nameTaken()
      throw error
    }

    return toLevel((await findLevel(db, id))!)
  })
)

app.delete(
  '/:id',
  factory.defineHandler(async (c) => {
    const db = c.env.DB
    const id = parseId(c.req.param('id'))
    const level = await findLevel(db, id)
    if (!level) throw levelNotFound()
    if (level.admin_count > 0) {
      throw new ApiError(409, 'LEVEL_IN_USE', '還有管理員在用這個等級，請先把他們換到別的等級或拔除')
    }

    // 「沒有人在用」也寫進 WHERE：檢查完到刪除之間剛好有人被指派進來時，就不會刪到。
    const [, removed] = await db.batch([
      db
        .prepare(
          `DELETE FROM admin_level_permissions
           WHERE level_id = ? AND NOT EXISTS (SELECT 1 FROM admins WHERE level_id = ?)`
        )
        .bind(id, id),
      db
        .prepare(
          `DELETE FROM admin_levels
           WHERE id = ? AND NOT EXISTS (SELECT 1 FROM admins WHERE level_id = ?)
           RETURNING id`
        )
        .bind(id, id)
    ])
    if (removed.results.length === 0) {
      throw new ApiError(409, 'LEVEL_IN_USE', '還有管理員在用這個等級，請先把他們換到別的等級或拔除')
    }
    return c.body(null, 204)
  })
)

export default app
