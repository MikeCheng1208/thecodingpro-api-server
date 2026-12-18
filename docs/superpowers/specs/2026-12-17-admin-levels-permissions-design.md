# 管理員等級與權限：資料庫與 API 設計

日期：2026-12-17
狀態：待確認（尚未實作）

## 為什麼要做

現在後台只有一組寫在環境變數裡的帳號，登入後什麼都看得到、什麼都能改。
接下來要讓四種人進後台，他們需要的東西不一樣，而且不是「等級越高看越多」的階梯關係：

| 誰 | 要做什麼 | 不該看到或做到 |
| --- | --- | --- |
| 客服／營運 | 查訂單與會員、改訂單狀態 | 營收統計 |
| 講師／助教 | 看課程與賣了幾筆、新增與編輯課程 | 會員 Email、訂單金額 |
| 財務／會計 | 看訂單金額、付款時間、營收統計，只看不改 | 會員聯絡方式 |
| 只看數字的人 | 只看統計卡片 | 任何一筆明細 |

## 目標

- 擁有者（現在環境變數那組帳號，以下稱「擁有者」）可以把會員指派成管理員，也可以拔除。
- 擁有者可以自己建立、修改、刪除管理員等級。
- 每個等級能看哪些欄位、能不能改資料、能不能看統計，都由擁有者勾選。
- 拔除、換等級、改等級的權限，都要在對方的下一個請求立刻生效。
- 現有 7 支 API 對擁有者的行為完全不變，前端現有的畫面不用改就能繼續用。

## 不做的事

- 會員前台的註冊與登入。只有被指派成管理員的會員才有密碼。
- 寄信。初始密碼由擁有者自己轉告對方。
- 依「哪一筆資料」區分權限。例如講師只能看自己開的課：課程目前沒有「誰開的」這個欄位，權限只跟等級有關，同等級的人看到的資料列完全一樣。
- 把管理等級或管理員的工作交給別的管理員。這些只有擁有者能做。
- 操作紀錄（誰在什麼時候改了什麼）。
- 讓擁有者在後台改自己的密碼。擁有者的密碼仍在環境變數。

## 絕對不能發生的事

- 被藏起來的欄位從別的地方漏出去，例如用搜尋猜出 Email、或在另一支 API 的回應裡出現。
- 被拔除的管理員拿舊 token 繼續進後台。
- 擁有者把自己鎖在外面。擁有者不存在資料庫裡，不能被拔除、不能被降級。

## 考慮過的做法

| 做法 | 內容 | 取捨 |
| --- | --- | --- |
| **A. 權限清單（採用）** | 系統內建一份固定的權限項目，每個等級勾選自己要哪些 | 看欄位、改資料、看統計是同一種東西，一張對照表就能存；多一個欄位只要多一個項目 |
| B. 資源 × 動作 ＋ 欄位清單 | 每個等級對訂單、會員、課程各存一列：能看、能改、可見欄位清單 | 畫面是直覺的矩陣，但欄位清單要存成 JSON，統計卡片是特例，驗證與查詢較囉嗦 |
| C. 數字門檻 | 等級是 1、2、3，每個欄位設「幾級以上看得到」 | 最好懂，但表達不出「客服看 Email 不看營收、財務相反」 |

擁有者選了 A。

## 已決定的事

- 被指派的會員怎麼登入：指派時由擁有者設定初始密碼，對方登入後可以自己改（擁有者決定）。
- 權限模型：權限清單（擁有者決定）。
- 四種人都會進後台，所以權限要涵蓋「看欄位」、「改資料」、「看統計」三種（由擁有者選的四種人推得）。

以下沒有標「擁有者決定」的，都是設計時我做的判斷，可以改。

## 權限項目

項目寫死在程式裡，不存資料庫，擁有者不能新增或刪除項目，只能決定每個等級勾哪些。

| 代碼 | 意思 | 需要先有 |
| --- | --- | --- |
| `orders.view` | 看訂單列表：訂單編號、狀態、建立時間、付款時間、課程名稱、會員姓名 | |
| `orders.amount` | 看訂單金額 | `orders.view` |
| `orders.summary` | 看統計卡片：營收、已付款訂單數、未付款訂單數 | |
| `orders.update` | 改訂單狀態 | `orders.view` |
| `members.view` | 看會員列表：姓名、加入時間、訂單數 | |
| `members.email` | 看會員 Email，會員列表與訂單上的會員都算 | `orders.view` 或 `members.view` 其中一個 |
| `members.spending` | 看會員累計消費 | `members.view` |
| `courses.view` | 看課程列表：名稱、是否上架 | |
| `courses.price` | 看課程價格 | `courses.view` |
| `courses.write` | 新增與編輯課程 | `courses.view`、`courses.price` |

- 存等級時，「需要先有」沒滿足就回 400，不會自動幫忙補勾。
- `orders.summary` 故意不需要 `orders.view`，這樣才做得出「只看數字的人」。
- `courses.write` 需要 `courses.price`，因為新增與編輯都要填價格，看不到價格就沒辦法編輯。

四種人對應的勾法，會在全新資料庫灌假資料時一併建成四個範例等級：

| 等級 | 權限 |
| --- | --- |
| 客服 | `orders.view`、`orders.amount`、`orders.update`、`members.view`、`members.email`、`members.spending` |
| 講師 | `orders.view`、`courses.view`、`courses.price`、`courses.write` |
| 財務 | `orders.view`、`orders.amount`、`orders.summary` |
| 觀察者 | `orders.summary` |

## 資料庫

新增三張表，現有的 `members`、`courses`、`orders` 不動。

```sql
-- 管理員等級。
CREATE TABLE IF NOT EXISTS admin_levels (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

-- 等級勾了哪些權限，一個權限一列。
CREATE TABLE IF NOT EXISTS admin_level_permissions (
  level_id   INTEGER NOT NULL REFERENCES admin_levels (id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (level_id, permission)
);

-- 哪些會員是管理員。拔除就是刪掉這一列，會員本身留著。
CREATE TABLE IF NOT EXISTS admins (
  member_id     INTEGER PRIMARY KEY REFERENCES members (id),
  level_id      INTEGER NOT NULL REFERENCES admin_levels (id),
  password_hash TEXT NOT NULL,
  token_key     TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS admins_level_id ON admins (level_id);
```

- 一個會員最多是一個等級的管理員（`member_id` 是主鍵）。
- `password_hash`：用 PBKDF2-SHA256 加鹽雜湊，演算法、次數、鹽、雜湊值存成同一個字串。不存明碼。
- `token_key`：一段隨機字串，簽 token 時放進去。改密碼或重設密碼時換一把新的，舊 token 就全部失效。拔除後再重新指派也會是新的，所以拔除前簽的 token 不會復活。
- 還有管理員在用的等級不能刪（`level_id` 沒有設 `ON DELETE CASCADE`，API 先檢查並回 409）。
- 建表沿用現在的方式：第一次收到 `/api` 請求時 `CREATE TABLE IF NOT EXISTS`，已經有資料的資料庫會自動多出這三張空表。

## 登入與身分

token 仍是 JWT（HS256）、有效 7 天，內容多一個身分：

- 擁有者：`{ sub: 'owner', key: HMAC-SHA256(JWT_SECRET, [ADMIN_EMAIL, ADMIN_PASSWORD]) }`（2026-12-18 補上 key，見下方第 2 步）
- 管理員：`{ sub: 'admin:<memberId>', key: <token_key> }`

每個請求的驗證流程：

1. 驗簽章與期限，失敗回 401。
2. 擁有者：用目前的 `ADMIN_EMAIL`、`ADMIN_PASSWORD` 重算 `key` 並比對，對不上（Email 或密碼改過）就回 401；對得上就擁有全部權限，不查資料庫。
3. 管理員：用 `memberId` 查 `admins` 與該等級的權限（一次查詢）。查不到（已被拔除）或 `key` 對不上（密碼改過）就回 401；查到就把權限帶進這次請求。

因為第 3 步每次都查，拔除、換等級、改等級的權限都是下一個請求就生效。

登入時先比對擁有者的帳密，不符再用 Email 找管理員。兩種失敗都回同一個 `INVALID_CREDENTIALS`，不透露是帳號不存在還是密碼錯。

## 權限怎麼影響現有的 API

- 沒有該支 API 需要的權限：回 403，`error.code` 是 `FORBIDDEN`。
- 看不到的欄位：回應裡**直接沒有那個欄位**，不是回 `null`。`paidAt` 本來就可能是 `null`，用 `null` 會分不出是「沒付款」還是「不給看」。
- 搜尋只會比對看得到的欄位，避免用搜尋猜出被藏起來的內容。

| API | 需要 | 沒有時被拿掉的欄位 |
| --- | --- | --- |
| `GET /api/orders` | `orders.view` | `amount`（要 `orders.amount`）、`member.email`（要 `members.email`）、`summary`（要 `orders.summary`） |
| `PATCH /api/orders/:id` | `orders.update` | 回傳的 Order 同上 |
| `GET /api/members` | `members.view` | `email`（要 `members.email`）、`totalSpent`（要 `members.spending`） |
| `GET /api/courses` | `courses.view` | `price`（要 `courses.price`） |
| `POST /api/courses`、`PUT /api/courses/:id` | `courses.write` | 無 |

- `GET /api/orders?q=`：沒有 `members.email` 時只比對訂單編號。
- `GET /api/members?q=`：沒有 `members.email` 時只比對姓名。

## 新增的 API

### 身分

| 方法 | 路徑 | 誰能用 | 用途 |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | 不用登入 | 既有。回應多了身分與權限 |
| GET | `/api/auth/me` | 登入者 | 取得自己的身分與權限，前端重新整理後用 |
| PUT | `/api/auth/password` | 管理員 | 改自己的密碼 |

`POST /api/auth/login` 與 `GET /api/auth/me` 回傳同一種身分物件（login 另外多一個 `token`）：

```json
{
  "token": "...",
  "name": "王小明",
  "role": "admin",
  "level": { "id": 1, "name": "客服" },
  "permissions": ["orders.view", "orders.amount", "orders.update", "members.view"]
}
```

- `role` 是 `owner` 或 `admin`。擁有者的 `level` 是 `null`，`permissions` 是全部項目。
- 原本的 `token` 與 `name` 兩個欄位不變，現有前端不受影響。

`PUT /api/auth/password`：請求 `{ "currentPassword": "...", "newPassword": "..." }`，成功回 200 與新的 `{ "token": "..." }`（舊 token 會失效）。目前密碼不對回 401 `INVALID_CREDENTIALS`；擁有者呼叫回 403 `FORBIDDEN`。

### 權限項目（只有擁有者）

| 方法 | 路徑 | 用途 |
| --- | --- | --- |
| GET | `/api/permissions` | 全部權限項目，給設定等級的畫面畫勾選框 |

```json
{
  "data": [
    { "code": "orders.amount", "group": "訂單", "label": "看訂單金額", "requires": ["orders.view"] }
  ]
}
```

### 管理員等級（只有擁有者）

| 方法 | 路徑 | 用途 | 成功 |
| --- | --- | --- | --- |
| GET | `/api/admin-levels` | 全部等級，不分頁 | 200 `{ data: AdminLevel[] }` |
| POST | `/api/admin-levels` | 新增等級 | 201 AdminLevel |
| PUT | `/api/admin-levels/:id` | 修改名稱、說明與權限（整份取代） | 200 AdminLevel |
| DELETE | `/api/admin-levels/:id` | 刪除等級 | 204 |

AdminLevel：

```json
{ "id": 1, "name": "客服", "description": "查訂單與會員", "permissions": ["orders.view"], "adminCount": 3 }
```

請求（POST 與 PUT 相同）：

| 欄位 | 型別 | 必填 | 規則 |
| --- | --- | --- | --- |
| name | string | 是 | 去掉頭尾空白後 1 到 30 個字，不可與其他等級重複 |
| description | string | 否 | 最多 200 個字，沒給視為空字串 |
| permissions | string[] | 是 | 每一項都要是權限項目的代碼，可以是空陣列；「需要先有」要滿足 |

錯誤：400 `VALIDATION_ERROR`、404 `NOT_FOUND`、409 `LEVEL_NAME_TAKEN`（名稱重複）、409 `LEVEL_IN_USE`（還有管理員在用，不能刪）。

### 管理員（只有擁有者）

| 方法 | 路徑 | 用途 | 成功 |
| --- | --- | --- | --- |
| GET | `/api/admins?page=` | 管理員列表，每頁 20 筆，依指派時間新到舊 | 200 `{ data: Admin[], total, page, pageSize }` |
| POST | `/api/admins` | 把會員指派成管理員 | 201 Admin |
| PATCH | `/api/admins/:memberId` | 換等級、重設密碼，或兩者一起 | 200 Admin |
| DELETE | `/api/admins/:memberId` | 拔除管理員 | 204 |

Admin（不會回傳任何密碼相關的欄位）：

```json
{
  "memberId": 12,
  "name": "王小明",
  "email": "ming@example.com",
  "level": { "id": 1, "name": "客服" },
  "assignedAt": "2026-12-17T06:40:00Z"
}
```

`POST /api/admins`：

| 欄位 | 型別 | 必填 | 規則 |
| --- | --- | --- | --- |
| memberId | number | 是 | 要是存在的會員 |
| levelId | number | 是 | 要是存在的等級 |
| password | string | 是 | 初始密碼，8 到 72 個字元 |

`PATCH /api/admins/:memberId`：`levelId` 與 `password` 都是選填，但至少要給一個。給了 `password` 就是重設密碼，對方原本的 token 會失效。

錯誤：400 `VALIDATION_ERROR`（含 `levelId` 指到不存在的等級）、404 `NOT_FOUND`（會員不存在，或該會員不是管理員）、409 `ALREADY_ADMIN`（該會員已經是管理員）。

### 會員列表多一個欄位

`GET /api/members` 的 Member，擁有者會多看到一個欄位，方便在會員頁直接指派或拔除：

```json
{ "admin": { "levelId": 1, "levelName": "客服" } }
```

不是管理員的會員是 `"admin": null`。管理員呼叫這支 API 時沒有這個欄位。

## 錯誤代碼

新增四個，沿用現有的 `{ error: { code, message } }` 格式：

| error.code | 狀態碼 | 什麼時候出現 |
| --- | --- | --- |
| `FORBIDDEN` | 403 | 已登入，但沒有這個操作需要的權限，或這個操作只有擁有者能做 |
| `ALREADY_ADMIN` | 409 | 要指派的會員已經是管理員 |
| `LEVEL_NAME_TAKEN` | 409 | 等級名稱與其他等級重複 |
| `LEVEL_IN_USE` | 409 | 要刪的等級還有管理員在用 |

## 連帶要改的地方

- CORS 允許的方法要加上 `DELETE`（`src/middleware/cors.ts`），不然瀏覽器會擋下刪除等級與拔除管理員的請求。
- 擁有者的 Email 剛好跟某個會員相同時，登入一律當作擁有者。
- README 的 API 清單要補上新的端點。

## 實作時補上的兩件事

設計核准後，實作時發現兩個地方原本的寫法做不出來，補上如下：

- **`GET /api/orders/summary`**（需要 `orders.summary`）：回傳 `{ revenue, paidCount, pendingCount }`。原本統計只放在 `GET /api/orders` 的回應裡，而那支 API 需要 `orders.view`，只有 `orders.summary` 的「觀察者」會拿不到任何東西。`GET /api/orders` 的行為照原設計不變。
- **`GET /api/permissions` 每個項目多一個 `requiresAny`**：`requires` 是「全部都要先勾」，`requiresAny` 是「至少勾其中一個」。`members.email` 的前置條件是 `orders.view` 或 `members.view` 其中一個，只用 `requires` 表達不出來。其他項目的 `requiresAny` 都是空陣列。

## 留給實作的人決定

- 檔案怎麼拆（路由檔、權限檢查的 middleware、欄位過濾放哪）。
- PBKDF2 的次數與字串格式，只要符合 Cloudflare Workers 的上限、驗證時用固定時間比對即可。
- 測試怎麼分檔。沿用現有的方式：先寫失敗的測試再實作，現有 106 個測試要維持全過。
