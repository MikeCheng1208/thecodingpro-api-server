import { badRequest } from './errors.ts'

// 列表固定每頁 20 筆。
export const PAGE_SIZE = 20

// 查詢參數留空（?page=）視為沒帶。
export const optional = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)

export function parsePage(value: unknown) {
  const text = optional(value)
  if (text === undefined) return 1
  if (!/^[1-9]\d*$/.test(text)) throw badRequest('page 必須是 1 以上的整數')
  return Number(text)
}

export const offsetOf = (page: number) => (page - 1) * PAGE_SIZE

export const paginated = <T>(data: T[], total: number, page: number) => ({
  data,
  total,
  page,
  pageSize: PAGE_SIZE
})
