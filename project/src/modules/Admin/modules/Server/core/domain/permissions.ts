// 权限点与命令面映射（D13 的落地机制）：COMMAND_PERMISSION 以 satisfies 锁定
// "每个命令必须配权限点"——新增命令漏配直接编译报错，权限清单零遗漏由类型系统保证。
// auth.* / sms.send / query.list 免权限点（分级清单见架构文档 §4.7，与领域文档 §2.11 对应）。
import type { CommandType } from "../dtos";
import type { DataScope, Role, SessionUser, User } from "./types";

// 权限字符串表（领域文档 v1.8/D23：三类共 56 项）——菜单与接口共用同一清单
export const PERMISSIONS = [
  // 接口操作点（33）
  "po:create", "po:edit", "po:audit", "po:delete", "po:receive", "po:archive",
  "so:create", "so:edit", "so:audit", "so:delete", "so:ship", "so:archive",
  "mo:create", "mo:edit", "mo:audit", "mo:delete", "mo:release", "mo:cancel", "mo:archive",
  "wo:create", "wo:pick", "wo:start", "wo:report", "wo:cancel",
  "eco:create", "eco:submit", "eco:approve", "eco:reject", "eco:release", "eco:cancel",
  "eq:maintain", "eq:resume",
  "sys:reset",
  // 页面访问点（10）
  "po:list", "so:list", "mo:list", "inventory:list",
  "wo:list", "wo:execute", "eq:list",
  "bom:list", "eco:list",
  "hrm:list",
  // 菜单结构点（13：4 系统组 + 9 业务域组）
  "menu:erp", "menu:erp-purchase", "menu:erp-sales", "menu:erp-production", "menu:erp-inventory",
  "menu:mes", "menu:mes-workorder", "menu:mes-equipment",
  "menu:plm", "menu:plm-product", "menu:plm-eco",
  "menu:hrm", "menu:hrm-staff",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const COMMAND_PERMISSION = {
  "po.create": "po:create",
  "po.update": "po:edit",
  "po.audit": "po:audit",
  "po.delete": "po:delete",
  "po.receive": "po:receive",
  "po.archive": "po:archive",
  "so.create": "so:create",
  "so.update": "so:edit",
  "so.audit": "so:audit",
  "so.delete": "so:delete",
  "so.ship": "so:ship",
  "so.archive": "so:archive",
  "mo.create": "mo:create",
  "mo.update": "mo:edit",
  "mo.audit": "mo:audit",
  "mo.delete": "mo:delete",
  "mo.release": "mo:release",
  "mo.cancel": "mo:cancel",
  "mo.archive": "mo:archive",
  "wo.create": "wo:create",
  "wo.pick": "wo:pick",
  "wo.start": "wo:start",
  "wo.report": "wo:report",
  "wo.cancel": "wo:cancel",
  "eco.create": "eco:create",
  "eco.submit": "eco:submit",
  "eco.approve": "eco:approve",
  "eco.reject": "eco:reject",
  "eco.release": "eco:release",
  "eco.cancel": "eco:cancel",
  "eq.maintain": "eq:maintain",
  "eq.resume": "eq:resume",
  "sys.reset": "sys:reset",
} as const satisfies Record<CommandType, Permission>;

/** 免登录方法（未登录语义，领域文档 §2.11；handshake 属传输层不在命令面） */
export const UNAUTHENTICATED_METHODS = ["auth.login", "sms.send"] as const;
/** 免权限点但需登录态（无会话时 auth.currentUser 幂等返回成功） */
export const SESSION_METHODS = ["auth.logout", "auth.currentUser", "query.list"] as const;

/** 功能权限校验（拦纵向越权）：["*"] 通配，superadmin 恒通过 */
export function hasPermission(user: SessionUser | null, permission: Permission): boolean {
  if (!user) return false;
  return user.permissions.includes("*") || user.permissions.includes(permission);
}

/** 数据权限取宽：用户挂多角色时 all > department > own（领域文档 §2.11） */
const SCOPE_WIDTH: Record<DataScope, number> = { own: 1, department: 2, all: 3 };

export function widestDataScope(scopes: readonly DataScope[]): DataScope {
  return scopes.reduce<DataScope>((widest, scope) => (SCOPE_WIDTH[scope] > SCOPE_WIDTH[widest] ? scope : widest), "own");
}

/** 登录成功后由用户 + 角色解析会话快照（架构文档 §4.1：权限/数据范围登录时固化） */
export function buildSessionUser(user: User, roles: readonly Role[]): SessionUser {
  const permissions = new Set<string>();
  for (const role of roles) {
    for (const p of role.permissions) permissions.add(p);
  }
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    roleIds: [...user.roleIds],
    permissions: [...permissions],
    dataScope: widestDataScope(roles.map((r) => r.dataScope)),
  };
}
