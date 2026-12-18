// 會員、課程、訂單三張表，一筆訂單只買一門課；另外三張表記管理員等級、等級的權限與管理員。
// 時間一律存 ISO 8601 字串（UTC），字串排序就等於時間排序。
export const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS courses (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    price INTEGER NOT NULL,
    is_published INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY,
    order_no TEXT NOT NULL UNIQUE,
    member_id INTEGER NOT NULL REFERENCES members (id),
    course_id INTEGER NOT NULL REFERENCES courses (id),
    amount INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled')),
    created_at TEXT NOT NULL,
    paid_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS orders_member_id ON orders (member_id)`,
  `CREATE INDEX IF NOT EXISTS orders_created_at ON orders (created_at)`,
  `CREATE TABLE IF NOT EXISTS admin_levels (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  // 等級勾了哪些權限，一個權限一列。代碼定義在 src/lib/permissions.ts。
  `CREATE TABLE IF NOT EXISTS admin_level_permissions (
    level_id INTEGER NOT NULL REFERENCES admin_levels (id) ON DELETE CASCADE,
    permission TEXT NOT NULL,
    PRIMARY KEY (level_id, permission)
  )`,
  // 哪些會員是管理員。拔除就是刪掉這一列，會員本身留著。
  // token_key 會放進登入 token，換一把之前簽的 token 就失效。
  `CREATE TABLE IF NOT EXISTS admins (
    member_id INTEGER PRIMARY KEY REFERENCES members (id),
    level_id INTEGER NOT NULL REFERENCES admin_levels (id),
    password_hash TEXT NOT NULL,
    token_key TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS admins_level_id ON admins (level_id)`
]
