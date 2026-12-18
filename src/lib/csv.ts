// 產生給 Excel 開的 CSV：UTF-8 加 BOM（不加的話 Excel 會把中文當成亂碼）、CRLF 換行、RFC 4180 的引號規則。
type Cell = string | number | null

// 文字開頭是這些字元時，Excel 會當成公式執行。會員姓名、課程名稱都是後台輸入的，前面加單引號讓它只是文字。
const FORMULA_START = /^[=+\-@\t\r]/

function toCell(value: Cell) {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  const text = FORMULA_START.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const toCsv = (rows: Cell[][]) => '\uFEFF' + rows.map((row) => row.map(toCell).join(',')).join('\r\n') + '\r\n'
