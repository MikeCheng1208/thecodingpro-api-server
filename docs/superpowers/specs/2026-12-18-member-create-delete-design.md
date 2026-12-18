# 新增與刪除會員

日期：2026-12-18　狀態：已實作

## 為什麼

後台要能自己新增會員，也能刪除會員。刪除時連同他的訂單一起刪（Mike 決定）。誰能做由新的權限項目 `members.write` 決定（Mike 決定），跟課程的 `courses.write` 一樣。

## 考慮過的做法

有訂單的會員怎麼刪，考慮過三種，Mike 選了第二種：

| 做法 | 取捨 |
| --- | --- |
| 有訂單就不能刪 | 營業額與訂單紀錄完全不受影響，但有訂單的會員永遠刪不掉 |
| **連同訂單一起刪** | 真的刪乾淨；營業額等統計會變少，無法復原 |
| 隱藏會員、保留訂單 | 統計不變，但要改資料表，每支 API 都要排除已刪除的會員 |

權限考慮過「只有擁有者」「一個 `members.write`」「新增、刪除分開兩個」，Mike 選一個 `members.write`。

## 權限項目 `members.write`

| 欄位 | 值 |
| --- | --- |
| code | `members.write` |
| group | 會員 |
| label | 新增與刪除會員 |
| requires | `members.view`、`members.email` |
| requiresAny | （空） |

- 順序排在 `members.spending` 後面、`courses.view` 前面。權限項目從 10 個變成 11 個，擁有者的 `permissions` 也是 11 個。
- 要先有 `members.email`：新增要填 Email，刪除前要認得是哪位會員。所以有 `members.write` 的人一定看得到 Email，不會有「能新增但看不到 Email」的情況。
- 四個範例等級都不預設勾。既有的等級不受影響。

## POST /api/members

新增一位會員。需要 `members.write`。

請求 Body：

| 欄位 | 型別 | 必填 | 規則 |
| --- | --- | --- | --- |
| name | string | 是 | 去掉頭尾空白後 1 到 50 個字（中文、emoji 都算一個字），跟課程名稱同一套規則 |
| email | string | 是 | 去掉頭尾空白並轉成小寫後存；最多 254 個字元；要有 `@`、`@` 後面要有 `.`、不能有空白 |

沒有其他欄位，多送的欄位會被忽略。`id` 與 `createdAt` 由後端產生（`createdAt` 是當下時間，ISO 8601、UTC、到秒）。

回應 201：跟 `GET /api/members` 的單筆 Member 一樣，並照權限拿掉欄位：

```json
{
  "id": 51,
  "name": "林大華",
  "email": "hua@example.com",
  "createdAt": "2026-12-18T03:20:00Z",
  "orderCount": 0,
  "totalSpent": 0,
  "admin": null
}
```

- `totalSpent` 要有 `members.spending` 才有；`admin` 只有擁有者有。`email` 一定有（見上面的前置條件）。
- 會員列表照 `createdAt` 新到舊排，新會員會在第一頁最前面。

錯誤：

| 狀態碼 | error.code | 情況 |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | name 或 email 不符規則，或請求內容不是合法 JSON |
| 401 | UNAUTHORIZED | 沒帶 token、token 無效或已過期 |
| 403 | FORBIDDEN | 沒有 `members.write` |
| 409 | EMAIL_TAKEN | 已經有會員用這個 Email。大小寫不同也算同一個 |

## DELETE /api/members/:id

刪除一位會員，**連同他所有的訂單**（已付款、未付款、已取消都刪）。需要 `members.write`。

- 刪掉的訂單不再算進營業額、已付款數、未付款數，訂單列表也看不到。前端刪除成功後要重新抓統計卡與訂單列表。
- 無法復原。前端應該先讓使用者確認，確認畫面可以用列表上的 `orderCount` 告訴他會一起刪掉幾筆訂單。
- 會員是管理員時不能刪，回 409 `MEMBER_IS_ADMIN`，要先由擁有者用 `DELETE /api/admins/:memberId` 拔除。這也讓管理員沒辦法刪掉自己或其他管理員。
- 刪除後同一個 Email 可以再新增，會是新的會員、新的 id。

回應 204，沒有內容。

錯誤：

| 狀態碼 | error.code | 情況 |
| --- | --- | --- |
| 401 | UNAUTHORIZED | 沒帶 token、token 無效或已過期 |
| 403 | FORBIDDEN | 沒有 `members.write` |
| 404 | NOT_FOUND | 找不到這位會員，或 id 不是數字 |
| 409 | MEMBER_IS_ADMIN | 這位會員是管理員，要先拔除 |

## 對既有 API 的影響

- `GET /api/permissions` 多一項 `members.write`；登入與 `GET /api/auth/me` 的擁有者 `permissions` 多 `members.write`（共 11 個）。
- 新增兩個錯誤代碼：`EMAIL_TAKEN`（409）、`MEMBER_IS_ADMIN`（409）。
- 其他 API 的回應形狀都沒變。資料表沒變，不需要重置資料庫。

## 實作時的決定（Claude 的判斷）

- Email 存成小寫、比對重複時不分大小寫。既有假資料的 Email 本來就是小寫。
- 會員是管理員時直接擋，不自動拔除：拔除管理員原本只有擁有者能做，若刪除會員時自動拔除，有 `members.write` 的管理員就能繞過這條規則。
- 刪訂單與刪會員放在同一個 batch（同一個交易），而且兩句都帶「不是管理員」的條件，查完到刪除之間剛好被指派成管理員也不會刪一半。
