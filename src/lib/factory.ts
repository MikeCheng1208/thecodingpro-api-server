import { createFactory } from 'hono/factory'
import type { Permission } from './permissions.ts'

// 這次請求是誰發的。擁有者是環境變數那組帳號，擁有全部權限；
// 管理員是被指派的會員，權限來自他的等級。
export type Identity =
  | { role: 'owner'; name: string; level: null; permissions: Set<Permission> }
  | {
      role: 'admin'
      memberId: number
      name: string
      level: { id: number; name: string }
      permissions: Set<Permission>
    }

export type AppEnv = { Bindings: Env; Variables: { identity: Identity } }

// 各路由檔共用，讓 handler 的 c.env 與 c.var 有型別。
export const factory = createFactory<AppEnv>()
