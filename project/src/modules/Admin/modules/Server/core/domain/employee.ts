// 工号生成规则（领域 v2.9 / D43 的代码化）：EMP{yyyymmdd(createdAt)}{id 序号 4 位}。
// 种子与 user.create 共用本函数（单一事实源）——工号随 id 唯一（不按日重计）、创建后不可修改。
// 例：createdAt=2026-12-20、id="U-010" → "EMP202612200010"；种子 createdAt=0 → "EMP197001010001"。
export function employeeNoOf(createdAt: number, id: string): string {
  const digits = /(\d+)$/.exec(id)?.[1] ?? "";
  const d = new Date(createdAt);
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `EMP${ymd}${digits.padStart(4, "0")}`;
}

