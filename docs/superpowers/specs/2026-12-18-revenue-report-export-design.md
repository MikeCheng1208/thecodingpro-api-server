# 營收統計與匯出報表

日期：2026-12-18　狀態：API 已實作並驗證，**後台（前端）尚未串接**

> 這兩支 API 依 Mike 的指示只做後端與文件，沒有通知後台製作。後台目前沒有營收統計頁，也沒有匯出按鈕。

## 為什麼

既有的 `GET /api/orders/summary` 只有全部期間的三個數字。要能看一段期間的營收走勢、各課程賣得如何，並把資料匯出成 Excel 打得開的檔案。

## Mike 的決定

| 問題 | 選項 | Mike 選的 |
| --- | --- | --- |
| 營收統計看什麼 | 依時間＋依課程／只要時間走勢／只要依課程 | **依時間＋依課程** |
| 匯出什麼 | 訂單明細 CSV／營收統計 CSV／兩種都要／Excel（.xlsx） | **兩種都要（CSV）** |
| 誰能用 | 新增兩個權限項目／沿用現有權限／只有擁有者 | **新增兩個權限項目** |

不做 .xlsx：要加產生 xlsx 的套件，Worker 會變大；CSV 加 BOM 後 Excel 一樣能直接開。

## 共通規則（Claude 的判斷）

- **日期一律是台灣時間（Asia/Taipei，UTC+8）**，格式 `YYYY-MM-DD`，頭尾兩天都算。資料庫存 UTC，查詢時換算。例如台灣 12/01 00:20 付款的訂單（UTC 11/30 16:20）算在 12/01。
- **營收只算已付款（paid）的訂單，日期看付款時間 `paid_at`**，不是下單時間：12/02 下單、12/03 付款的訂單，營收算在 12/03。未付款、已取消都不算。
- 課程名稱用目前的名稱；金額用訂單上的 `amount`（下單當時的價格）。
- 被刪除的會員，他的訂單已經一起刪掉，不會出現在任何統計裡。

## 權限項目

| code | group | label | requires | requiresAny |
| --- | --- | --- | --- | --- |
| `reports.revenue` | 報表 | 看營收統計 | （無） | （無） |
| `reports.export` | 報表 | 匯出報表 | （無） | `orders.view`、`reports.revenue` |

- 排在全部權限的最後，共 13 個。擁有者一定有。四個範例等級都不預設勾。
- `reports.revenue` 不需要先能看訂單：它只有加總，沒有訂單明細。
- `reports.export` 至少要能匯出其中一種才有意義，所以要先有 `orders.view` 或 `reports.revenue` 其中一個。實際匯出時再檢查：匯出訂單明細要有 `orders.view`，匯出營收統計要有 `reports.revenue`，沒有就回 403。

## GET /api/reports/revenue

需要 `reports.revenue`。

| Query | 必填 | 說明 |
| --- | --- | --- |
| from | 否 | 開始日期。沒帶時是 to 往前共 30 天 |
| to | 否 | 結束日期。沒帶時是台灣時間今天 |
| groupBy | 否 | `day`（預設）或 `month` |

- from 不能比 to 晚；區間最長 3 年（1096 天）。
- 日期格式不對、不存在的日期（例如 2026-02-30）、groupBy 不認得都回 400。

回應 200：

```json
{
  "from": "2026-11-30",
  "to": "2026-12-03",
  "groupBy": "day",
  "timezone": "Asia/Taipei",
  "total": { "revenue": 7600, "paidCount": 3 },
  "series": [
    { "period": "2026-11-30", "revenue": 3200, "paidCount": 1 },
    { "period": "2026-12-01", "revenue": 1200, "paidCount": 1 },
    { "period": "2026-12-02", "revenue": 0, "paidCount": 0 },
    { "period": "2026-12-03", "revenue": 3200, "paidCount": 1 }
  ],
  "byCourse": [
    { "courseId": 2, "courseName": "TypeScript 實戰", "revenue": 6400, "paidCount": 2 },
    { "courseId": 1, "courseName": "JavaScript 入門", "revenue": 1200, "paidCount": 1 }
  ]
}
```

- `series`：區間內每一天（或每一個月，`YYYY-MM`）都有一筆，沒有營收的期間補 0，可以直接畫折線圖。依月時頭尾月份只算區間內的天數。
- `byCourse`：只列區間內有營收的課程，營收高到低，相同時依課程 id 小到大。
- `total`：區間合計。

錯誤：400 `VALIDATION_ERROR`、401 `UNAUTHORIZED`、403 `FORBIDDEN`。

## GET /api/reports/export

需要 `reports.export`，回傳 CSV 檔下載。

| Query | 必填 | 說明 |
| --- | --- | --- |
| type | 是 | `orders`（訂單明細）或 `revenue`（營收統計） |
| from、to | 否 | 日期區間。規則見下 |
| status | 否 | 只有 `type=orders`：`pending`、`paid`、`cancelled` |
| groupBy | 否 | 只有 `type=revenue`：`day`（預設）、`month`、`course` |

CSV 格式：

- UTF-8，開頭有 BOM（EF BB BF），Excel 直接開中文不會亂碼。
- 每一行以 CRLF 結尾；含逗號、雙引號、換行的欄位加上雙引號，裡面的雙引號寫兩次。
- 文字欄位以 `=`、`+`、`-`、`@`、Tab、CR 開頭時，前面加一個單引號，避免 Excel 把會員姓名、課程名稱當成公式執行。
- `Content-Type: text/csv; charset=utf-8`，`Content-Disposition: attachment; filename="..."`。CORS 有公開 `Content-Disposition`，跨來源的前端讀得到檔名。

### type=orders（訂單明細）

另外需要 `orders.view`。

- from、to 篩的是**建立時間**（台灣時間的日期），跟訂單列表一致；兩個都可以不帶，沒帶的那一端不限。沒有區間上限。
- 依建立時間舊到新排。
- 欄位：訂單編號、狀態（未付款／已付款／已取消）、金額、建立時間、付款時間、會員 ID、會員姓名、會員 Email、課程 ID、課程名稱。
- 時間是台灣時間的 `YYYY-MM-DD HH:MM:SS`；未付款的付款時間是空的。
- 沒有 `orders.amount` 時整欄「金額」不匯出；沒有 `members.email` 時整欄「會員 Email」不匯出。跟 API 回應拿掉欄位的規則一樣。
- 檔名：沒有區間是 `orders.csv`，有區間是 `orders_{from}_{to}.csv`，沒帶的那一端寫 `all`。

```csv
訂單編號,狀態,金額,建立時間,付款時間,會員 ID,會員姓名,會員 Email,課程 ID,課程名稱
A1,已付款,3200,2026-11-30 23:00:00,2026-11-30 23:30:00,1,王小明,ming@example.com,2,TypeScript 實戰
A4,未付款,1200,2026-12-03 09:00:00,,2,陳美麗,mei@example.com,1,JavaScript 入門
```

### type=revenue（營收統計）

另外需要 `reports.revenue`。from、to 的預設值與限制跟 `GET /api/reports/revenue` 一樣（預設近 30 天、最長 3 年），數字也完全一樣。

- `groupBy=day` 或 `month`：欄位是期間、營收、已付款訂單數，每個期間一列（沒有營收補 0），最後一列是「合計」。
- `groupBy=course`：欄位是課程 ID、課程名稱、營收、已付款訂單數，營收高到低，最後一列是「合計」。
- 檔名：`revenue_{groupBy}_{from}_{to}.csv`。

```csv
期間,營收,已付款訂單數
2026-11-30,3200,1
2026-12-01,1200,1
2026-12-02,0,0
2026-12-03,3200,1
合計,7600,3
```

錯誤：400 `VALIDATION_ERROR`（type 沒帶或不認得、日期或 status、groupBy 不合法、from 比 to 晚、營收區間超過 3 年）、401、403（沒有 `reports.export`，或沒有該種匯出需要的權限）。

## 對既有 API 的影響

- `GET /api/permissions` 多兩項；擁有者的 `permissions` 變成 13 個。
- CORS 多公開 `Content-Disposition` 標頭。
- 沒有新的錯誤代碼，資料表沒有變。

## 驗證

- 自動測試：新增 37 個（`test/reports.test.ts`），全部 290 個通過；型別檢查與 build 通過。
- 對本機 dev server 的真實 D1 唯讀檢查 15 項全過，包括：3 年區間的營收與已付款數，和 `GET /api/orders/summary` 完全一致；匯出的訂單列數等於訂單總數（200）；BOM 位元組正確。

## 已知限制

- 匯出訂單明細一次查完、沒有分批，訂單量到數萬筆以上時要改成串流或分批產生。
- 只支援台灣時區。
