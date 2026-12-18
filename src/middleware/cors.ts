import { cors } from 'hono/cors'
import { factory } from '../lib/factory.ts'

// CORS_ORIGIN 是 '*'（任何來源）或用逗號分隔的來源清單，
// 例如 'https://admin.example.com, http://localhost:3000'。
function allowedOrigins(value: string): string | string[] {
  const origins = value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '')
  return origins.length === 0 || origins.includes('*') ? '*' : origins
}

// 讓不同來源的前端可以呼叫 API。
// 登入狀態靠 Authorization 標頭，不用 cookie，所以不開 credentials。
export const apiCors = factory.defineMiddleware((c, next) => {
  const handler = cors({
    origin: allowedOrigins(c.env.CORS_ORIGIN),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    // 匯出報表的下載檔名放在這個標頭，不公開的話跨來源的前端讀不到。
    exposeHeaders: ['Content-Disposition'],
    // 預檢結果讓瀏覽器快取一天，不用每次請求都多問一次。
    maxAge: 86400
  })
  return handler(c, next)
})
