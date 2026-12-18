// 測試用：把 Node 內建的 SQLite 包成 D1 的介面，讓 app 的 SQL 真的跑在 SQLite 上。
// 只實作 app 用到的部分：prepare / bind / first / all / run / batch。
import { DatabaseSync } from 'node:sqlite'

type Value = string | number | null

class Statement {
  #db: DatabaseSync
  #sql: string
  #params: Value[]

  constructor(db: DatabaseSync, sql: string, params: Value[] = []) {
    this.#db = db
    this.#sql = sql
    this.#params = params
  }

  bind(...params: Value[]) {
    return new Statement(this.#db, this.#sql, params)
  }

  async first<T>(): Promise<T | null> {
    const row = this.#db.prepare(this.#sql).get(...this.#params)
    return (row as T | undefined) ?? null
  }

  async all<T>() {
    const results = this.#db.prepare(this.#sql).all(...this.#params) as T[]
    return { success: true, results, meta: {} }
  }

  async run() {
    const { changes, lastInsertRowid } = this.#db.prepare(this.#sql).run(...this.#params)
    return {
      success: true,
      results: [],
      meta: { changes: Number(changes), last_row_id: Number(lastInsertRowid) }
    }
  }
}

export function createD1() {
  const sqlite = new DatabaseSync(':memory:')
  return {
    prepare: (sql: string) => new Statement(sqlite, sql),
    async batch(statements: Statement[]) {
      sqlite.exec('BEGIN')
      try {
        const results = []
        for (const statement of statements) results.push(await statement.all())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    }
  }
}
