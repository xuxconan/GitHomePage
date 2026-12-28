// 权限点与命令面映射（D13 的落地机制）：COMMAND_PERMISSION 以 satisfies 锁定
// "每个命令必须配权限点"——新增命令漏配直接编译报错，权限清单零遗漏由类型系统保证。
// auth.* / sms.send / query.list 免权限点（分级清单见架构文档 §4.7，与领域文档 §2.11 对应）。
import type { CommandType } from "../dtos";
import type { DataScope, Role, SessionUser, User } from "./types";

/** 权限点类别（领域文档 v1.7 三类）：菜单结构点 / 页面访问点 / 接口操作点 */
export type PermissionKind = "menu" | "page" | "api";

/**
 * 权限目录的一行（领域文档 v2.4/D34）——菜单与接口共用同一清单，仍是扁平数组：
 * - parent：上级编码，权限树由它组装（每个权限点只有一个上级，不交叉；数组顺序即树的先序）；
 * - dependsOn：依赖权限——要有 X 就必须同时有 Y，可以跨树枝；
 * - management：管理类，只能授予层级 ≥ 2 的角色（D32 授予守卫）；
 * - superadminOnly：超管专属，不可授予任何角色——由数据标出，守卫不写死清单。
 */
export interface PermissionDef {
  readonly code: string;
  readonly name: string;
  readonly parent: string | null; // 系统菜单点没有上级
  readonly kind: PermissionKind;
  readonly management: boolean;
  readonly superadminOnly: boolean;
  readonly dependsOn: readonly string[];
}

// 权限目录原始行：每行只写编码/名称/上级/类别，管理类、超管专属、依赖权限按需标注（缺省值在下方补齐）
const CATALOG_ROWS = [
  // ── ERP ──
  { code: "menu:erp", name: "ERP 系统", parent: null, kind: "menu" },
  { code: "menu:erp-purchase", name: "采购管理", parent: "menu:erp", kind: "menu", dependsOn: ["po:list"] },
  { code: "po:list", name: "采购单列表", parent: "menu:erp-purchase", kind: "page" },
  { code: "po:create", name: "新建采购单", parent: "menu:erp-purchase", kind: "api" },
  { code: "po:edit", name: "编辑采购单", parent: "menu:erp-purchase", kind: "api" },
  { code: "po:audit", name: "审核采购单", parent: "menu:erp-purchase", kind: "api" },
  { code: "po:delete", name: "删除采购单", parent: "menu:erp-purchase", kind: "api" },
  { code: "po:receive", name: "采购收货", parent: "menu:erp-purchase", kind: "api" },
  { code: "po:archive", name: "归档采购单", parent: "menu:erp-purchase", kind: "api" },
  { code: "menu:erp-sales", name: "销售管理", parent: "menu:erp", kind: "menu", dependsOn: ["so:list"] },
  { code: "so:list", name: "销售单列表", parent: "menu:erp-sales", kind: "page" },
  { code: "so:create", name: "新建销售单", parent: "menu:erp-sales", kind: "api" },
  { code: "so:edit", name: "编辑销售单", parent: "menu:erp-sales", kind: "api" },
  { code: "so:audit", name: "审核销售单", parent: "menu:erp-sales", kind: "api" },
  { code: "so:delete", name: "删除销售单", parent: "menu:erp-sales", kind: "api" },
  { code: "so:ship", name: "销售发货", parent: "menu:erp-sales", kind: "api" },
  { code: "so:archive", name: "归档销售单", parent: "menu:erp-sales", kind: "api" },
  { code: "menu:erp-production", name: "生产管理", parent: "menu:erp", kind: "menu", dependsOn: ["mo:list"] },
  { code: "mo:list", name: "生产订单列表", parent: "menu:erp-production", kind: "page" },
  { code: "mo:create", name: "新建生产订单", parent: "menu:erp-production", kind: "api" },
  { code: "mo:edit", name: "编辑生产订单", parent: "menu:erp-production", kind: "api" },
  { code: "mo:audit", name: "审核生产订单", parent: "menu:erp-production", kind: "api" },
  { code: "mo:delete", name: "删除生产订单", parent: "menu:erp-production", kind: "api" },
  { code: "mo:release", name: "下达生产订单", parent: "menu:erp-production", kind: "api" },
  { code: "mo:cancel", name: "取消生产订单", parent: "menu:erp-production", kind: "api" },
  { code: "mo:archive", name: "归档生产订单", parent: "menu:erp-production", kind: "api" },
  { code: "menu:erp-inventory", name: "库存管理", parent: "menu:erp", kind: "menu", dependsOn: ["inventory:list"] },
  { code: "inventory:list", name: "库存查询", parent: "menu:erp-inventory", kind: "page" },
  // ── MES ──
  { code: "menu:mes", name: "MES 系统", parent: null, kind: "menu" },
  { code: "menu:mes-workorder", name: "工单管理", parent: "menu:mes", kind: "menu", dependsOn: ["wo:list"] },
  { code: "wo:list", name: "工单列表", parent: "menu:mes-workorder", kind: "page" },
  { code: "wo:execute", name: "工单执行", parent: "menu:mes-workorder", kind: "page" },
  { code: "wo:create", name: "新建工单", parent: "menu:mes-workorder", kind: "api" },
  { code: "wo:pick", name: "工单领料", parent: "menu:mes-workorder", kind: "api" },
  { code: "wo:start", name: "工单开工", parent: "menu:mes-workorder", kind: "api" },
  { code: "wo:report", name: "工单报工", parent: "menu:mes-workorder", kind: "api" },
  { code: "wo:cancel", name: "取消工单", parent: "menu:mes-workorder", kind: "api" },
  { code: "menu:mes-equipment", name: "设备管理", parent: "menu:mes", kind: "menu", dependsOn: ["eq:list"] },
  { code: "eq:list", name: "设备列表", parent: "menu:mes-equipment", kind: "page" },
  { code: "eq:maintain", name: "设备维护", parent: "menu:mes-equipment", kind: "api" },
  { code: "eq:resume", name: "维护恢复", parent: "menu:mes-equipment", kind: "api" },
  // ── PLM ──
  { code: "menu:plm", name: "PLM 系统", parent: null, kind: "menu" },
  { code: "menu:plm-product", name: "产品管理", parent: "menu:plm", kind: "menu", dependsOn: ["bom:list"] },
  { code: "bom:list", name: "BOM 版本", parent: "menu:plm-product", kind: "page" },
  { code: "menu:plm-eco", name: "变更管理", parent: "menu:plm", kind: "menu", dependsOn: ["eco:list"] },
  { code: "eco:list", name: "变更单列表", parent: "menu:plm-eco", kind: "page" },
  { code: "eco:create", name: "新建变更单", parent: "menu:plm-eco", kind: "api" },
  { code: "eco:submit", name: "提交变更单", parent: "menu:plm-eco", kind: "api" },
  { code: "eco:approve", name: "批准变更单", parent: "menu:plm-eco", kind: "api" },
  { code: "eco:reject", name: "驳回变更单", parent: "menu:plm-eco", kind: "api" },
  { code: "eco:release", name: "发布变更单", parent: "menu:plm-eco", kind: "api" },
  { code: "eco:cancel", name: "取消变更单", parent: "menu:plm-eco", kind: "api" },
  // ── SYS（S0 更名，2026-12-24：原 HRM——账户与角色管理本质是系统管理，非人力资源；整系统更名并移至入口末位。
  //    资源/接口权限点 user:* / role:* / permission:list 编码保持不变，仅菜单结构点随系统更名；
  //    管理类口径不变：三个菜单点与资源点为管理类，查看密码例外——超管专属）──
  { code: "menu:sys", name: "SYS 系统", parent: null, kind: "menu", management: true },
  { code: "menu:sys-account", name: "账户管理", parent: "menu:sys", kind: "menu", management: true, dependsOn: ["user:list", "role:list"] },
  { code: "user:list", name: "账户列表", parent: "menu:sys-account", kind: "page", management: true },
  { code: "user:create", name: "新建账户", parent: "menu:sys-account", kind: "api", management: true },
  { code: "user:edit", name: "编辑账户（含重置密码）", parent: "menu:sys-account", kind: "api", management: true },
  { code: "user:delete", name: "删除账户", parent: "menu:sys-account", kind: "api", management: true },
  // 查看密码（D39，仅演示环境）：超管专属——密码密文经 user.revealPassword 解密返回，只有内置超管经通配持有；不标管理类（超管专属已不可授予任何角色）
  { code: "user:reveal", name: "查看密码", parent: "menu:sys-account", kind: "api", superadminOnly: true },
  { code: "menu:sys-role", name: "角色管理", parent: "menu:sys", kind: "menu", management: true, dependsOn: ["role:list", "permission:list"] },
  { code: "role:list", name: "角色列表", parent: "menu:sys-role", kind: "page", management: true },
  { code: "role:create", name: "新建角色", parent: "menu:sys-role", kind: "api", management: true },
  { code: "role:edit", name: "编辑角色", parent: "menu:sys-role", kind: "api", management: true },
  { code: "role:delete", name: "删除角色", parent: "menu:sys-role", kind: "api", management: true },
  // 部门管理（D12，2026-12-28）：与角色页面同准入（管理类）；范围由账号角色关联职位决定（未关联职位只读，
  // 已关联只能操作自己职位以下：部门子树 + rank 严格小于；超管可编辑自身关联职位且超管关联受保护）
  { code: "menu:sys-dept", name: "部门管理", parent: "menu:sys", kind: "menu", management: true, dependsOn: ["dept:list"] },
  { code: "dept:list", name: "部门与职位", parent: "menu:sys-dept", kind: "page", management: true },
  { code: "dept:manage", name: "组织管理操作", parent: "menu:sys-dept", kind: "api", management: true },
  // 权限查询页只对超管可见：靠它所在的菜单组超管专属；permission:list 本身不是——角色权限的显示与选择都要查目录
  { code: "menu:sys-permission", name: "权限管理", parent: "menu:sys", kind: "menu", superadminOnly: true, dependsOn: ["permission:list"] },
  { code: "permission:list", name: "权限查询", parent: "menu:sys-permission", kind: "page" },
  // sys:reset：预留权限点（前端暂无调用方）——规划中的服务端 GUI（模拟终端）的重置入口，勿因"零引用"删除；系统级命令随更名归位 menu:sys
  { code: "sys:reset", name: "重置演示数据", parent: "menu:sys", kind: "api", superadminOnly: true },
  // ── SYS 监控审计（S1，2026-12-24 用户裁决）：可见性分野——
  //    交易监控 = 管理员以上（管理类，可授予层级 ≥ 2 角色；种子经 SYS_MANAGEMENT 授予同批管理角色）；
  //    操作日志 = 仅超管（比权限管理组更严：菜单组与页面点双双超管专属——审计数据无任何非超管消费方）
  { code: "menu:sys-tx", name: "交易监控", parent: "menu:sys", kind: "menu", management: true, dependsOn: ["tx:view"] },
  { code: "tx:view", name: "交易总览", parent: "menu:sys-tx", kind: "page", management: true },
  { code: "menu:sys-log", name: "操作日志", parent: "menu:sys", kind: "menu", superadminOnly: true, dependsOn: ["log:list"] },
  { code: "log:list", name: "日志查询", parent: "menu:sys-log", kind: "page", superadminOnly: true },
  // ── DTWIN / GIS（d8 数字孪生大屏，2026-12-13）：能力展示大屏，全员可见——
  //    权限点正式登记，8 个非超管种子角色各持两系统子树（seed.ts）；无新增命令，COMMAND_PERMISSION 不动
  { code: "menu:dtwin", name: "数字孪生系统", parent: null, kind: "menu", dependsOn: ["dtwin:view"] },
  { code: "menu:dtwin-screen", name: "数字孪生", parent: "menu:dtwin", kind: "menu", dependsOn: ["dtwin:view"] },
  { code: "dtwin:view", name: "数字孪生大屏", parent: "menu:dtwin-screen", kind: "page" },
  // G4b（2026-12-23 用户裁决）：GIS 与运货单强关联——menu:gis 依赖 shipment:list（I18 依赖封闭：
  // 授予 GIS 菜单必须同时授运货单列表权限，"没有运货单列表权限就没有 GIS 菜单权限"在授权面成立；
  // 种子角色经 subtreeOf("menu:gis") 自动同时持有两者）
  { code: "menu:gis", name: "GIS 物流系统", parent: null, kind: "menu", dependsOn: ["gis:view", "shipment:list"] },
  { code: "menu:gis-map", name: "物流展示", parent: "menu:gis", kind: "menu", dependsOn: ["gis:view"] },
  { code: "gis:view", name: "物流地图", parent: "menu:gis-map", kind: "page" },
  { code: "menu:gis-shipment", name: "运货管理", parent: "menu:gis", kind: "menu", dependsOn: ["shipment:list"] },
  { code: "shipment:list", name: "运货单列表", parent: "menu:gis-shipment", kind: "page" },
  // ── HRM（H1 实体化 + H2 页面，2026-12-25）：雇员主档/部门/职位三实体在此域，占位页（hr:view，S0）退役。
  //    准入规则（用户裁决）：员工数据由人事部门处理——其他部门管理员收回，仅"更上级的管理员"
  //    （业务经理 level 3）与人事管理员持有；超管经通配天然可见。种子经 HR_SUBTREE 授予。
  //    employee:list 自 menu:sys 归队本域（DTWIN 宿舍数据接口与员工档案同源；投影含薪水，准入随 HRM 收口）。
  { code: "menu:hrm", name: "HRM 系统", parent: null, kind: "menu", management: true, dependsOn: ["emp:list"] },
  { code: "menu:hrm-home", name: "员工管理", parent: "menu:hrm", kind: "menu", management: true, dependsOn: ["emp:list"] },
  { code: "employee:list", name: "员工列表", parent: "menu:hrm", kind: "api" },
  { code: "emp:list", name: "员工档案", parent: "menu:hrm-home", kind: "page", management: true },
  { code: "emp:create", name: "录入员工", parent: "menu:hrm-home", kind: "api", management: true },
  // 人事变动审批流（D10，2026-12-27，职责分离决议 #2）：编辑/辞退归人事管理员+超管，审批归业务经理+超管
  //（种子按角色拆分授予）；变动经 employeeAudits 待审批单生效——通过才覆盖员工行，驳回还原/真删
  { code: "emp:edit", name: "编辑员工", parent: "menu:hrm-home", kind: "api", management: true },
  { code: "emp:dismiss", name: "辞退员工", parent: "menu:hrm-home", kind: "api", management: true },
  { code: "emp:audit", name: "审批人事变动", parent: "menu:hrm-home", kind: "api", management: true },
  // ── HRM 考勤（D10，2026-12-27）：考勤数据与考勤页强关联（att:list 把守 attendances 查询资源，
  //    两页面点 dependsOn 均含 att:list 依赖封闭同 GIS 先例）；准入随 HR_SUBTREE（人事 + 更上级 + 超管）
  { code: "menu:hrm-att", name: "考勤管理", parent: "menu:hrm", kind: "menu", management: true, dependsOn: ["att:list"] },
  { code: "att:list", name: "考勤记录", parent: "menu:hrm-att", kind: "page", management: true },
  { code: "att:status", name: "考勤状态", parent: "menu:hrm-att", kind: "page", management: true, dependsOn: ["att:list"] },
  // ── ESS · 个人工作台（S3，2026-12-25）：全员可见（同 DTWIN/GIS 能力展示先例，种子经 subtreeOf 全员授予）——
  //    工作台/通知中心是个人视图，页面权限点只把守菜单可见性；通知数据接口（query notifications）与
  //    notif.* 自助命令免权限点（self-scope 恒按会话身份收窄，见 notification.service/query.service）
  { code: "menu:portal", name: "ESS 系统", parent: null, kind: "menu", dependsOn: ["workbench:view", "notif:view", "leave:apply", "leave:list", "leave:approve"] },
  { code: "menu:portal-workbench", name: "工作台", parent: "menu:portal", kind: "menu", dependsOn: ["workbench:view"] },
  { code: "workbench:view", name: "个人工作台", parent: "menu:portal-workbench", kind: "page" },
  { code: "menu:portal-notif", name: "消息通知", parent: "menu:portal", kind: "menu", dependsOn: ["notif:view"] },
  { code: "notif:view", name: "通知中心", parent: "menu:portal-notif", kind: "page" },
  // ── ESS 请假（D11，2026-12-27）：全员可见（种子经 PORTAL_SHOWCASE=subtreeOf 自动授予）；三页点均非管理类；
  //    申请/审批的命令权限复用同名页面点（审批资格由请假单 leaderId 身份校验，非权限点区分）──
  { code: "menu:portal-leave", name: "请假管理", parent: "menu:portal", kind: "menu", dependsOn: ["leave:apply", "leave:list", "leave:approve"] },
  { code: "leave:apply", name: "请假申请", parent: "menu:portal-leave", kind: "page" },
  { code: "leave:list", name: "请假单列表", parent: "menu:portal-leave", kind: "page" },
  { code: "leave:approve", name: "请假审批", parent: "menu:portal-leave", kind: "page" },
] as const;

export type Permission = (typeof CATALOG_ROWS)[number]["code"];

/** 权限目录：领域文档 D34 的落地（单一事实源，Permission 类型与码表由它派生） */
export const PERMISSION_CATALOG: readonly PermissionDef[] = CATALOG_ROWS.map((row) => ({
  management: false,
  superadminOnly: false,
  dependsOn: [],
  ...row,
}));

/** 权限编码 → 目录行 */
export const PERMISSION_MAP: ReadonlyMap<string, PermissionDef> = new Map(PERMISSION_CATALOG.map((p) => [p.code, p]));

/** 权限编码所在的系统（沿 parent 链走到顶；不在目录内返回 null） */
export function rootOf(code: string): string | null {
  let cur = PERMISSION_MAP.get(code);
  while (cur?.parent) cur = PERMISSION_MAP.get(cur.parent);
  return cur?.code ?? null;
}

/** 某系统菜单点之下的全部权限点（含自身，按目录顺序；不含超管专属）——种子取"某系统全部"用 */
export function subtreeOf(system: string): Permission[] {
  return PERMISSION_CATALOG.filter((p) => rootOf(p.code) === system && !p.superadminOnly).map((p) => p.code as Permission);
}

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
  "user.create": "user:create",
  "user.update": "user:edit",
  "user.resetPassword": "user:edit", // 重置密码复用 user:edit（D33/D36）
  "user.delete": "user:delete",
  "user.revealPassword": "user:reveal", // 查看密码：超管专属（D39，仅演示环境）
  "role.create": "role:create",
  "role.update": "role:edit",
  "role.delete": "role:delete",
  "emp.create": "emp:create", // H1：人事录入员工（随机展示字段服务端生成）
  "emp.update": "emp:edit", // D10：档案编辑提案（走待审批，通过才应用）
  "emp.dismiss": "emp:dismiss", // D10：辞退提案（走待审批，通过置已离职归档）
  "emp.audit": "emp:audit", // D10：人事变动审批裁决（职责分离，决议 #2）
  "leave.apply": "leave:apply", // D11：请假申请（ESS 全体持 ESS 子树）
  "leave.audit": "leave:approve", // D11：直属领导审批（资格由单据 leaderId 身份校验）
  // D12 组织管理：统一由 dept:manage 把守（管理类；范围由账号角色关联职位在 handler 校验）
  "dept.create": "dept:manage",
  "dept.update": "dept:manage",
  "dept.delete": "dept:manage",
  "pos.create": "dept:manage",
  "pos.update": "dept:manage",
  "pos.delete": "dept:manage",
  "pos.bindRole": "dept:manage",
  "role.bindPosition": "dept:manage",
} as const satisfies Record<CommandType, Permission>;

/** 免登录方法（未登录语义，领域文档 §2.11；handshake 属传输层不在命令面）——transport 路由免 token 校验的唯一清单（v1.2-r20 消重） */
export const UNAUTHENTICATED_METHODS = ["auth.login", "sms.send"] as const;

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

/** 操作者是否拥有给定的全部权限点（通配 ["*"] 恒通过）——授权上限与全覆盖规则共用的判定 */
export function ownsAll(user: SessionUser, codes: readonly string[]): boolean {
  return codes.every((p) => hasPermission(user, p as Permission));
}

/** 账户所挂的现存角色（roleIds 中找不到的 id 忽略） */
export function rolesOf(account: Pick<User, "roleIds">, roles: readonly Role[]): Role[] {
  return account.roleIds.map((id) => roles.find((r) => r.id === id)).filter((r): r is Role => r !== undefined);
}

/** 层级取最高（D32）：角色的 level、账户层级共用；无角色为 0 */
export function levelOf(roles: readonly Role[]): number {
  return roles.reduce((highest, r) => Math.max(highest, r.level), 0);
}

/** 可管理的角色（D32 全覆盖规则）：层级严格低于操作者，且权限全被操作者拥有——
 *  系统管理员只拥有本系统的权限，所以管不了别的系统的角色；子集关系只存在于"谁管谁"这一对上 */
export function canManageRole(user: SessionUser, role: Role): boolean {
  return role.level < user.level && ownsAll(user, role.permissions);
}

/** 可管理的账户：所挂角色全部可管理（无角色的账户任何管理层都可管理）——
 *  能重置某账户的密码就等于能冒用它，所以账户的管理范围跟着角色走，不能只看层级 */
export function canManageAccount(user: SessionUser, account: Pick<User, "roleIds">, roles: readonly Role[]): boolean {
  return rolesOf(account, roles).every((r) => canManageRole(user, r));
}

/** 账户层级（D32）：所挂现存角色的最高 level，无角色为 0 */
export function accountLevelOf(account: Pick<User, "roleIds">, roles: readonly Role[]): number {
  return levelOf(rolesOf(account, roles));
}

/** 登录成功后由用户 + 角色解析会话快照（架构文档 §4.1：权限/数据范围登录时固化；层级 = 所挂角色最高 level，D32） */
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
    level: levelOf(roles), // 账户层级：无角色为 0
  };
}
