// Admin 子模块共享工具（v1.2-r12）：供 Admin 下所有子模块使用的通用事务处理。
const pad = (n: number): string => String(n).padStart(2, "0");

/** 毫秒时间戳 → "yyyy-MM-dd HH:mm"（列表/抽屉统一展示口径） */
export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
