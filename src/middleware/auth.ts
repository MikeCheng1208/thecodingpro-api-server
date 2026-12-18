import { verify } from 'hono/jwt'
import { forbidden, unauthorized } from '../lib/errors.ts'
import { factory } from '../lib/factory.ts'
import { identityOfToken } from '../lib/identity.ts'
import type { Permission } from '../lib/permissions.ts'

// 除了登入以外的 API 都要帶 Authorization: Bearer <token>。
// 通過後 c.var.identity 就是這次請求的身分與權限。
export const requireAuth = factory.defineMiddleware(async (c, next) => {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '')
  if (!match) throw unauthorized('請先登入')

  let payload
  try {
    // verify 會一併檢查簽章與 exp。
    payload = await verify(match[1], c.env.JWT_SECRET, 'HS256')
  } catch {
    throw unauthorized('登入已失效，請重新登入')
  }

  const identity = await identityOfToken(c.env, payload)
  if (!identity) throw unauthorized('登入已失效，請重新登入')
  c.set('identity', identity)
  await next()
})

// 要放在 requireAuth 之後。
export const requirePermission = (permission: Permission) =>
  factory.defineMiddleware(async (c, next) => {
    if (!c.var.identity.permissions.has(permission)) throw forbidden('你沒有這個操作的權限')
    await next()
  })

// 管理等級與管理員只有擁有者能做。
export const requireOwner = factory.defineMiddleware(async (c, next) => {
  if (c.var.identity.role !== 'owner') throw forbidden('只有擁有者可以做這個操作')
  await next()
})
