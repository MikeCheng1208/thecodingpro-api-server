import { HTTPException } from 'hono/http-exception'
import { prepareDatabase } from './db/setup.ts'
import { ApiError, errorBody } from './lib/errors.ts'
import { factory } from './lib/factory.ts'
import { apiCors } from './middleware/cors.ts'
import adminLevels from './routes/admin-levels.ts'
import admins from './routes/admins.ts'
import auth from './routes/auth.ts'
import courses from './routes/courses.ts'
import members from './routes/members.ts'
import orders from './routes/orders.ts'
import permissions from './routes/permissions.ts'
import reports from './routes/reports.ts'

const app = factory.createApp()

app.get('/', (c) => {
  return c.text('Hello Hono!')
})

// 要放在所有 /api 路由之前，預檢請求（OPTIONS）才不會被擋在登入驗證外面。
app.use('/api/*', apiCors)

// 第一次用到資料庫時建表並灌入假資料。登入也要查管理員，所以放在所有 /api 路由之前。
app.use('/api/*', prepareDatabase)
app.route('/api/auth', auth)
app.route('/api/courses', courses)
app.route('/api/members', members)
app.route('/api/orders', orders)
app.route('/api/reports', reports)
// 以下三組只有擁有者能用。
app.route('/api/permissions', permissions)
app.route('/api/admin-levels', adminLevels)
app.route('/api/admins', admins)

app.notFound((c) => c.json(errorBody('NOT_FOUND', '找不到這個路徑'), 404))

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json(errorBody(err.code, err.message), err.status)
  }
  // Hono 自己丟的 400，例如請求內容不是合法 JSON。
  if (err instanceof HTTPException && err.status === 400) {
    return c.json(errorBody('VALIDATION_ERROR', '請求格式錯誤'), 400)
  }
  console.error(err)
  return c.json(errorBody('INTERNAL_ERROR', '伺服器發生錯誤'), 500)
})

export default app
