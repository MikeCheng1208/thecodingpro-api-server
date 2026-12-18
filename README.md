```txt
npm install
npm run dev
```

```txt
npm run deploy
```

Bindings are declared in `cloudflare.config.ts`. To generate the `Env` type from it, run:

```txt
npm run typecheck
```

Then pass `Env` as the generic when instantiating `Hono`:

```ts
// src/index.ts
const app = new Hono<{ Bindings: Env }>()
```

## API

精簡後台的 API，規格見 Notion 的「thecodingpro API 文件」：

| 方法 | 路徑 | 用途 | 誰能用 |
| --- | --- | --- | --- |
| POST | /api/auth/login | 登入，回傳 token、身分與權限 | 不用登入 |
| GET | /api/auth/me | 取得自己的身分與權限 | 登入者 |
| PUT | /api/auth/password | 管理員改自己的密碼 | 管理員 |
| GET | /api/orders | 訂單列表與統計 | `orders.view` |
| GET | /api/orders/summary | 只拿統計的三個數字 | `orders.summary` |
| PATCH | /api/orders/:id | 改訂單狀態 | `orders.update` |
| GET | /api/reports/revenue | 營收統計：依天或依月的走勢與各課程排行（後台尚未串接） | `reports.revenue` |
| GET | /api/reports/export | 匯出訂單明細或營收統計的 CSV（後台尚未串接） | `reports.export` |
| GET | /api/members | 會員列表 | `members.view` |
| POST | /api/members | 新增會員 | `members.write` |
| DELETE | /api/members/:id | 刪除會員，連同他的訂單 | `members.write` |
| GET | /api/courses | 課程列表 | `courses.view` |
| POST | /api/courses | 新增課程 | `courses.write` |
| PUT | /api/courses/:id | 編輯課程 | `courses.write` |
| GET | /api/permissions | 全部權限項目 | 擁有者 |
| GET | /api/admin-levels | 等級列表 | 擁有者 |
| POST | /api/admin-levels | 新增等級 | 擁有者 |
| PUT | /api/admin-levels/:id | 修改等級與它的權限 | 擁有者 |
| DELETE | /api/admin-levels/:id | 刪除等級 | 擁有者 |
| GET | /api/admins | 管理員列表 | 擁有者 |
| POST | /api/admins | 把會員指派成管理員 | 擁有者 |
| PATCH | /api/admins/:memberId | 換等級或重設密碼 | 擁有者 |
| DELETE | /api/admins/:memberId | 拔除管理員 | 擁有者 |

除了登入以外都要帶 `Authorization: Bearer <token>`。

### 擁有者、管理員與權限

- **擁有者**是 `cloudflare.config.ts` 與 `.dev.vars` 設定的那組帳號，擁有全部權限，不存在資料庫裡，也不能被拔除。只有擁有者能管理等級與管理員。
- **管理員**是被擁有者指派的會員，用自己的 Email 與擁有者設定的初始密碼登入。他屬於一個等級，看得到什麼由等級勾選的權限決定。
- 權限項目共 13 個，寫死在 `src/lib/permissions.ts`。沒有權限的 API 回 403 `FORBIDDEN`；沒有權限看的欄位（訂單金額、會員 Email、累計消費、課程價格、統計）在回應裡直接不出現，搜尋也不會比對那些欄位。
- 營收統計與匯出報表兩支 API 已實作，**後台（前端）還沒有對應的畫面**。日期一律是台灣時間，營收只算已付款訂單、看付款時間。規格見 `docs/superpowers/specs/2026-12-18-revenue-report-export-design.md`。
- 刪除會員會連同他的所有訂單一起刪掉，營業額等統計跟著變少，無法復原。會員是管理員時不能刪，要先拔除。規格見 `docs/superpowers/specs/2026-12-18-member-create-delete-design.md`。
- 換等級、改等級的權限、拔除管理員，都是對方的下一個請求就生效；重設或修改密碼會讓之前簽出去的 token 失效。
- 全新的資料庫會附四個範例等級：客服、講師、財務、觀察者。已經有資料的資料庫不會自動建立，要自己用 `POST /api/admin-levels` 新增，或照下面「資料」的方法重置。

### 本地設定

管理者 Email 與名稱寫在 `cloudflare.config.ts`。密碼與簽 token 用的金鑰是 secret，本地值放在 `.dev.vars`：

```txt
cp .dev.vars.example .dev.vars
```

### CORS

`/api` 底下的路徑都會回 CORS 標頭，前端可以從不同來源呼叫。允許的來源由 `cloudflare.config.ts` 的 `CORS_ORIGIN` 決定：

- `'*'`（預設）：任何來源。
- 來源清單：用逗號分隔，例如 `'https://admin.example.com, http://localhost:3000'`，清單外的來源會被瀏覽器擋下。

登入狀態靠 `Authorization` 標頭，不用 cookie，所以沒有開 credentials。`vite.config.ts` 把 Vite 內建的 CORS 關掉了，本地開發與部署後都是由 `src/middleware/cors.ts` 回應。

### 資料

資料存在 D1（binding 名稱 `DB`）。第一次收到 `/api` 請求時會自動建表，會員、課程、訂單三張表都是空的就灌入假資料：會員 50 筆、課程 8 門、訂單 200 筆，以及四個範例等級。管理員的密碼只存加鹽雜湊後的結果。

本地的資料庫檔案在 `.cloudflare/state/v3/d1/`，想重置時先停掉 dev server，刪掉裡面檔名是一長串英數字的 `.sqlite`、`.sqlite-shm`、`.sqlite-wal` 三個檔（`metadata.sqlite*` 留著），下次請求就會重新灌一份。

### 測試

```txt
npm test
```

測試用 Node 內建的 test runner 與 SQLite，不需要啟動 server。
