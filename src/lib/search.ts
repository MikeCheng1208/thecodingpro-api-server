// 把使用者輸入的關鍵字轉成 LIKE 的樣式：部分符合，% 與 _ 當一般字元。
// SQL 要搭配 ESCAPE '\'。
export const likePattern = (keyword: string) => `%${keyword.replace(/[\\%_]/g, '\\$&')}%`

export const LIKE_ESCAPE = `ESCAPE '\\'`
