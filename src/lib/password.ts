import { timingSafeEqual } from 'hono/utils/buffer'
import { badRequest } from './errors.ts'

// 密碼用 PBKDF2-SHA256 加鹽雜湊後才存。100,000 次是 Cloudflare Workers 允許的上限。
const ALGORITHM = 'pbkdf2-sha256'
const ITERATIONS = 100_000

const encoder = new TextEncoder()
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
  return toBase64(new Uint8Array(bits))
}

// 存成「演算法$次數$鹽$雜湊值」，之後要調整次數時舊密碼還驗得了。
export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return [ALGORITHM, ITERATIONS, toBase64(salt), await derive(password, salt, ITERATIONS)].join('$')
}

export async function verifyPassword(password: string, stored: string) {
  const [algorithm, iterations, salt, expected] = stored.split('$')
  if (algorithm !== ALGORITHM || !salt || !expected) return false
  const actual = await derive(password, fromBase64(salt), Number(iterations))
  return timingSafeEqual(actual, expected)
}

// 放進 token 的隨機字串。換一把，之前簽的 token 就全部失效。
export const newTokenKey = () => toBase64(crypto.getRandomValues(new Uint8Array(16)))

export function parsePassword(value: unknown, field: string) {
  if (typeof value !== 'string') throw badRequest(`${field} 必填，且必須是字串`)
  if (value.length < 8 || value.length > 72) throw badRequest(`${field} 必須是 8 到 72 個字元`)
  return value
}
