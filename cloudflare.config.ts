import { bindings, defineConfig } from 'cf/config'
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' }

export default defineConfig({
  worker: {
    name: 'thecodingpro-api-server',
    compatibilityDate: '2026-12-10',
    entrypoint,
    env: {
      // 會員、課程、訂單三張表。第一次收到 /api 請求時自動建表並灌入假資料。
      DB: bindings.d1(),
      // 管理者帳號。密碼與簽 token 用的金鑰是 secret，本地值放在 .dev.vars。
      ADMIN_EMAIL: bindings.text('admin@example.com'),
      ADMIN_NAME: bindings.text('Admin'),
      ADMIN_PASSWORD: bindings.secret(),
      JWT_SECRET: bindings.secret(),
      // 允許呼叫 API 的前端來源。'*' 是任何來源；要限制就改成來源清單，
      // 用逗號分隔，例如 'https://admin.example.com, http://localhost:3000'。
      CORS_ORIGIN: bindings.text('https://thecodingpro-dashboard.1208966.workers.dev'),
    }
  }
})
