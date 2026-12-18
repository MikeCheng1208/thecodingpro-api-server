import { badRequest } from './errors.ts'
import { optional } from './pagination.ts'

// 報表的日期一律是台灣時間（UTC+8，沒有日光節約）的 YYYY-MM-DD。資料庫存的是 UTC。
export const TIMEZONE = 'Asia/Taipei'
const OFFSET_MS = 8 * 3600 * 1000
const DAY_MS = 86400 * 1000

const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const startMs = (date: string) => Date.parse(`${date}T00:00:00Z`)

export const taipeiToday = () => toDate(Date.now() + OFFSET_MS)
export const addDays = (date: string, days: number) => toDate(startMs(date) + days * DAY_MS)
// 頭尾兩天都算。
export const dayCount = (from: string, to: string) => (startMs(to) - startMs(from)) / DAY_MS + 1

// 台灣時間某一天 00:00 對應的 UTC 時間，格式跟資料庫一樣，可以直接用字串比大小。
export const utcStartOf = (date: string) => new Date(startMs(date) - OFFSET_MS).toISOString().replace(/\.\d{3}Z$/, 'Z')

// 資料庫的 UTC 時間轉成台灣時間的「YYYY-MM-DD HH:MM:SS」，給報表看。
export const toTaipeiText = (iso: string) => new Date(Date.parse(iso) + OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ')

export function parseDate(value: unknown, field: string) {
  const text = optional(value)
  if (text === undefined) return undefined
  // 用往返轉換擋掉 2026-02-30 這種不存在的日期。
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(startMs(text)) || toDate(startMs(text)) !== text) {
    throw badRequest(`${field} 必須是 YYYY-MM-DD 格式的日期`)
  }
  return text
}

export function assertOrder(from: string | undefined, to: string | undefined) {
  if (from !== undefined && to !== undefined && from > to) throw badRequest('from 不能比 to 晚')
}

// 每一天或每一個月都列出來，沒有營收的期間也要有一列。
export function periodsBetween(from: string, to: string, groupBy: 'day' | 'month') {
  const periods: string[] = []
  if (groupBy === 'day') {
    for (let date = from; date <= to; date = addDays(date, 1)) periods.push(date)
    return periods
  }
  let [year, month] = from.split('-').map(Number)
  const last = to.slice(0, 7)
  for (;;) {
    const period = `${year}-${String(month).padStart(2, '0')}`
    periods.push(period)
    if (period >= last) return periods
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
}
