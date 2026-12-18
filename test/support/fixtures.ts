// 測試共用：建表，並直接寫入已知的資料列。
import { schemaStatements } from '../../src/db/schema.ts'
import type { TestEnv } from './app.ts'

export async function createTables(env: TestEnv) {
  await env.DB.batch(schemaStatements.map((sql) => env.DB.prepare(sql)))
}

type Course = { id?: number; name: string; price: number; isPublished?: boolean }

export async function insertCourse(env: TestEnv, course: Course) {
  await env.DB.prepare('INSERT INTO courses (id, name, price, is_published) VALUES (?, ?, ?, ?)')
    .bind(course.id ?? null, course.name, course.price, course.isPublished === false ? 0 : 1)
    .run()
}

type Member = { id: number; name: string; email: string; createdAt: string }

export async function insertMember(env: TestEnv, member: Member) {
  await env.DB.prepare('INSERT INTO members (id, name, email, created_at) VALUES (?, ?, ?, ?)')
    .bind(member.id, member.name, member.email, member.createdAt)
    .run()
}

type Order = {
  id: number
  orderNo: string
  memberId: number
  courseId: number
  amount: number
  status: 'pending' | 'paid' | 'cancelled'
  createdAt: string
  paidAt?: string | null
}

export async function insertOrder(env: TestEnv, order: Order) {
  await env.DB.prepare(
    `INSERT INTO orders (id, order_no, member_id, course_id, amount, status, created_at, paid_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      order.id,
      order.orderNo,
      order.memberId,
      order.courseId,
      order.amount,
      order.status,
      order.createdAt,
      order.paidAt ?? null
    )
    .run()
}
