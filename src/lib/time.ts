// 時間一律是 ISO 8601、UTC、到秒，例如 2026-12-17T06:40:00Z。
export const toIso = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z')
