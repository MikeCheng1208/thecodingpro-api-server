# thecodingpro API Server

線上課程後台的 REST API，提供登入、訂單、會員、課程、報表，以及「管理員等級與權限」管理。建構在 [Hono](https://hono.dev) 上，部署在 Cloudflare Workers，資料存在 Cloudflare D1。

- **API 文件（Notion）**：[thecodingpro API 文件](https://app.notion.com/p/439eaeb84da8801381a4fba9cc4ea3d2)，每支 API 都有請求、回應、錯誤代碼與範例
- **原始碼（GitHub）**：[MikeOnlineCourse/thecodingpro-api-server](https://github.com/MikeOnlineCourse/thecodingpro-api-server)

## 功能

- **登入與身分**：JWT（HS256），有效 7 天。前端用登入回傳的權限清單決定要顯示哪些頁面與欄位。
- **訂單**：列表（搜尋、篩選、分頁）與統計，修改付款狀態。
- **會員**：列表、新增會員、刪除會員（連同他的訂單一起刪）。
- **課程**：列表、新增與編輯。
- **報表**：營收統計（依天或依月的走勢、各課程排行），匯出訂單明細或營收統計的 CSV。
- **管理員等級與權限**：擁有者可以把會員指派成管理員，再用「等級」決定每位管理員能呼叫哪些 API、看得到哪些欄位。

## 技術

| 項目 | 選擇 |
| --- | --- |
| 框架 | Hono 5 |
| 執行環境 | Cloudflare Workers |
| 資料庫 | Cloudflare D1（SQLite） |
| 建置與部署 | Vite 與 `@cloudflare/vite-plugin`，用 `cf` CLI 部署 |
| 語言 | TypeScript |
| 測試 | Node 內建的 test runner 與 `node:sqlite` |

## 快速開始

需要 Node.js 24 以上（測試會用到內建的 `node:sqlite`）。

```bash
npm install
cp .dev.vars.example .dev.vars   # 填入本地開發用的密碼與金鑰
npm run dev                      # http://localhost:5173
```

第一次收到 `/api` 請求時會自動建表並灌入假資料，不用另外跑 migration。

確認 server 有起來，並用擁有者帳號登入：

```bash
curl http://localhost:5173/
curl -X POST http://localhost:5173/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"<.dev.vars 裡的 ADMIN_PASSWORD>"}'
```

之後的請求都帶 `Authorization: Bearer <token>`。

## 設定

設定寫在 `cloudflare.config.ts`。密碼與金鑰是 secret，本地值放在 `.dev.vars`，這個檔不會進版控。

| 名稱 | 類型 | 說明 |
| --- | --- | --- |
| `DB` | D1 | 會員、課程、訂單與管理員資料 |
| `ADMIN_EMAIL` | 文字 | 擁有者的登入 Email |
| `ADMIN_NAME` | 文字 | 擁有者顯示的名稱 |
| `ADMIN_PASSWORD` | secret | 擁有者的登入密碼 |
| `JWT_SECRET` | secret | 簽發登入 token 的金鑰，請用夠長的隨機字串，例如 `openssl rand -hex 32` |
| `CORS_ORIGIN` | 文字 | 允許呼叫 API 的前端來源，`*` 是任何來源，或用逗號分隔的來源清單 |

改了 `cloudflare.config.ts` 之後要跑 `npm run typecheck`，它會重新產生 `Env` 型別。

## API 一覽

除了登入以外都要帶 token。完整規格見 [Notion API 文件](https://app.notion.com/p/439eaeb84da8801381a4fba9cc4ea3d2)。

| 方法 | 路徑 | 用途 | 需要的權限 |
| --- | --- | --- | --- |
| POST | /api/auth/login | 登入，回傳 token、身分與權限 | 不用登入 |
| GET | /api/auth/me | 取得自己的身分與權限 | 登入者 |
| PUT | /api/auth/password | 管理員改自己的密碼 | 管理員 |
| GET | /api/orders | 訂單列表與統計 | `orders.view` |
| GET | /api/orders/summary | 只拿統計的三個數字 | `orders.summary` |
| PATCH | /api/orders/:id | 改訂單狀態 | `orders.update` |
| GET | /api/members | 會員列表 | `members.view` |
| POST | /api/members | 新增會員 | `members.write` |
| DELETE | /api/members/:id | 刪除會員，連同他的訂單 | `members.write` |
| GET | /api/courses | 課程列表 | `courses.view` |
| POST | /api/courses | 新增課程 | `courses.write` |
| PUT | /api/courses/:id | 編輯課程 | `courses.write` |
| GET | /api/reports/revenue | 營收統計（後台尚未串接） | `reports.revenue` |
| GET | /api/reports/export | 匯出 CSV（後台尚未串接） | `reports.export` |
| GET | /api/permissions | 全部權限項目 | 擁有者 |
| GET | /api/admin-levels | 等級列表 | 擁有者 |
| POST | /api/admin-levels | 新增等級 | 擁有者 |
| PUT | /api/admin-levels/:id | 修改等級與它的權限 | 擁有者 |
| DELETE | /api/admin-levels/:id | 刪除等級 | 擁有者 |
| GET | /api/admins | 管理員列表 | 擁有者 |
| POST | /api/admins | 把會員指派成管理員 | 擁有者 |
| PATCH | /api/admins/:memberId | 換等級或重設密碼 | 擁有者 |
| DELETE | /api/admins/:memberId | 拔除管理員 | 擁有者 |

> **營收統計與匯出報表**兩支 API 已實作並驗證，但後台（前端）還沒有對應的畫面。

錯誤一律回 `{ "error": { "code": "...", "message": "..." } }`，常見的有 400 `VALIDATION_ERROR`、401 `UNAUTHORIZED`、403 `FORBIDDEN`、404 `NOT_FOUND`。

## 身分與權限

- **擁有者**：`ADMIN_EMAIL` 與 `ADMIN_PASSWORD` 設定的那組帳號，擁有全部權限，不存在資料庫裡，也不能被拔除。只有擁有者能管理等級與管理員。
- **管理員**：被擁有者指派的會員，用自己的 Email 與擁有者設定的初始密碼登入。每位管理員屬於一個等級，看得到什麼由等級勾選的權限決定。
- **權限項目**：共 13 個，寫死在 `src/lib/permissions.ts`。沒有權限的 API 回 403；沒有權限看的欄位（訂單金額、會員 Email、累計消費、課程價格）在回應裡直接不出現，搜尋與匯出也不會用到那些欄位。
- **立即生效**：換等級、改等級的權限、拔除管理員，對方的下一個請求就會套用。
- **token 失效**：
  - 管理員改密碼或被重設密碼，之前簽出去的 token 會失效。
  - 擁有者改了 `ADMIN_EMAIL` 或 `ADMIN_PASSWORD`，之前簽出去的擁有者 token 會失效。
  - 換掉 `JWT_SECRET` 會讓所有人的 token 失效。

全新的資料庫會附四個範例等級：客服、講師、財務、觀察者。

## 資料

- 第一次收到 `/api` 請求時自動建表。會員、課程、訂單三張表都是空的時候，會灌入假資料：會員 50 筆、課程 8 門、訂單 200 筆，以及四個範例等級。
- 管理員的密碼只存加鹽的 PBKDF2 雜湊。
- 報表的日期一律用台灣時間（Asia/Taipei）。營收只算已付款的訂單，日期看付款時間。
- 刪除會員會連同他的所有訂單一起刪掉，無法復原。會員是管理員時不能刪，要先拔除。

本地資料庫在 `.cloudflare/state/v3/d1/`。要重置時先停掉 dev server，刪掉檔名是一長串英數字的 `.sqlite`、`.sqlite-shm`、`.sqlite-wal` 三個檔（`metadata.sqlite*` 留著），下次請求就會重新灌一份。

## CORS

`/api` 底下的路徑都會回 CORS 標頭，允許的來源由 `CORS_ORIGIN` 決定。登入狀態靠 `Authorization` 標頭，不用 cookie，所以沒有開 credentials。匯出 CSV 的 `Content-Disposition` 有公開給前端，跨來源也讀得到檔名。

`vite.config.ts` 把 Vite 內建的 CORS 關掉了，本地開發與部署後都是由 `src/middleware/cors.ts` 回應。

## 專案結構

```txt
src/
├── index.ts            # Hono app 進入點，掛上所有路由
├── db/                 # 資料表定義、建表與假資料
├── lib/                # 權限、身分與 token、密碼雜湊、錯誤格式、分頁、日期、CSV
├── middleware/         # 驗證登入與權限、CORS
└── routes/             # 每個資源一個檔案
test/                   # 每組 API 一個測試檔，support/ 是共用工具與 D1 模擬
docs/superpowers/specs/ # 各功能的設計規格
cloudflare.config.ts    # Worker 與 bindings 設定
```

## 開發指令

| 指令 | 用途 |
| --- | --- |
| `npm run dev` | 啟動本地開發 server |
| `npm test` | 跑全部測試，不需要啟動 server |
| `npm run typecheck` | 重新產生 `Env` 型別並檢查型別 |
| `npm run build` | 建置 |
| `npm run deploy` | 用 `cf` CLI 部署到 Cloudflare |
| `npm run deploy:ci` | 在 CI 或部署表單部署（先 `npm run build`，secret 從環境變數帶入） |
| `npx hono routes` | 列出所有路由 |

本專案用 `cf` CLI，不用 wrangler，也不要加 wrangler 設定檔。

## 部署

部署前要在 Cloudflare 準備好：

1. 一個 D1 資料庫，綁定到 `DB`。
2. `ADMIN_PASSWORD` 與 `JWT_SECRET` 兩個 secret，請用跟本地不同的值。
3. 視前端網址把 `CORS_ORIGIN` 從 `*` 改成來源清單。

準備好之後執行 `npm run deploy`。

### 用 CI 或部署表單部署

第一次部署就要帶著 secret，否則 D1 會先建好、部署卻因為缺 secret 中斷，下一次部署再建同名 D1 就會撞名失敗。用 `npm run deploy:ci` 可以一次部署成功：

1. 建置指令填 `npm run build`，部署指令填 `npm run deploy:ci`。`deploy:ci` 帶了 `--prebuilt`，不會自己建置，所以一定要先建置。
2. 新增兩個加密的環境變數 `ADMIN_PASSWORD`、`JWT_SECRET`。
3. 按部署。

`.secrets.ci` 只列 secret 的名稱、值是空的，可以進版控；部署時 `cf` 會用同名的環境變數蓋掉空值，只上傳檔案裡列的這兩個。`--force` 讓部署能蓋過在 Cloudflare 網頁上改過的 Worker 設定。**不要把真正的值寫進 `.secrets.ci`。**

## 設計文件

- [管理員等級與權限](docs/superpowers/specs/2026-12-17-admin-levels-permissions-design.md)
- [新增與刪除會員](docs/superpowers/specs/2026-12-18-member-create-delete-design.md)
- [營收統計與匯出報表](docs/superpowers/specs/2026-12-18-revenue-report-export-design.md)

## 已知限制

- 匯出訂單明細目前一次查出全部資料，訂單到數萬筆以上時要改成分批產生。
- 擁有者的密碼設定在環境變數，不能透過 API 修改。
