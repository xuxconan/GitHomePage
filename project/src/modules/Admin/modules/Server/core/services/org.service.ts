// 组织服务（D12，2026-12-28）：部门/职位动态 CRUD + 职位↔角色 1:1 关联（双向命令）。
// 权限：命令权限点 dept:manage（管理类）；范围校验严格按 deptScopeOf（严格小于 + 超管自身关联特例）。
// 保护：超管角色 role-superadmin 必保持关联某个超管档（4 档）职位（不可取消超管关联）；其关联职位不可删、
// 不可从职位侧改关联；非超管不可操作超管关联的职位/角色；4 档职位不可新建/不可由普通职位升档，
// 且只能关联超管角色（反向：普通角色不可关联 4 档职位）。
import { ERROR_CODE, fail } from "../domain/error-codes";
import {
  SUPERADMIN_ROLE_ID,
  deptScopeOf,
  isSuperadminUser,
  protectedPositionIdOf,
} from "../domain/org";
import type { CommandContext } from "../dtos";
import { canManageRole } from "../domain/permissions";
import type { DeptScope, FactoryDb, PositionRank } from "../domain/types";

function requireScope(db: FactoryDb, ctx: CommandContext): DeptScope {
  const scope = deptScopeOf(db, ctx.user);
  if (!scope.hasPosition) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, "account roles are not linked to any position");
  return scope;
}

function readOrgName(raw: unknown, invalidCode: typeof ERROR_CODE.DEPT_FIELDS_INVALID | typeof ERROR_CODE.POS_FIELDS_INVALID): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name === "" || name.length > 30) fail(invalidCode, `org name required (1~30 chars): ${String(raw)}`);
  return name;
}

function readRank(raw: unknown): PositionRank {
  if (raw !== 1 && raw !== 2 && raw !== 3 && raw !== 4) fail(ERROR_CODE.POS_FIELDS_INVALID, `invalid position rank: ${String(raw)}`);
  return raw;
}

const idOf = (args: unknown): string => {
  const id = (args as { id?: unknown } | undefined)?.id;
  return typeof id === "string" ? id : "";
};

// ── 部门 ──
export function createDept(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string } {
  const a = (args ?? {}) as { name?: unknown; parentId?: unknown };
  const scope = requireScope(db, ctx);
  const name = readOrgName(a.name, ERROR_CODE.DEPT_FIELDS_INVALID);
  const parentId = a.parentId;
  if (typeof parentId !== "string" || !db.departments.some((d) => d.id === parentId)) {
    fail(ERROR_CODE.DEPT_FIELDS_INVALID, `invalid parent department: ${String(parentId)}`);
  }
  if (!scope.deptIds.includes(parentId)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `parent out of scope: ${parentId}`);
  if (db.departments.some((d) => d.name === name)) fail(ERROR_CODE.DEPT_NAME_TAKEN, `department name taken: ${name}`);
  db.seq.dep += 1;
  const id = `DEP-${String(db.seq.dep).padStart(2, "0")}`;
  db.departments.push({ id, name, parentId });
  return { id };
}

export function updateDept(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string } {
  const a = (args ?? {}) as { id?: unknown; name?: unknown; parentId?: unknown };
  const scope = requireScope(db, ctx);
  const dept = db.departments.find((d) => d.id === idOf(a));
  if (!dept) fail(ERROR_CODE.NOT_FOUND, `department not found: ${idOf(a)}`, idOf(a));
  if (!scope.deptIds.includes(dept.id)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `department out of scope: ${dept.id}`);
  const name = readOrgName(a.name, ERROR_CODE.DEPT_FIELDS_INVALID);
  // D12 修订：拒绝移动部门（要调整上级请删除后重建）；仅允许保持原 parentId 改名（根部门 null 可保持 null）
  let parentId: string | null;
  if (a.parentId === null && dept.parentId === null) {
    parentId = null;
  } else {
    if (typeof a.parentId !== "string" || !db.departments.some((d) => d.id === a.parentId)) {
      fail(ERROR_CODE.DEPT_FIELDS_INVALID, `invalid parent department: ${String(a.parentId)}`);
    }
    if (a.parentId !== dept.parentId) {
      fail(ERROR_CODE.ORG_MOVE_FORBIDDEN, `department move is not supported: ${dept.id} -> ${a.parentId}`, dept.id);
    }
    parentId = a.parentId;
  }
  if (db.departments.some((d) => d.id !== dept.id && d.name === name)) {
    fail(ERROR_CODE.DEPT_NAME_TAKEN, `department name taken: ${name}`);
  }
  dept.name = name;
  dept.parentId = parentId;
  return { id: dept.id };
}

export function deleteDept(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string } {
  const scope = requireScope(db, ctx);
  const id = idOf(args);
  const idx = db.departments.findIndex((d) => d.id === id);
  if (idx < 0) fail(ERROR_CODE.NOT_FOUND, `department not found: ${id}`, id);
  if (!scope.deptIds.includes(id)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `department out of scope: ${id}`);
  if (db.departments.some((d) => d.parentId === id)) fail(ERROR_CODE.DEPT_IN_USE, `department has children: ${id}`, id);
  if (db.positions.some((p) => p.deptId === id)) fail(ERROR_CODE.DEPT_IN_USE, `department has positions: ${id}`, id);
  if (db.employees.some((e) => e.deptId === id)) fail(ERROR_CODE.DEPT_IN_USE, `department has employees: ${id}`, id);
  if (db.employeeAudits.some((a) => a.data !== null && a.data.deptId === id)) {
    fail(ERROR_CODE.DEPT_IN_USE, `department referenced by pending employee audit: ${id}`, id);
  }
  db.departments.splice(idx, 1);
  return { id };
}

// ── 职位 ──
export function createPos(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string } {
  const a = (args ?? {}) as { name?: unknown; deptId?: unknown; rank?: unknown };
  const scope = requireScope(db, ctx);
  const name = readOrgName(a.name, ERROR_CODE.POS_FIELDS_INVALID);
  const rank = readRank(a.rank);
  const deptId = a.deptId;
  if (typeof deptId !== "string" || !db.departments.some((d) => d.id === deptId)) {
    fail(ERROR_CODE.POS_FIELDS_INVALID, `invalid department: ${String(deptId)}`);
  }
  if (!scope.deptIds.includes(deptId)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `department out of scope: ${deptId}`);
  // D12 修订：4 档（超管档/厂长档）不可新建（仅种子厂长职位持有）
  if (rank === 4) fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, "cannot create superadmin-rank position");
  if (rank >= scope.maxRank) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `rank must be lower than ${scope.maxRank}`);
  if (db.positions.some((p) => p.deptId === deptId && p.name === name)) {
    fail(ERROR_CODE.POS_NAME_TAKEN, `position name taken in dept: ${name}`);
  }
  db.seq.pos += 1;
  const id = `POS-${String(db.seq.pos).padStart(2, "0")}`;
  db.positions.push({ id, name, deptId, rank, roleId: null });
  return { id };
}

export function updatePos(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string } {
  const a = (args ?? {}) as { id?: unknown; name?: unknown; deptId?: unknown; rank?: unknown };
  const scope = requireScope(db, ctx);
  const id = idOf(a);
  const pos = db.positions.find((p) => p.id === id);
  if (!pos) fail(ERROR_CODE.NOT_FOUND, `position not found: ${id}`, id);
  if (!scope.positionIds.includes(pos.id)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `position out of scope: ${pos.id}`);
  const name = readOrgName(a.name, ERROR_CODE.POS_FIELDS_INVALID);
  const rank = readRank(a.rank);
  const deptId = a.deptId;
  if (typeof deptId !== "string" || !db.departments.some((d) => d.id === deptId)) {
    fail(ERROR_CODE.POS_FIELDS_INVALID, `invalid department: ${String(deptId)}`);
  }
  if (deptId !== pos.deptId) {
    fail(ERROR_CODE.ORG_MOVE_FORBIDDEN, `position move is not supported: ${pos.id} -> ${deptId}`, pos.id);
  }
  if (!scope.deptIds.includes(deptId)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `department out of scope: ${deptId}`);
  // D12 修订：受保护职位（关联超管角色）档位锁定 4 档；普通职位不可升为 4 档且档位须严格小于本人档位
  const isProtected = pos.id === protectedPositionIdOf(db) || pos.roleId === SUPERADMIN_ROLE_ID;
  if (isProtected) {
    if (rank !== 4) fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, "superadmin-linked position rank must be 4", pos.id);
  } else {
    if (rank === 4) fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, "cannot promote position to superadmin rank", pos.id);
    if (rank >= scope.maxRank) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `rank must be lower than ${scope.maxRank}`);
  }
  if (db.positions.some((p) => p.id !== pos.id && p.deptId === deptId && p.name === name)) {
    fail(ERROR_CODE.POS_NAME_TAKEN, `position name taken in dept: ${name}`);
  }
  pos.name = name;
  pos.deptId = deptId;
  pos.rank = rank;
  return { id: pos.id };
}

export function deletePos(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string } {
  const scope = requireScope(db, ctx);
  const id = idOf(args);
  const idx = db.positions.findIndex((p) => p.id === id);
  if (idx < 0) fail(ERROR_CODE.NOT_FOUND, `position not found: ${id}`, id);
  if (id === protectedPositionIdOf(db)) fail(ERROR_CODE.SUPERADMIN_LINK_PROTECTED, `cannot delete superadmin position: ${id}`, id);
  if (!scope.positionIds.includes(id)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `position out of scope: ${id}`);
  if (db.employees.some((e) => e.positionId === id)) fail(ERROR_CODE.POS_IN_USE, `position has employees: ${id}`, id);
  if (db.employeeAudits.some((a) => a.data !== null && a.data.positionId === id)) {
    fail(ERROR_CODE.POS_IN_USE, `position referenced by pending employee audit: ${id}`, id);
  }
  db.positions.splice(idx, 1);
  return { id };
}

// ── 职位 ↔ 角色 1:1 关联 ──
/** 职位侧关联（pos.bindRole）：受保护职位（超管关联）不可在职位侧改关联（只能在角色侧移动超管角色）；
 *  roleId 不得为 role-superadmin；角色须未删除且未被其他职位关联。 */
export function bindPositionRole(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string; roleId: string | null } {
  const a = (args ?? {}) as { id?: unknown; roleId?: unknown };
  const scope = requireScope(db, ctx);
  const id = idOf(a);
  const pos = db.positions.find((p) => p.id === id);
  if (!pos) fail(ERROR_CODE.NOT_FOUND, `position not found: ${id}`, id);
  if (!scope.positionIds.includes(pos.id)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `position out of scope: ${pos.id}`);
  if (pos.id === protectedPositionIdOf(db) || pos.roleId === SUPERADMIN_ROLE_ID) {
    fail(ERROR_CODE.SUPERADMIN_LINK_PROTECTED, `position linked to superadmin is protected: ${pos.id}`, pos.id);
  }
  // D12 修订：4 档职位只能由超管在角色页关联超管角色，不可从职位侧关联任何角色
  if (pos.rank === 4) {
    fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, `superadmin-rank position cannot bind role from position side: ${pos.id}`, pos.id);
  }
  const raw = a.roleId;
  if (raw === null || raw === undefined || raw === "") {
    pos.roleId = null;
    return { id: pos.id, roleId: null };
  }
  if (typeof raw !== "string") fail(ERROR_CODE.POSITION_ROLE_TAKEN, "roleId must be string|null");
  if (raw === SUPERADMIN_ROLE_ID) fail(ERROR_CODE.SUPERADMIN_LINK_PROTECTED, "superadmin role can only be moved from role side", pos.id);
  const role = db.roles.find((r) => r.id === raw);
  if (!role || role.deleted) fail(ERROR_CODE.NOT_FOUND, `role not found: ${raw}`, raw);
  // D12 修订：非超管只能操作自己可管理的角色（防止把高权限角色绑到低范围职位）
  if (!canManageRole(ctx.user, role)) fail(ERROR_CODE.ROLE_OUT_OF_SCOPE, `role out of scope: ${role.id}`, role.id);
  if (db.positions.some((p) => p.id !== pos.id && p.roleId === raw)) {
    fail(ERROR_CODE.POSITION_ROLE_TAKEN, `role already linked to another position: ${raw}`, raw);
  }
  pos.roleId = raw;
  return { id: pos.id, roleId: raw };
}

/** 角色侧关联（role.bindPosition）：role-superadmin 不可取消关联（只能移动职位）；非超管不可操作超管角色
 *  或超管关联职位；目标职位须未关联其他角色或在范围内。绑定新职位时清除该角色旧职位（原子）。 */
export function bindRolePosition(db: FactoryDb, ctx: CommandContext, args: unknown): { id: string; positionId: string | null } {
  const a = (args ?? {}) as { id?: unknown; positionId?: unknown };
  const id = idOf(a);
  const role = db.roles.find((r) => r.id === id);
  if (!role || role.deleted) fail(ERROR_CODE.NOT_FOUND, `role not found: ${id}`, id);
  // D12 修订：非超管只能移动自己可管理的角色（role-superadmin 由仅超管规则单独保护）
  if (role.id !== SUPERADMIN_ROLE_ID && !canManageRole(ctx.user, role)) {
    fail(ERROR_CODE.ROLE_OUT_OF_SCOPE, `role out of scope: ${role.id}`, role.id);
  }
  const scope = requireScope(db, ctx);
  const isSuper = isSuperadminUser(ctx.user);
  const raw = a.positionId;
  const clearing = raw === null || raw === undefined || raw === "";
  if (role.id === SUPERADMIN_ROLE_ID) {
    if (clearing) fail(ERROR_CODE.SUPERADMIN_LINK_PROTECTED, "cannot unlink superadmin role", role.id);
    if (!isSuper) fail(ERROR_CODE.SUPERADMIN_LINK_PROTECTED, "only superadmin can move superadmin role", role.id);
  }
  if (clearing) {
    clearRolePositions(db, role.id);
    return { id: role.id, positionId: null };
  }
  if (typeof raw !== "string") fail(ERROR_CODE.POSITION_ROLE_TAKEN, "positionId must be string|null");
  const target = db.positions.find((p) => p.id === raw);
  if (!target) fail(ERROR_CODE.NOT_FOUND, `position not found: ${raw}`, raw);
  if (!scope.positionIds.includes(target.id)) fail(ERROR_CODE.ORG_SCOPE_FORBIDDEN, `position out of scope: ${target.id}`);
  if (!isSuper && target.id === protectedPositionIdOf(db)) {
    fail(ERROR_CODE.SUPERADMIN_LINK_PROTECTED, `position linked to superadmin is protected: ${target.id}`, target.id);
  }
  // D12 修订：超管角色只能关联 4 档（厂长档）职位；4 档职位只能关联超管角色
  if (role.id === SUPERADMIN_ROLE_ID) {
    if (target.rank !== 4) {
      fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, `superadmin role must bind superadmin-rank position: ${target.id}`, target.id);
    }
  } else if (target.rank === 4) {
    fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, `superadmin-rank position can only bind superadmin role: ${target.id}`, target.id);
  }
  if (target.roleId !== null && target.roleId !== role.id) {
    fail(ERROR_CODE.POSITION_ROLE_TAKEN, `position already linked to another role: ${target.id}`, target.id);
  }
  clearRolePositions(db, role.id);
  target.roleId = role.id;
  return { id: role.id, positionId: target.id };
}

/** 清除某角色的全部职位关联（删除角色时清理 / 角色改绑前清旧） */
export function clearRolePositions(db: FactoryDb, roleId: string): void {
  for (const p of db.positions) {
    if (p.roleId === roleId) p.roleId = null;
  }
}
