// 直属领导资格校验（D12 修订，2026-12-29）：录入/编辑员工与请假申请共用纯逻辑——
// 在职、有有效账户、账户具备 leave:approve（或通配）、职位位于本部门或直属上级部门且为 rank>=2 的非基层职位；
// 禁止直系领导链成环（编辑时 leader 链不得经过本人）。
import type { Employee, FactoryDb, User } from "./types";
import { rolesOf } from "./permissions";

/** 有效账户：未软删除 */
export function liveAccountOf(db: Pick<FactoryDb, "users">, userId: string | null): User | undefined {
  if (userId === null) return undefined;
  return db.users.find((u) => u.id === userId && !u.deleted);
}

/** 账户权限判定（角色并集；通配 "*" 恒通过；已删除角色忽略） */
export function accountHasPermission(db: Pick<FactoryDb, "roles">, account: User, permission: string): boolean {
  for (const role of rolesOf(account, db.roles)) {
    if (role.deleted) continue;
    if (role.permissions.includes("*") || role.permissions.includes(permission)) return true;
  }
  return false;
}

/** 直属领导资格校验：返回 "" 表示合法，否则返回原因字符串（调用方转业务错误码） */
export function leaderCandidateProblem(
  db: Pick<FactoryDb, "users" | "roles" | "positions" | "departments" | "employees">,
  leader: Employee,
  deptId: string,
  selfId: string,
): string {
  if (leader.id === selfId) return `leader cannot be self: ${selfId}`;
  if (leader.workStatus === "resigned") return `leader resigned: ${leader.id}`;
  const leaderPos = db.positions.find((p) => p.id === leader.positionId);
  if (!leaderPos) return `leader has no position: ${leader.id}`;
  if (leaderPos.rank < 2) return `leader position is base-level: ${leaderPos.id}`;
  const dept = db.departments.find((d) => d.id === deptId);
  if (!dept) return `department not found: ${deptId}`;
  const sameDept = leaderPos.deptId === dept.id;
  const parentDept = dept.parentId !== null && leaderPos.deptId === dept.parentId;
  if (!sameDept && !parentDept) return `leader position out of candidate scope: ${leaderPos.id}`;
  const account = liveAccountOf(db, leader.userId);
  if (!account) return `leader has no live account: ${leader.id}`;
  if (!accountHasPermission(db, account, "leave:approve")) {
    return `leader cannot approve leave: ${leader.id}`;
  }
  // 环路校验：从候选 leader 向上遍历直属领导链；不得经过当前员工，也不得已有环
  const byId = new Map(db.employees.map((e) => [e.id, e]));
  const visited = new Set<string>();
  let cur: Employee | undefined = leader;
  while (cur) {
    if (selfId !== "" && cur.id === selfId) return `leader chain cycle through self: ${selfId}`;
    if (visited.has(cur.id)) return `leader chain already cyclic: ${cur.id}`;
    visited.add(cur.id);
    cur = cur.leaderId !== null ? byId.get(cur.leaderId) : undefined;
  }
  return "";
}
