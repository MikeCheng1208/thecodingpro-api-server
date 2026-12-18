import { badRequest } from './errors.ts'

// 權限項目寫死在這裡，不存資料庫。擁有者只能決定每個等級勾哪些。
export type Permission =
  | 'orders.view'
  | 'orders.amount'
  | 'orders.summary'
  | 'orders.update'
  | 'members.view'
  | 'members.email'
  | 'members.spending'
  | 'members.write'
  | 'courses.view'
  | 'courses.price'
  | 'courses.write'
  | 'reports.revenue'
  | 'reports.export'

type PermissionItem = {
  code: Permission
  group: string
  label: string
  // 全部都要先勾。
  requires: Permission[]
  // 至少要勾其中一個。
  requiresAny: Permission[]
}

// 陣列的順序就是 API 回傳權限時的順序。
export const PERMISSIONS: PermissionItem[] = [
  { code: 'orders.view', group: '訂單', label: '看訂單列表', requires: [], requiresAny: [] },
  { code: 'orders.amount', group: '訂單', label: '看訂單金額', requires: ['orders.view'], requiresAny: [] },
  // 故意不需要 orders.view：只看統計、不看明細的人也要能用。
  { code: 'orders.summary', group: '訂單', label: '看統計卡片', requires: [], requiresAny: [] },
  { code: 'orders.update', group: '訂單', label: '改訂單狀態', requires: ['orders.view'], requiresAny: [] },
  { code: 'members.view', group: '會員', label: '看會員列表', requires: [], requiresAny: [] },
  // 會員列表與訂單上的會員都會出現 Email，所以兩邊有一個看得到就能勾。
  {
    code: 'members.email',
    group: '會員',
    label: '看會員 Email',
    requires: [],
    requiresAny: ['orders.view', 'members.view']
  },
  { code: 'members.spending', group: '會員', label: '看會員累計消費', requires: ['members.view'], requiresAny: [] },
  // 新增要填 Email、刪除前要認得是哪位會員，所以要先看得到列表與 Email。
  {
    code: 'members.write',
    group: '會員',
    label: '新增與刪除會員',
    requires: ['members.view', 'members.email'],
    requiresAny: []
  },
  { code: 'courses.view', group: '課程', label: '看課程列表', requires: [], requiresAny: [] },
  { code: 'courses.price', group: '課程', label: '看課程價格', requires: ['courses.view'], requiresAny: [] },
  // 新增與編輯都要填價格，看不到價格就沒辦法編輯。
  {
    code: 'courses.write',
    group: '課程',
    label: '新增與編輯課程',
    requires: ['courses.view', 'courses.price'],
    requiresAny: []
  },
  // 營收統計只有加總，不含訂單明細，所以不需要先能看訂單。
  { code: 'reports.revenue', group: '報表', label: '看營收統計', requires: [], requiresAny: [] },
  // 匯出訂單明細還要有 orders.view，匯出營收統計還要有 reports.revenue；兩種至少能匯出一種才有意義。
  {
    code: 'reports.export',
    group: '報表',
    label: '匯出報表',
    requires: [],
    requiresAny: ['orders.view', 'reports.revenue']
  }
]

export const ALL_PERMISSIONS = PERMISSIONS.map((item) => item.code)

const KNOWN = new Set<string>(ALL_PERMISSIONS)
const labelOf = (code: Permission) => PERMISSIONS.find((item) => item.code === code)!.label

export const isPermission = (value: unknown): value is Permission => typeof value === 'string' && KNOWN.has(value)

// 依固定順序排好，順便去掉重複與不認得的代碼。
export function sortPermissions(codes: Iterable<string>) {
  const chosen = new Set(codes)
  return ALL_PERMISSIONS.filter((code) => chosen.has(code))
}

// 資料庫用 group_concat 把一個等級的權限串成一個字串。
export const permissionsFromColumn = (value: string | null) => sortPermissions((value ?? '').split(','))

export function parsePermissions(value: unknown) {
  if (!Array.isArray(value)) throw badRequest('permissions 必填，且必須是陣列')
  for (const code of value) {
    if (!isPermission(code)) throw badRequest(`permissions 有不認得的項目：${String(code)}`)
  }

  const chosen = new Set<Permission>(value)
  for (const item of PERMISSIONS) {
    if (!chosen.has(item.code)) continue
    const missing = item.requires.find((code) => !chosen.has(code))
    if (missing) throw badRequest(`勾選「${item.label}」之前要先勾選「${labelOf(missing)}」`)
    if (item.requiresAny.length > 0 && !item.requiresAny.some((code) => chosen.has(code))) {
      const options = item.requiresAny.map((code) => `「${labelOf(code)}」`).join('或')
      throw badRequest(`勾選「${item.label}」之前要先勾選${options}`)
    }
  }
  return sortPermissions(chosen)
}
