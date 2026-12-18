import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [cloudflare()],
  server: {
    // 關掉 Vite 內建的 CORS，交給 src/middleware/cors.ts 處理，
    // 本地開發才會跟部署後的行為一致。
    cors: false
  },
  build: {
    minify: true
  }
})
