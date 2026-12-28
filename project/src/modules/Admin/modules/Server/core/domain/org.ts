// 组织域（D12）：部门树子树范围与"自己职位以下"范围计算（纯函数，命令与查询共用）。
// 范围口径（用户裁决）：未关联职位 → hasPosition=false（只读）；已关联 → 取 rank 最高关联职位为基准 P，
// 可操作部门 = P.deptId 的部门子树（含自身）；可操作职位 = 子树内 rank 严格小于 P.rank 的职位；
// 超管特例（D12 修订）：超管范围恒为全部门 + 全职位（含 4 档厂长职位），不随关联职位所在部门/档位收缩；
// 超管关联的受保护职位对其他管理员始终不可操作。
import type { DeptScope, FactoryDb, Position, SessionUser } from "./types";

export const SUPERADMIN_ROLE_ID = "role-superadmin";

/** 超管判定：会话权限含通配 "*"（种子仅 role-superadmin） */
export function isSuperadminUser(user: SessionUser): boolean {
  return user.permissions.includes("*");
}

/** 部门子树（含自身）：沿 parentId 向下展开（防环） */
export function deptSubtreeIds(db: Pick<FactoryDb, "departments">, rootId: string): string[] {
  if (!db.departments.some((d) => d.id === rootId)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    for (const d of db.departments) {
      if (d.parentId === id) stack.push(d.id);
    }
  }
  return out;
}

/** 超管角色关联的职位 id（"" = 无）：受保护职位——不可取消超管关联、不可删、非超管不可操作 */
export function protectedPositionIdOf(db: Pick<FactoryDb, "positions">): string {
  return db.positions.find((p) => p.roleId === SUPERADMIN_ROLE_ID)?.id ?? "";
}

/** 某账号当前关联的职位列表（角色↔职位 1:1，按账号角色取关联职位） */
export function linkedPositionsOf(db: Pick<FactoryDb, "positions">, user: SessionUser): Position[] {
  const roleIds = new Set(user.roleIds);
  return db.positions.filter((p) => p.roleId !== null && roleIds.has(p.roleId));
}

/** 部门管理操作范围（D12 用户裁决：严格小于 + 超管自身关联特例） */
export function deptScopeOf(db: Pick<FactoryDb, "departments" | "positions">, user: SessionUser): DeptScope {
  const isSuperadmin = isSuperadminUser(user);
  const protectedPositionId = protectedPositionIdOf(db);
  const linked = linkedPositionsOf(db, user);
  const sorted = [...linked].sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
  const base = sorted[0];
  if (!base) {
    return { hasPosition: false, isSuperadmin, deptIds: [], positionIds: [], maxRank: 0, protectedPositionId };
  }
  // D12 修订：超管范围恒为全部门 + 全职位（含 4 档厂长职位），不受基准职位的部门/档位限制
  if (isSuperadmin) {
    return {
      hasPosition: true,
      isSuperadmin: true,
      deptIds: db.departments.map((d) => d.id),
      positionIds: db.positions.map((p) => p.id),
      maxRank: 4,
      protectedPositionId,
    };
  }
  const deptIds = deptSubtreeIds(db, base.deptId);
  const deptSet = new Set(deptIds);
  // 严格小于本人档位（同档同事不可互改/互解关联）；受保护职位对非超管不可操作
  const allowed = db.positions.filter((p) => deptSet.has(p.deptId) && p.rank < base.rank && p.id !== protectedPositionId);
  return {
    hasPosition: true,
    isSuperadmin: false,
    deptIds,
    positionIds: [...new Set(allowed.map((p) => p.id))],
    maxRank: base.rank,
    protectedPositionId,
  };
}
