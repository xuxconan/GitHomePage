// 账号-员工联动服务（D12，2026-12-28）：
//  - 员工入职审批通过时：职位已关联角色 → 自动建号（用户名取姓名拼音，冲突追加序号；初始密码 123456）；
//    未关联角色 → 沿 leaderId 链向上找最近「有账户且持 SYS 账户/角色管理权限」的领导（找不到兜底超管），
//    写入 accountLinkRequests 待办并通知领导到账户管理手动建号关联员工。
import { DEMO_PASSWORD_CIPHER, DEMO_PASSWORD_HASH } from "../data/seed";
import { ERROR_CODE, fail } from "../domain/error-codes";
import { SUPERADMIN_ROLE_ID } from "../domain/org";
import { rolesOf } from "../domain/permissions";
import type { AccountLinkRequest, Employee, FactoryDb, User } from "../domain/types";

const USERNAME_MAX = 20;

const liveUsers = (db: FactoryDb): User[] => db.users.filter((u) => !u.deleted);

/** 自动建号用户名：姓名拼音为基；未删除账户范围内冲突则依次追加序号（zhangsan2、zhangsan3…，≤20 位） */
export function uniqueUsernameOf(db: FactoryDb, pinyin: string): string {
  const base = pinyin.trim().toLowerCase();
  const taken = new Set(liveUsers(db).map((u) => u.username));
  if (!taken.has(base)) return base;
  for (let i = 2; i <= 999; i += 1) {
    const candidate = `${base}${i}`.slice(0, USERNAME_MAX);
    if (!taken.has(candidate)) return candidate;
  }
  fail(ERROR_CODE.VALIDATION, `cannot allocate username for pinyin: ${base}`);
}

/** 账户是否具备 SYS 账户/角色管理能力（能建角色 + 建账号）：权限含 "*" 或同时含 user:create 与 role:create */
export function hasSysAccountAdmin(db: FactoryDb, user: User): boolean {
  if (user.deleted) return false;
  const perms = new Set<string>();
  for (const r of rolesOf(user, db.roles)) {
    if (r.deleted) continue;
    for (const p of r.permissions) perms.add(p);
  }
  return perms.has("*") || (perms.has("user:create") && perms.has("role:create"));
}

/** 兜底超管账户：持 role-superadmin 或通配权限的未删除账户（再兜底首个未删除账户） */
export function superadminUserIdOf(db: FactoryDb): string {
  const users = liveUsers(db);
  const superadmin = users.find((u) =>
    rolesOf(u, db.roles).some((r) => !r.deleted && (r.id === SUPERADMIN_ROLE_ID || r.permissions.includes("*"))),
  );
  return superadmin?.id ?? users[0]?.id ?? "";
}

/** 沿 leaderId 链向上找第一个「有账户且账户具备 SYS 账户/角色管理权限」的领导；找不到兜底超管（带环路防护） */
export function resolveAccountLinkLeaderUserId(db: FactoryDb, employee: Employee): string {
  const byId = new Map(db.employees.map((e) => [e.id, e]));
  const visited = new Set<string>();
  let cur = employee.leaderId;
  while (cur !== null && !visited.has(cur)) {
    visited.add(cur);
    const leader = byId.get(cur);
    if (!leader) break;
    if (leader.userId !== null) {
      const account = db.users.find((u) => u.id === leader.userId && !u.deleted);
      if (account && hasSysAccountAdmin(db, account)) return account.id;
    }
    cur = leader.leaderId;
  }
  return superadminUserIdOf(db);
}

/** 自动建号：用户名取拼音（冲突追加序号）、初始密码 123456（复用种子散列/密文常量）、角色=职位关联角色 */
export function createAutoAccount(db: FactoryDb, employee: Employee, roleId: string, nowMs: number): User {
  if (roleId === SUPERADMIN_ROLE_ID) {
    fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, "cannot auto-create superadmin account");
  }
  if (liveUsers(db).some((u) => u.phone === employee.phone)) {
    fail(ERROR_CODE.USER_PHONE_TAKEN, `phone taken when auto-creating account: ${employee.phone}`);
  }
  const username = uniqueUsernameOf(db, employee.pinyin);
  db.seq.u += 1;
  const id = `U-${String(db.seq.u).padStart(3, "0")}`;
  const user: User = {
    id,
    username,
    passwordHash: DEMO_PASSWORD_HASH,
    passwordCipher: DEMO_PASSWORD_CIPHER,
    phone: employee.phone,
    displayName: employee.name,
    roleIds: [roleId],
    deleted: false,
    createdAt: nowMs,
    updatedAt: nowMs,
  };
  db.users.push(user);
  return user;
}

/** 追加领导待办（按 employeeId 去重；已有则复用原行） */
export function appendAccountLinkRequest(db: FactoryDb, leaderUserId: string, employeeId: string, nowMs: number): AccountLinkRequest {
  const existing = db.accountLinkRequests.find((r) => r.employeeId === employeeId);
  if (existing) return existing;
  db.seq.al += 1;
  const row: AccountLinkRequest = {
    id: `AL-${String(db.seq.al).padStart(4, "0")}`,
    leaderUserId,
    employeeId,
    createdAt: nowMs,
  };
  db.accountLinkRequests.push(row);
  return row;
}

/** 删除/停用账户后：把挂在该账户名下的待关联员工待办改派给兜底超管（无可用兜底则移除） */
export function reassignAccountLinkRequests(db: FactoryDb, fromLeaderUserId: string): void {
  const fallback = superadminUserIdOf(db);
  for (let i = db.accountLinkRequests.length - 1; i >= 0; i -= 1) {
    const row = db.accountLinkRequests[i]!;
    if (row.leaderUserId !== fromLeaderUserId) continue;
    if (fallback !== "" && fallback !== fromLeaderUserId) {
      db.accountLinkRequests[i] = { ...row, leaderUserId: fallback };
    } else {
      db.accountLinkRequests.splice(i, 1);
    }
  }
}

/** 移除某员工的全部待办（账户关联成功后） */
export function completeAccountLink(db: FactoryDb, employeeId: string): void {
  for (let i = db.accountLinkRequests.length - 1; i >= 0; i -= 1) {
    if (db.accountLinkRequests[i]!.employeeId === employeeId) db.accountLinkRequests.splice(i, 1);
  }
}
