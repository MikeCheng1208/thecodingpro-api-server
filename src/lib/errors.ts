import type { ContentfulStatusCode } from 'hono/utils/http-status'

// API 的錯誤一律丟 ApiError，由 index.ts 的 onError 轉成 { error: { code, message } }。
export class ApiError extends Error {
  status: ContentfulStatusCode
  code: string

  constructor(status: ContentfulStatusCode, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const badRequest = (message: string) => new ApiError(400, 'VALIDATION_ERROR', message)
export const unauthorized = (message: string) => new ApiError(401, 'UNAUTHORIZED', message)
export const forbidden = (message: string) => new ApiError(403, 'FORBIDDEN', message)
export const notFound = (message: string) => new ApiError(404, 'NOT_FOUND', message)

export const errorBody = (code: string, message: string) => ({ error: { code, message } })
