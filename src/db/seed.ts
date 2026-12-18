import type { Permission } from '../lib/permissions.ts'
import { toIso } from '../lib/time.ts'

// 假資料：會員 50 筆、課程 8 門、訂單 200 筆，時間分散在 now 往前 90 天內。
// 亂數用固定種子，每次產生的人名、課程、訂單分布都一樣，只有時間會跟著 now 平移。

const MEMBER_COUNT = 50
const ORDER_COUNT = 200
const DAY = 24 * 60 * 60 * 1000
const MINUTE = 60 * 1000

const COURSES = [
  { name: 'JavaScript 入門', price: 1200, isPublished: true },
  { name: 'TypeScript 實戰', price: 3200, isPublished: true },
  { name: 'React 前端開發', price: 4800, isPublished: true },
  { name: 'Node.js 後端開發', price: 4200, isPublished: true },
  { name: 'Hono 與 Cloudflare Workers', price: 2800, isPublished: true },
  { name: 'SQL 資料庫設計', price: 2400, isPublished: true },
  { name: 'Git 與團隊協作', price: 800, isPublished: false },
  { name: 'AI 輔助程式開發', price: 3600, isPublished: false }
]

const SURNAMES = ['陳', '林', '黃', '張', '李', '王', '吳', '劉', '蔡', '楊']
const GIVEN_NAMES = ['怡君', '志明', '雅婷', '家豪', '淑芬', '俊傑', '佩珊', '建宏', '欣怡', '承翰', '詩涵', '冠宇', '宜蓁']

// mulberry32：小而夠用的固定種子亂數。
function createRandom(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 全新資料庫附的四個範例等級，擁有者之後可以自己改或刪。
export const SAMPLE_LEVELS: { id: number; name: string; description: string; permissions: Permission[] }[] = [
  {
    id: 1,
    name: '客服',
    description: '查訂單與會員、處理付款狀態',
    permissions: ['orders.view', 'orders.amount', 'orders.update', 'members.view', 'members.email', 'members.spending']
  },
  {
    id: 2,
    name: '講師',
    description: '管理課程，看得到誰買了課，看不到金額與 Email',
    permissions: ['orders.view', 'courses.view', 'courses.price', 'courses.write']
  },
  {
    id: 3,
    name: '財務',
    description: '看訂單金額與統計，看不到會員 Email',
    permissions: ['orders.view', 'orders.amount', 'orders.summary']
  },
  { id: 4, name: '觀察者', description: '只看統計數字', permissions: ['orders.summary'] }
]

export type SeedData = ReturnType<typeof buildSeed>

export function buildSeed(now: Date) {
  const random = createRandom(20261217)
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]
  const nowTime = now.getTime()

  const courses = COURSES.map((course, index) => ({ id: index + 1, ...course }))

  // 會員在 90 天前到 1 天前之間加入，留至少一天讓他有時間下單。
  const members = Array.from({ length: MEMBER_COUNT }, (_, index) => {
    const id = index + 1
    const joinedAt = nowTime - DAY - Math.floor(random() * 89 * DAY)
    return {
      id,
      name: SURNAMES[index % SURNAMES.length] + pick(GIVEN_NAMES),
      email: `member${String(id).padStart(2, '0')}@example.com`,
      joinedAt
    }
  })

  // 訂單時間落在該會員加入之後，依時間排序後才編 id 與訂單編號。
  const drafts = Array.from({ length: ORDER_COUNT }, () => {
    const member = pick(members)
    const course = pick(courses)
    const createdAt = member.joinedAt + Math.floor(random() * (nowTime - member.joinedAt))
    // 大約七成已付款、兩成未付款、一成已取消。
    const roll = random()
    const status = roll < 0.7 ? 'paid' : roll < 0.9 ? 'pending' : 'cancelled'
    const paidAt = status === 'paid' ? Math.min(nowTime, createdAt + MINUTE + Math.floor(random() * 30 * MINUTE)) : null
    return { memberId: member.id, courseId: course.id, amount: course.price, status, createdAt, paidAt }
  }).sort((a, b) => a.createdAt - b.createdAt)

  const sequenceOfDay = new Map<string, number>()
  const orders = drafts.map((draft, index) => {
    const createdAt = toIso(new Date(draft.createdAt))
    const day = createdAt.slice(0, 10).replaceAll('-', '')
    const sequence = (sequenceOfDay.get(day) ?? 0) + 1
    sequenceOfDay.set(day, sequence)
    return {
      id: index + 1,
      orderNo: `ORD${day}${String(sequence).padStart(3, '0')}`,
      memberId: draft.memberId,
      courseId: draft.courseId,
      amount: draft.amount,
      status: draft.status,
      createdAt,
      paidAt: draft.paidAt === null ? null : toIso(new Date(draft.paidAt))
    }
  })

  return {
    courses,
    members: members.map(({ joinedAt, ...member }) => ({ ...member, createdAt: toIso(new Date(joinedAt)) })),
    orders
  }
}
