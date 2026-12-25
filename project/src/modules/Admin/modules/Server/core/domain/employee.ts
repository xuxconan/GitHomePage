// 工号生成规则（领域 v2.9 / D43 的代码化）：EMP{yyyymmdd(createdAt)}{id 序号 4 位}。
// 种子与 user.create 共用本函数（单一事实源）——工号随 id 唯一（不按日重计）、创建后不可修改。
// 例：createdAt=2026-12-20、id="U-010" → "EMP202612200010"；种子 createdAt=0 → "EMP197001010001"。
export function employeeNoOf(createdAt: number, id: string): string {
  const digits = /(\d+)$/.exec(id)?.[1] ?? "";
  const d = new Date(createdAt);
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `EMP${ymd}${digits.padStart(4, "0")}`;
}

// ── 雇员随机生成规则常量（H1，2026-12-25）：emp.create 服务端随机落账的单一事实源 ──
// 证书池按职位/档位（制造业常见资质）；概率规则在 engine emp.create 内（操作工 40%、质检员必有、
// 主任 60%、管理员 60%——随机注入可测）。

/** 基层操作池：一线操作工 / 仓管员共用 */
export const OPERATOR_CERT_POOL: readonly string[] = [
  "低压电工特种作业操作证",
  "熔化焊接与热切割特种作业操作证",
  "叉车驾驶证 N1",
  "装配钳工职业资格证",
];

/** 质检员池：质检员必有其一 */
export const QUALITY_CERT_POOL: readonly string[] = [
  "质量检验员（中级）职业资格证",
  "ISO 9001 内审员证书",
];

/** 主任池 */
export const DIRECTOR_CERT_POOL: readonly string[] = ["中级工程师职称证书", "ISO 9001 内审员证书"];

/** 管理员池 */
export const ADMIN_CERT_POOL: readonly string[] = ["注册安全工程师证书", "高级工程师职称证书"];

/** 薪水基准带（按职位档位，随机落带内整数；厂长等管理档同带） */
export const SALARY_BANDS: Readonly<Record<number, readonly [number, number]>> = {
  1: [5500, 7500],
  2: [9000, 12000],
  3: [13000, 18000],
};
