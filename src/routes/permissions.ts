import { factory } from '../lib/factory.ts'
import { PERMISSIONS } from '../lib/permissions.ts'
import { requireAuth, requireOwner } from '../middleware/auth.ts'

const app = factory.createApp()

app.use(requireAuth, requireOwner)

// 全部的權限項目，給設定等級的畫面畫勾選框。
app.get(
  '/',
  factory.defineHandler(() => ({ data: PERMISSIONS }))
)

export default app
