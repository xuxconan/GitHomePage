// 命令总线（架构文档 §4.2）：领域文档 §3.8 七步管线的唯一实现处。
// 全部业务命令 handler 按冻结转移表实现（D2）：守卫先行、副作用在后、任一校验失败零副作用；
// 横向数据权限（own）在定位目标单据时统一执行；【自动】转移在命令事务尾部检查。
import type { BusinessResult, CommandContext, CommandType } from "../dtos";
import { ok } from "../dtos";
import { buildSeedDb } from "../data/seed";
import { employeeNoOf } from "../domain/employee";
import { ERROR_CODE, fail, isDomainError, type BusinessErrorCode } from "../domain/error-codes";
import {
  canManageAccount,
  canManageRole,
  COMMAND_PERMISSION,
  hasPermission,
  ownsAll,
  PERMISSION_MAP,
  type Permission,
} from "../domain/permissions";
import { AUTO_TRANSITIONS, TRANSITIONS } from "../domain/transitions";
import {
  PHONE_PATTERN,
  type Bom,
  type BomLine,
  type DataScope,
  type EcoStatus,
  type Employee,
  type EmployeeDraft,
  type FactoryDb,
  type MaterialType,
  type ProductionOrderStatus,
  type Role,
  type SessionUser,
  type User,
  type WorkOrderStatus,
} from "../domain/types";
import type { InventoryServiceApi } from "./inventory.service";
import { completeShipmentsForPo, upsertShipmentForPo } from "./shipment.service";
import {
  applyLeave,
  auditLeave,
  invalidatePendingLeavesAwaitingLeader,
  invalidatePendingLeavesOfEmployee,
} from "./leave.service";
import { SUPERADMIN_ROLE_ID } from "../domain/org";
import { leaderCandidateProblem } from "../domain/leader";
import {
  bindPositionRole,
  bindRolePosition,
  clearRolePositions,
  createDept,
  createPos,
  deleteDept,
  deletePos,
  updateDept,
  updatePos,
} from "./org.service";
import {
  appendAccountLinkRequest,
  completeAccountLink,
  createAutoAccount,
  reassignAccountLinkRequests,
  resolveAccountLinkLeaderUserId,
} from "./account-link.service";
import type { RoadGraph } from "./roadnet";

type CommandHandler = (ctx: CommandContext, args: unknown, db: FactoryDb) => unknown;

/** 目标型命令 → 单据清单/args id 字段/实体名（横向数据权限定位 + 转移表查表用）；
 * noTransition = 删除类命令（D22 软删除）：无目标态不进转移表，handler 手动守卫 + 专用错误码；
 * manage = 账户/角色的写命令（D32 全覆盖规则，§3.9）：目标定位后由 dispatch 统一校验管理范围。
 * 导出供 meta-test 把守登记覆盖（dispatch.spec）：漏登记的写命令将跳过目标定位 / own 数据权限 / 管理范围校验——横向越权风险 */
export const TARGET_RESOURCE: Partial<
  Record<CommandType, { list: keyof FactoryDb; entity: string; noTransition?: boolean; manage?: "user" | "role" }>
> = {
  "po.update": { list: "purchaseOrders", entity: "po" },
  "po.audit": { list: "purchaseOrders", entity: "po" },
  "po.delete": { list: "purchaseOrders", entity: "po", noTransition: true },
  "po.receive": { list: "purchaseOrders", entity: "po" },
  "po.archive": { list: "purchaseOrders", entity: "po" },
  "so.update": { list: "salesOrders", entity: "so" },
  "so.audit": { list: "salesOrders", entity: "so" },
  "so.delete": { list: "salesOrders", entity: "so", noTransition: true },
  "so.ship": { list: "salesOrders", entity: "so" },
  "so.archive": { list: "salesOrders", entity: "so" },
  "mo.update": { list: "productionOrders", entity: "mo" },
  "mo.audit": { list: "productionOrders", entity: "mo" },
  "mo.delete": { list: "productionOrders", entity: "mo", noTransition: true },
  "mo.release": { list: "productionOrders", entity: "mo" },
  "mo.cancel": { list: "productionOrders", entity: "mo" },
  "mo.archive": { list: "productionOrders", entity: "mo" },
  "wo.pick": { list: "workOrders", entity: "wo" },
  "wo.start": { list: "workOrders", entity: "wo" },
  "wo.report": { list: "workOrders", entity: "wo" },
  "wo.cancel": { list: "workOrders", entity: "wo" },
  "eco.submit": { list: "ecos", entity: "eco" },
  "eco.approve": { list: "ecos", entity: "eco" },
  "eco.reject": { list: "ecos", entity: "eco" },
  "eco.release": { list: "ecos", entity: "eco" },
  "eco.cancel": { list: "ecos", entity: "eco" },
  "eq.maintain": { list: "equipments", entity: "eq" },
  "eq.resume": { list: "equipments", entity: "eq" },
  "user.update": { list: "users", entity: "user", noTransition: true, manage: "user" },
  "user.resetPassword": { list: "users", entity: "user", noTransition: true, manage: "user" },
  "user.delete": { list: "users", entity: "user", noTransition: true, manage: "user" },
  "user.revealPassword": { list: "users", entity: "user", noTransition: true, manage: "user" },
  "role.update": { list: "roles", entity: "role", noTransition: true, manage: "role" },
  "role.delete": { list: "roles", entity: "role", noTransition: true, manage: "role" },
  // D10 人事审批流：员工无状态机不查转移表（noTransition），守卫手动（待审批互斥 8025 / 已离职只读 8027）
  "emp.update": { list: "employees", entity: "emp", noTransition: true },
  "emp.dismiss": { list: "employees", entity: "emp", noTransition: true },
  "emp.audit": { list: "employees", entity: "emp", noTransition: true },
  // D11 请假：单级直属领导审批（status pending→approved/rejected 由 handler 手动守卫 8031）
  "leave.audit": { list: "leaveRequests", entity: "leave", noTransition: true },
  // D12 组织管理：部门/职位 update/delete 与双向关联（create 无既有目标；范围/保护由 org.service 校验）
  "dept.update": { list: "departments", entity: "dept", noTransition: true },
  "dept.delete": { list: "departments", entity: "dept", noTransition: true },
  "pos.update": { list: "positions", entity: "position", noTransition: true },
  "pos.delete": { list: "positions", entity: "position", noTransition: true },
  "pos.bindRole": { list: "positions", entity: "position", noTransition: true },
  "role.bindPosition": { list: "roles", entity: "role", noTransition: true },
};

/** 事件 → args 中目标 id 的字段名（统一 id，唯一例外缺省） */
const targetIdOf = (args: unknown): string => (args as { id?: string } | undefined)?.id ?? "";

const ACTIVE_WO: readonly WorkOrderStatus[] = ["created", "picked", "in_progress"];

/** ECO 在途态（D30 自动失效的扫描对象）：approve/release 后同基线在途至多一张（I15） */
const ECO_IN_FLIGHT: readonly EcoStatus[] = ["draft", "submitted", "approved"];

export function createEngineService(
  inventory: InventoryServiceApi,
  now: () => number,
  random: () => number,
  /** 装配钩子：会话吊销（D36，engine 不反向依赖 auth）+ 路网图访问（d9 G4b 运货单路线生成用，未注入=直线兜底） */
  hooks: {
    revokeUserTokens(userId: string): void;
    getRoadNetGraph?: () => RoadGraph | null;
  } = { revokeUserTokens: () => {}, getRoadNetGraph: () => null },
) {
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const genPrice = (base: number) => round2(base * (0.9 + random() * 0.2)); // D16：基准价 ±10%
  const sameLines = (a: readonly BomLine[], b: readonly BomLine[]) =>
    a.length === b.length && a.every((la, i) => {
      const lb = b[i]!;
      return la.materialCode === lb.materialCode && la.qty === lb.qty;
    });
  const activeBomOf = (db: FactoryDb, productCode: string): Bom | undefined =>
    db.boms.find((b) => b.productCode === productCode && b.status === "active");
  const bump = (doc: { updatedAt: number }) => {
    doc.updatedAt = now();
  };

  // ── D10 人事审批流助手：create/update 共用校验矩阵；提案克隆（员工行与审批行不共享可变引用）──
  /** 员工档案字段读取与校验（同 emp.create 原矩阵；leaderId 由 readLeaderId 单独校验） */
  const readEmployeeCore = (db: FactoryDb, args: unknown): Omit<EmployeeDraft, "leaderId"> => {
    const a = (args ?? {}) as {
      name?: unknown; pinyin?: unknown; phone?: unknown; deptId?: unknown; positionId?: unknown;
      address?: unknown; age?: unknown; gender?: unknown; salary?: unknown;
      certificates?: unknown; education?: unknown;
    };
    const name = typeof a.name === "string" ? a.name.trim() : "";
    if (name === "" || name.length > 20) fail(ERROR_CODE.VALIDATION, "employee name required (1~20 chars)");
    // D12：姓名拼音（自动建号用户名取拼音；trim+转小写后校验 3~16 位小写字母）
    const pinyin = typeof a.pinyin === "string" ? a.pinyin.trim().toLowerCase() : "";
    if (!/^[a-z]{3,16}$/.test(pinyin)) fail(ERROR_CODE.VALIDATION, "employee pinyin required (3~16 lowercase letters)");
    const phone = typeof a.phone === "string" ? a.phone : "";
    if (!PHONE_PATTERN.test(phone)) fail(ERROR_CODE.PHONE_FORMAT_INVALID);
    const dept = db.departments.find((d) => d.id === a.deptId) ?? fail(ERROR_CODE.NOT_FOUND, "department not found");
    const position = db.positions.find((p) => p.id === a.positionId) ?? fail(ERROR_CODE.NOT_FOUND, "position not found");
    if (position.deptId !== dept.id) fail(ERROR_CODE.VALIDATION, "position not in department"); // 跨部门脏档防线
    const address = typeof a.address === "string" ? a.address.trim() : "";
    if (address === "" || address.length > 60) fail(ERROR_CODE.VALIDATION, "address required (1~60 chars)");
    const age = a.age;
    if (typeof age !== "number" || !Number.isInteger(age) || age < 16 || age > 65) {
      fail(ERROR_CODE.VALIDATION, "age must be an integer in 16~65");
    }
    const gender = a.gender;
    if (gender !== "male" && gender !== "female") fail(ERROR_CODE.VALIDATION, "gender must be male|female");
    const salary = a.salary;
    if (typeof salary !== "number" || !Number.isInteger(salary) || salary <= 0) {
      fail(ERROR_CODE.VALIDATION, "salary must be a positive integer");
    }
    const certificates = Array.isArray(a.certificates)
      ? a.certificates.filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.trim())
      : [];
    if (certificates.length > 5 || new Set(certificates).size !== certificates.length) {
      fail(ERROR_CODE.VALIDATION, "certificates must be unique strings, at most 5");
    }
    const education = a.education;
    if (education !== "专科" && education !== "本科" && education !== "硕士") {
      fail(ERROR_CODE.VALIDATION, "education must be 专科|本科|硕士");
    }
    return {
      name, pinyin, phone, deptId: dept.id, positionId: position.id,
      address: { text: address, lng: 0, lat: 0 }, // 雇员不参与地图动线，坐标恒 0
      age, gender, salary, certificates, education,
    };
  };
  /** 直属领导读取与校验（D11；D12 修订）：厂长（rank4）可空，其余必填；非空须通过统一候选校验
   *  （在职/有效账户/leave:approve/本部门或直属上级部门 rank>=2 职位/非本人/不成环） */
  const readLeaderId = (db: FactoryDb, args: unknown, selfId: string, deptId: string, positionRank: number): string | null => {
    const raw = (args as { leaderId?: unknown } | undefined)?.leaderId;
    if (raw === null || raw === undefined || raw === "") {
      if (positionRank !== 4) fail(ERROR_CODE.LEAVE_LEADER_INVALID, "leader required for non-superadmin-rank position");
      return null;
    }
    if (typeof raw !== "string") fail(ERROR_CODE.LEAVE_LEADER_INVALID, "leaderId must be string|null");
    const leader = db.employees.find((e) => e.id === raw);
    if (!leader) fail(ERROR_CODE.LEAVE_LEADER_INVALID, `leader not found: ${raw}`);
    const problem = leaderCandidateProblem(db, leader, deptId, selfId);
    if (problem) fail(ERROR_CODE.LEAVE_LEADER_INVALID, problem);
    return leader.id;
  };
  const cloneDraft = (d: EmployeeDraft): EmployeeDraft =>
    ({ ...d, address: { ...d.address }, certificates: [...d.certificates] });
  /** 审批通过：提案覆盖员工行（仅 op=create/update；dismiss 走 workStatus=resigned 专用路径；
   *  D11：不再触碰 workStatus——在岗状态由请假系统驱动） */
  const applyEmployeeDraft = (emp: Employee, d: EmployeeDraft): void => {
    emp.name = d.name;
    emp.pinyin = d.pinyin;
    emp.phone = d.phone;
    emp.deptId = d.deptId;
    emp.positionId = d.positionId;
    emp.address = { ...d.address };
    emp.age = d.age;
    emp.gender = d.gender;
    emp.salary = d.salary;
    emp.certificates = [...d.certificates];
    emp.education = d.education;
    emp.leaderId = d.leaderId;
  };

  // ── 账户与角色管理（领域文档 §2.11/§3.9）：字段读取与规则校验 ──
  const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/; // 账号：3~20 位字母/数字/下划线，创建后不可修改（D33）
  const DATA_SCOPES: readonly DataScope[] = ["all", "department", "own"];
  const liveUsers = (db: FactoryDb) => db.users.filter((u) => !u.deleted);
  const liveRoles = (db: FactoryDb) => db.roles.filter((r) => !r.deleted);
  const samePermissionSet = (a: readonly string[], b: readonly string[]): boolean => {
    const set = new Set(a);
    return set.size === new Set(b).size && b.every((p) => set.has(p));
  };

  function readPhone(raw: unknown): string {
    if (typeof raw !== "string" || !PHONE_PATTERN.test(raw)) fail(ERROR_CODE.PHONE_FORMAT_INVALID, `bad phone: ${String(raw)}`);
    return raw;
  }

  /** 配给账户的角色：每个都必须是操作者可管理的角色（D32）——能把某角色配给账户，就等于能授出它的权限 */
  function readAssignableRoles(user: SessionUser, db: FactoryDb, raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.some((id) => typeof id !== "string")) {
      fail(ERROR_CODE.USER_ROLE_NOT_ASSIGNABLE, "roleIds must be string[]");
    }
    const ids = [...new Set(raw as string[])];
    for (const id of ids) {
      const role = db.roles.find((r) => r.id === id);
      if (!role || role.deleted || !canManageRole(user, role)) fail(ERROR_CODE.USER_ROLE_NOT_ASSIGNABLE, `role not assignable: ${id}`);
    }
    return ids;
  }

  /** 角色名称：必填且未被未删除角色占用（excludeId = 编辑时排除自己） */
  function readRoleName(db: FactoryDb, raw: unknown, excludeId: string | null): string {
    if (typeof raw !== "string" || raw.trim() === "") fail(ERROR_CODE.ROLE_FIELDS_INVALID, "name required");
    const name = raw.trim();
    if (liveRoles(db).some((r) => r.id !== excludeId && r.name === name)) fail(ERROR_CODE.ROLE_NAME_TAKEN, `name taken: ${name}`);
    return name;
  }

  /** 角色层级：正整数且严格低于操作者层级（现层级已由管理范围校验保证，这里校验的是新层级） */
  function readRoleLevel(user: SessionUser, raw: unknown): number {
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw >= user.level) {
      fail(ERROR_CODE.ROLE_LEVEL_INVALID, `level ${String(raw)} not in [1, ${user.level})`);
    }
    return raw;
  }

  function readDataScope(raw: unknown): DataScope {
    if (typeof raw !== "string" || !(DATA_SCOPES as readonly string[]).includes(raw)) {
      fail(ERROR_CODE.ROLE_FIELDS_INVALID, `bad dataScope: ${String(raw)}`);
    }
    return raw as DataScope;
  }

  function readPermissionList(raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.some((p) => typeof p !== "string")) {
      fail(ERROR_CODE.ROLE_FIELDS_INVALID, "permissions must be string[]");
    }
    return [...new Set(raw as string[])];
  }

  /** 角色权限集合的统一校验（I16~I18）：目录内 → 授权上限 → 授予守卫 → 超管专属 → 克隆规则 → 依赖封闭。
   *  permissionSetChanged = 新建恒真；编辑时权限集合是否发生变化（仅改名不动权限不比较克隆） */
  function checkRolePermissions(user: SessionUser, permissions: readonly string[], level: number, permissionSetChanged: boolean): void {
    for (const p of permissions) {
      if (p === "*") fail(ERROR_CODE.ROLE_SUPERADMIN_ONLY, "wildcard is not grantable");
      const def = PERMISSION_MAP.get(p);
      if (!def) fail(ERROR_CODE.PERMISSION_UNKNOWN, `unknown permission: ${p}`);
      if (!ownsAll(user, [p])) fail(ERROR_CODE.ROLE_PERMISSION_DENIED, `permission not owned: ${p}`);
      if (def.management && level < 2) fail(ERROR_CODE.ROLE_MANAGEMENT_LEVEL_REQUIRED, `management permission on level ${level}: ${p}`);
      if (def.superadminOnly) fail(ERROR_CODE.ROLE_SUPERADMIN_ONLY, `superadmin only: ${p}`);
    }
    // 克隆规则（D32）：不能创建或改成与操作者自己权限完全相同的角色——否则同权限角色可以量产
    if (permissionSetChanged && samePermissionSet(permissions, user.permissions)) fail(ERROR_CODE.ROLE_CLONE_FORBIDDEN);
    // 权限依赖（I18，目录 dependsOn 列）：持有 X 就必须持有 X 的全部依赖权限
    const held = new Set(permissions);
    for (const p of permissions) {
      for (const dep of PERMISSION_MAP.get(p)?.dependsOn ?? []) {
        if (!held.has(dep)) fail(ERROR_CODE.ROLE_PERMISSION_DEPENDENCY, `${p} depends on ${dep}`);
      }
    }
  }

  /** 角色的权限/层级/数据范围变化后吊销全部持有者的会话（会话快照里没有角色名，仅改名不吊销） */
  function revokeRoleHolders(db: FactoryDb, roleId: string): void {
    for (const u of liveUsers(db)) {
      if (u.roleIds.includes(roleId)) hooks.revokeUserTokens(u.id);
    }
  }

  /** 冲突自动失效（D30/I15）：同产品同基线的其他在途单 → obsolete（已失效终态）。
   * 在 approve/release 事务内调用——批准即排他，杜绝同基线两单先后发布互相顶替（I6 前置保障）；
   * 不同基线（先后演进）与不同产品互不波及；draft 期基线为空串，无从谈同基线，跳过。 */
  function invalidateCompetingEcos(
    db: FactoryDb,
    eco: { id: string; productCode: string; baseBomId: string },
  ): void {
    if (!eco.baseBomId) return;
    for (const other of db.ecos) {
      if (
        other.id !== eco.id &&
        other.productCode === eco.productCode &&
        other.baseBomId === eco.baseBomId &&
        ECO_IN_FLIGHT.includes(other.status)
      ) {
        other.status = "obsolete";
        bump(other);
      }
    }
  }

  function findOr404<T extends { id: string }>(list: readonly T[], id: string, entity: string): T {
    const item = list.find((x) => x.id === id);
    if (!item) fail(ERROR_CODE.NOT_FOUND, `${entity} not found: ${id}`, id);
    return item;
  }

  /** 单据明细行读取与字段级校验（po/so/eco 五处同构块收敛；§3 约定：字段级校验先行，任一失败零副作用）。
   *  codeField = 行物料键名（采购/变更用 materialCode、销售用 productCode）；expectedType 省略 = 不约束物料类型
   *  （ECO 变更行原料/成品均可）。错误码由调用方传各域专用码（禁止复用他码，领域文档 §3.8）；
   *  空明细检查（各域码不同）由调用方先行，此处仅防御。 */
  function readOrderLines(
    raw: unknown,
    db: FactoryDb,
    opts: {
      codeField: "materialCode" | "productCode";
      expectedType?: MaterialType;
      invalidCode: BusinessErrorCode; // 行字段缺失/数量非法
      notFoundCode: BusinessErrorCode; // 物料不在字典
      wrongTypeCode?: BusinessErrorCode; // 物料类型不符
    },
  ): Array<{ code: string; qty: number }> {
    if (!Array.isArray(raw)) fail(ERROR_CODE.VALIDATION, "lines must be an array"); // 防御：调用方已先行检查空数组
    return (raw as unknown[]).map((row) => {
      const line = row as Record<string, unknown>;
      const code = line[opts.codeField];
      const qty = line["qty"];
      if (typeof code !== "string" || typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0) {
        fail(opts.invalidCode);
      }
      const material = db.materials.find((m) => m.code === code);
      if (!material) fail(opts.notFoundCode, `material not found: ${code}`);
      if (opts.expectedType && material.type !== opts.expectedType) {
        fail(opts.wrongTypeCode!, `not ${opts.expectedType}: ${code}`);
      }
      return { code, qty };
    });
  }

  const handlers: Partial<Record<CommandType, CommandHandler>> = {
    // ── 2xxx 采购 ──
    "po.create": (ctx, args, db) => {
      const a = (args ?? {}) as { supplier?: unknown; lines?: unknown };
      if (typeof a.supplier !== "string" || a.supplier.trim() === "") fail(ERROR_CODE.PO_SUPPLIER_REQUIRED);
      // 供应商字典化（2026-12-22）：名称须命中种子字典，地址由服务端快照落账（客户端不传坐标，防手输脏数据）
      const supplierName = a.supplier; // 局部常量保留收窄（闭包内 unknown 不保窄）
      const supplier = db.suppliers.find((s) => s.name === supplierName.trim())
        ?? fail(ERROR_CODE.PO_SUPPLIER_NOT_FOUND, `supplier not in dictionary: ${supplierName.trim()}`);
      if (!Array.isArray(a.lines) || a.lines.length === 0) fail(ERROR_CODE.PO_LINES_EMPTY);
      // 字段级校验先行（§3 create 约定）：引用存在、数量 > 0、物料类型匹配（仅采原料）
      const lines = readOrderLines(a.lines, db, {
        codeField: "materialCode",
        expectedType: "raw",
        invalidCode: ERROR_CODE.PO_LINE_INVALID,
        notFoundCode: ERROR_CODE.PO_MATERIAL_NOT_FOUND,
        wrongTypeCode: ERROR_CODE.PO_MATERIAL_NOT_RAW,
      });
      db.seq.po += 1;
      const id = `PO-${String(db.seq.po).padStart(4, "0")}`;
      const at = now();
      db.purchaseOrders.push({
        id,
        supplier: supplier.name,
        shipFrom: { ...supplier.address }, // 发货地址快照（d9 GIS 动线起点）：随单冻结，字典后续改址不影响历史单据
        lines: lines.map((l) => ({ materialCode: l.code, qty: l.qty, receivedQty: 0, price: 0 })),
        status: "pending", // 待审核（D19）
        reviewedBy: null,
        approvedAt: null,
        deleted: false,
        createdAt: at,
        createdBy: ctx.user.id,
        updatedAt: at,
      });
      return { id };
    },
    "po.update": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; supplier?: unknown; lines?: unknown };
      const po = findOr404(db.purchaseOrders, targetIdOf(a), "po");
      // 状态合法性由转移表查表拦截（pending/rejected → pending）；此处做字段级校验与全量替换（D21）
      if (typeof a.supplier !== "string" || a.supplier.trim() === "") fail(ERROR_CODE.PO_SUPPLIER_REQUIRED);
      // 供应商字典化（2026-12-22）：编辑同样按字典重新快照发货地址
      const supplierName = a.supplier; // 局部常量保留收窄（闭包内 unknown 不保窄）
      const supplier = db.suppliers.find((s) => s.name === supplierName.trim())
        ?? fail(ERROR_CODE.PO_SUPPLIER_NOT_FOUND, `supplier not in dictionary: ${supplierName.trim()}`);
      if (!Array.isArray(a.lines) || a.lines.length === 0) fail(ERROR_CODE.PO_LINES_EMPTY);
      const lines = readOrderLines(a.lines, db, {
        codeField: "materialCode",
        expectedType: "raw",
        invalidCode: ERROR_CODE.PO_LINE_INVALID,
        notFoundCode: ERROR_CODE.PO_MATERIAL_NOT_FOUND,
        wrongTypeCode: ERROR_CODE.PO_MATERIAL_NOT_RAW,
      });
      po.supplier = supplier.name;
      po.shipFrom = { ...supplier.address }; // 编辑重归待审核时按字典重新快照（2026-12-22）
      po.lines = lines.map((l) => ({ materialCode: l.code, qty: l.qty, receivedQty: 0, price: 0 })); // 收发/价格清零（D21）
      po.status = "pending"; // 编辑（含 rejected）重归待审核（D21）——转移表只是守卫，handler 须自行落状态
      po.approvedAt = null; // 重归待审核：审核通过时间清空（D24）
      po.reviewedBy = null; // 重归待审核：审核人一并清空（A9 字段契约——types.ts 待审核期两字段均 null）
      bump(po);
      return { id: po.id };
    },
    "po.audit": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; pass?: unknown };
      const po = findOr404(db.purchaseOrders, targetIdOf(a), "po");
      po.reviewedBy = ctx.user.id; // 通过/驳回均记录审核人（D20）
      if (a.pass === true) {
        for (const line of po.lines) {
          const material = db.materials.find((m) => m.code === line.materialCode)!;
          line.price = genPrice(material.price); // D16：成交单价随机落账（审核通过时）
        }
        po.status = "approved";
        po.approvedAt = now(); // 审核通过时间（D24）
        // 运货单随审批生成/重置（d9 G4b 用户裁决：审批通过时生成；编辑重审 → 路线重算+进度归零）
        upsertShipmentForPo(db, po, now(), hooks.getRoadNetGraph?.() ?? null);
      } else {
        po.status = "rejected";
        po.approvedAt = null; // 未通过无审核通过时间
      }
      bump(po);
      return { id: po.id };
    },
    "po.delete": (ctx, args, db) => {
      const po = findOr404(db.purchaseOrders, targetIdOf(args), "po");
      // 不走转移表（软删除无目标态）；手动守卫 + 专用码（D22）
      if (po.status !== "pending" && po.status !== "rejected") fail(ERROR_CODE.PO_NOT_DELETABLE, `status ${po.status}`, po.id);
      po.deleted = true; // 软删除（D22 修订/D25）：查询接口恒不返回，物理删除仅 D18 容量压缩
      bump(po);
      return { id: po.id };
    },
    "po.archive": (ctx, args, db) => {
      const po = findOr404(db.purchaseOrders, targetIdOf(args), "po");
      po.status = "archived"; // 转移表拦非法（approved/completed → archived，D22）
      bump(po);
      completeShipmentsForPo(db, po.id, now()); // 归档即运货单结单（d9 G4b）
      return { id: po.id };
    },

    "po.receive": (ctx, args, db) => {
      const a = args as { id: string; materialCode: string; qty: number };
      const po = findOr404(db.purchaseOrders, a.id, "po");
      const line = po.lines.find((l) => l.materialCode === a.materialCode)
        ?? fail(ERROR_CODE.PO_LINE_NOT_FOUND, `line not found: ${a.materialCode}`, po.id);
      const remaining = line.qty - line.receivedQty;
      // 类型防线（A8）：与 mo.create/wo.report 同款 typeof 校验——数值字符串可绕过 > 比较并损坏库存（qty += "5"）
      if (typeof a.qty !== "number" || !Number.isFinite(a.qty) || a.qty <= 0) {
        fail(ERROR_CODE.VALIDATION, `receive qty invalid: ${String(a.qty)}`, po.id);
      }
      if (a.qty > remaining) fail(ERROR_CODE.PO_RECEIVE_EXCEEDS, `receive ${a.qty} > remaining ${remaining}`, po.id);
      inventory.receive(db, a.materialCode, a.qty, "po_receiving", po.id);
      line.receivedQty += a.qty;
      bump(po);
      if (po.lines.every((l) => l.receivedQty >= l.qty)) po.status = "completed"; // 【自动】全部收满
      completeShipmentsForPo(db, po.id, now()); // 收货即运货单结单（d9 G4b 用户裁决：GIS 停止绘制）
      return { id: po.id, receivedQty: line.receivedQty };
    },


    // ── 3xxx 销售 ──
    "so.create": (ctx, args, db) => {
      const a = (args ?? {}) as { customer?: unknown; lines?: unknown };
      if (typeof a.customer !== "string" || a.customer.trim() === "") fail(ERROR_CODE.VALIDATION, "customer required");
      if (!Array.isArray(a.lines) || a.lines.length === 0) fail(ERROR_CODE.VALIDATION, "lines must not be empty");
      const lines = readOrderLines(a.lines, db, {
        codeField: "productCode",
        expectedType: "finished",
        invalidCode: ERROR_CODE.SO_QTY_INVALID,
        notFoundCode: ERROR_CODE.SO_PRODUCT_NOT_FOUND,
        wrongTypeCode: ERROR_CODE.SO_PRODUCT_NOT_FINISHED,
      });
      db.seq.so += 1;
      const id = `SO-${String(db.seq.so).padStart(4, "0")}`;
      const at = now();
      db.salesOrders.push({
        id,
        customer: a.customer.trim(),
        lines: lines.map((l) => ({ productCode: l.code, qty: l.qty, shippedQty: 0, price: 0 })),
        status: "pending", // 待审核（D19）
        reviewedBy: null,
        approvedAt: null,
        deleted: false,
        createdAt: at,
        createdBy: ctx.user.id,
        updatedAt: at,
      });
      return { id };
    },
    "so.update": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; customer?: unknown; lines?: unknown };
      const so = findOr404(db.salesOrders, targetIdOf(a), "so");
      if (typeof a.customer !== "string" || a.customer.trim() === "") fail(ERROR_CODE.VALIDATION, "customer required");
      if (!Array.isArray(a.lines) || a.lines.length === 0) fail(ERROR_CODE.VALIDATION, "lines must not be empty");
      const lines = readOrderLines(a.lines, db, {
        codeField: "productCode",
        expectedType: "finished",
        invalidCode: ERROR_CODE.SO_QTY_INVALID,
        notFoundCode: ERROR_CODE.SO_PRODUCT_NOT_FOUND,
        wrongTypeCode: ERROR_CODE.SO_PRODUCT_NOT_FINISHED,
      });
      so.customer = a.customer.trim();
      so.lines = lines.map((l) => ({ productCode: l.code, qty: l.qty, shippedQty: 0, price: 0 })); // 清零（D21）
      so.status = "pending"; // 编辑重归待审核（D21）
      so.approvedAt = null;
      so.reviewedBy = null; // 重归待审核：审核人一并清空（A9 字段契约）
      bump(so);
      return { id: so.id };
    },
    "so.audit": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; pass?: unknown };
      const so = findOr404(db.salesOrders, targetIdOf(a), "so");
      so.reviewedBy = ctx.user.id; // D20
      if (a.pass === true) {
        for (const line of so.lines) {
          const material = db.materials.find((m) => m.code === line.productCode)!;
          line.price = material.price; // D16：成品固定售价（审核通过时落账）
        }
        so.status = "approved";
        so.approvedAt = now(); // 审核通过时间（D24）
      } else {
        so.status = "rejected";
        so.approvedAt = null;
      }
      bump(so);
      return { id: so.id };
    },
    "so.delete": (ctx, args, db) => {
      const so = findOr404(db.salesOrders, targetIdOf(args), "so");
      if (so.status !== "pending" && so.status !== "rejected") fail(ERROR_CODE.SO_NOT_DELETABLE, `status ${so.status}`, so.id);
      so.deleted = true; // 软删除（D22 修订/D25）
      bump(so);
      return { id: so.id };
    },
    "so.archive": (ctx, args, db) => {
      const so = findOr404(db.salesOrders, targetIdOf(args), "so");
      so.status = "archived"; // D22
      bump(so);
      return { id: so.id };
    },
    "so.ship": (ctx, args, db) => {
      const a = args as { id: string; productCode: string; qty: number };
      const so = findOr404(db.salesOrders, a.id, "so");
      const line = so.lines.find((l) => l.productCode === a.productCode)
        ?? fail(ERROR_CODE.SO_LINE_NOT_FOUND, `line not found: ${a.productCode}`, so.id);
      if (typeof a.qty !== "number" || !Number.isFinite(a.qty) || a.qty <= 0) {
        fail(ERROR_CODE.SO_SHIP_QTY_INVALID, `qty ${String(a.qty)}`, so.id); // 类型防线（A8）：数值字符串可绕过 > 比较
      }
      const remaining = line.qty - line.shippedQty;
      if (a.qty > remaining) fail(ERROR_CODE.SO_SHIP_EXCEEDS, `ship ${a.qty} > remaining ${remaining}`, so.id);
      // 不做预留（D4）：发货时按当时库存守卫
      const stock = db.inventoryItems.find((i) => i.materialCode === a.productCode)?.qty ?? 0;
      if (stock < a.qty) fail(ERROR_CODE.SO_SHIP_STOCK_SHORT, `stock ${stock} < ship ${a.qty}`, so.id);
      inventory.issue(db, a.productCode, a.qty, "so_shipping", so.id);
      line.shippedQty += a.qty;
      bump(so);
      if (so.lines.every((l) => l.shippedQty >= l.qty)) so.status = "completed"; // 【自动】全部发满
      return { id: so.id, shippedQty: line.shippedQty };
    },

    // ── 4xxx 生产 ──
    "mo.create": (ctx, args, db) => {
      const a = (args ?? {}) as { productCode?: unknown; qty?: unknown };
      if (typeof a.productCode !== "string") fail(ERROR_CODE.MO_PRODUCT_NOT_FOUND, "productCode required");
      if (typeof a.qty !== "number" || !Number.isFinite(a.qty) || a.qty <= 0) fail(ERROR_CODE.MO_QTY_INVALID);
      const material = db.materials.find((m) => m.code === a.productCode);
      if (!material) fail(ERROR_CODE.MO_PRODUCT_NOT_FOUND, `product not found: ${a.productCode}`);
      if (material.type !== "finished") fail(ERROR_CODE.MO_PRODUCT_NOT_FINISHED, `not finished: ${a.productCode}`);
      db.seq.mo += 1;
      const id = `MO-${String(db.seq.mo).padStart(4, "0")}`;
      const at = now();
      db.productionOrders.push({
        id,
        productCode: a.productCode,
        qty: a.qty,
        completedQty: 0,
        scrappedQty: 0,
        status: "pending", // 待审核（D19）
        reviewedBy: null,
        approvedAt: null,
        deleted: false,
        createdAt: at,
        createdBy: ctx.user.id,
        updatedAt: at,
      });
      return { id };
    },
    "mo.update": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; productCode?: unknown; qty?: unknown };
      const mo = findOr404(db.productionOrders, targetIdOf(a), "mo");
      if (typeof a.productCode !== "string") fail(ERROR_CODE.MO_PRODUCT_NOT_FOUND, "productCode required");
      if (typeof a.qty !== "number" || !Number.isFinite(a.qty) || a.qty <= 0) fail(ERROR_CODE.MO_QTY_INVALID);
      const material = db.materials.find((m) => m.code === a.productCode);
      if (!material) fail(ERROR_CODE.MO_PRODUCT_NOT_FOUND, `product not found: ${a.productCode}`);
      if (material.type !== "finished") fail(ERROR_CODE.MO_PRODUCT_NOT_FINISHED, `not finished: ${a.productCode}`);
      // 全量替换（D21）；completedQty/scrappedQty 清零防脏账（pending/rejected 阶段本应为 0）
      const productCode: string = a.productCode;
      mo.productCode = productCode;
      mo.qty = a.qty;
      mo.completedQty = 0;
      mo.scrappedQty = 0;
      mo.status = "pending"; // 编辑重归待审核（D21）
      mo.approvedAt = null;
      mo.reviewedBy = null; // 重归待审核：审核人一并清空（A9 字段契约）
      bump(mo);
      return { id: mo.id };
    },
    "mo.audit": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; pass?: unknown };
      const mo = findOr404(db.productionOrders, targetIdOf(a), "mo");
      mo.reviewedBy = ctx.user.id; // D20
      if (a.pass === true) {
        mo.status = "approved";
        mo.approvedAt = now(); // 审核通过时间（D24）
      } else {
        mo.status = "rejected";
        mo.approvedAt = null;
      }
      bump(mo);
      return { id: mo.id };
    },
    "mo.delete": (ctx, args, db) => {
      const mo = findOr404(db.productionOrders, targetIdOf(args), "mo");
      if (mo.status !== "pending" && mo.status !== "rejected") fail(ERROR_CODE.MO_NOT_DELETABLE, `status ${mo.status}`, mo.id);
      mo.deleted = true; // 软删除（D22 修订/D25）
      bump(mo);
      return { id: mo.id };
    },
    "mo.archive": (ctx, args, db) => {
      const mo = findOr404(db.productionOrders, targetIdOf(args), "mo");
      mo.status = "archived"; // 转移表拦非法（approved/completed → archived，D22）
      bump(mo);
      return { id: mo.id };
    },
    "mo.release": (ctx, args, db) => {
      const mo = findOr404(db.productionOrders, targetIdOf(args), "mo");
      if (!activeBomOf(db, mo.productCode)) fail(ERROR_CODE.MO_NO_ACTIVE_BOM, `no active bom: ${mo.productCode}`, mo.id);
      mo.status = "released";
      bump(mo);
      return { id: mo.id };
    },
    "mo.cancel": (ctx, args, db) => {
      const mo = findOr404(db.productionOrders, targetIdOf(args), "mo");
      const hasActive = db.workOrders.some(
        (w) => w.productionOrderId === mo.id && ACTIVE_WO.includes(w.status),
      );
      if (hasActive) fail(ERROR_CODE.MO_HAS_ACTIVE_WO, `active work orders on ${mo.id}`, mo.id);
      mo.status = "cancelled"; // 已入库合格品保留（D5）
      bump(mo);
      return { id: mo.id };
    },

    // ── 5xxx 工单 ──
    "wo.create": (ctx, args, db) => {
      const a = (args ?? {}) as { productionOrderId?: unknown; qty?: unknown };
      if (typeof a.productionOrderId !== "string") fail(ERROR_CODE.WO_MO_NOT_FOUND, "productionOrderId required");
      if (typeof a.qty !== "number" || !Number.isFinite(a.qty) || a.qty <= 0) fail(ERROR_CODE.WO_QTY_INVALID);
      const mo = findOr404(db.productionOrders, a.productionOrderId, "mo");
      if (mo.status !== "released" && mo.status !== "in_production") {
        fail(ERROR_CODE.WO_MO_NOT_RELEASED, `mo status ${mo.status}`, mo.id);
      }
      const bom = activeBomOf(db, mo.productCode);
      if (!bom) fail(ERROR_CODE.WO_NO_ACTIVE_BOM, `no active bom: ${mo.productCode}`, mo.id);
      // 补产配额（D2/D29）：额度消耗 = Σ有效工单.qty + Σ取消工单.申报和（取消补报的产出已消耗产能），
      // 加新增 ≤ MO.qty + MO.scrappedQty（有效=未取消，含 completed）
      const used = db.workOrders
        .filter((w) => w.productionOrderId === mo.id)
        .reduce((sum, w) => sum + (w.status === "cancelled" ? w.completedQty + w.scrappedQty : w.qty), 0);
      if (used + a.qty > mo.qty + mo.scrappedQty) {
        fail(ERROR_CODE.WO_QUOTA_EXCEEDED, `used ${used} + ${a.qty} > quota ${mo.qty + mo.scrappedQty}`, mo.id);
      }
      db.seq.wo += 1;
      const id = `WO-${String(db.seq.wo).padStart(4, "0")}`;
      const at = now();
      db.workOrders.push({
        id,
        productionOrderId: mo.id,
        productCode: mo.productCode,
        qty: a.qty,
        bomId: bom.id, // D1：创建时快照 BOM 版本
        pickedQty: {},
        completedQty: 0,
        scrappedQty: 0,
        equipmentId: null,
        status: "created",
        createdAt: at,
        createdBy: ctx.user.id,
        updatedAt: at,
      });
      return { id };
    },
    "wo.pick": (ctx, args, db) => {
      const wo = findOr404(db.workOrders, targetIdOf(args), "wo");
      const bom = findOr404(db.boms, wo.bomId, "bom"); // D1：领料校验永远用快照版本
      // 领料需求按物料汇总（A6 防御）：BOM 含重复物料行时逐行独立比对会破坏"守卫先行零副作用"——
      // 单行 ≤ 库存 < Σ各行 时首行已扣库存、后行才抛 5006（工单停 created 但库存已动，重试恒 5006）。
      // 汇总后一次比对：要么全部满足、要么完全不动。历史脏数据（重复行 BOM）在 eco.create 已拒新产生。
      const needTotal = new Map<string, number>();
      for (const l of bom.lines) {
        needTotal.set(l.materialCode, (needTotal.get(l.materialCode) ?? 0) + l.qty * wo.qty);
      }
      // 域级守卫先行（5006，detail 带物料明细），inventory.issue 内另有通用出库守卫（I1）双保险
      for (const [materialCode, qty] of needTotal) {
        const stock = db.inventoryItems.find((i) => i.materialCode === materialCode)?.qty ?? 0;
        if (stock < qty) {
          fail(ERROR_CODE.WO_PICK_STOCK_SHORT, `${materialCode}: need ${qty}, have ${stock}`, wo.id);
        }
      }
      for (const [materialCode, qty] of needTotal) {
        inventory.issue(db, materialCode, qty, "wo_picking", wo.id);
        wo.pickedQty[materialCode] = (wo.pickedQty[materialCode] ?? 0) + qty;
      }
      wo.status = "picked";
      bump(wo);
      return { id: wo.id, pickedQty: { ...wo.pickedQty } };
    },
    "wo.start": (ctx, args, db) => {
      const wo = findOr404(db.workOrders, targetIdOf(args), "wo");
      const idle = db.equipments
        .filter((e) => e.status === "idle")
        .sort((x, y) => x.id.localeCompare(y.id))[0]; // D8：自动分配 id 最小的空闲设备
      if (!idle) fail(ERROR_CODE.WO_NO_IDLE_EQUIPMENT, "all equipments busy", wo.id);
      idle.status = "occupied";
      idle.workOrderId = wo.id;
      wo.equipmentId = idle.id;
      wo.status = "in_progress";
      bump(wo);
      return { id: wo.id, equipmentId: idle.id };
    },
    "wo.report": (ctx, args, db) => {
      const a = args as { id: string; qualified: number; defective: number };
      const wo = findOr404(db.workOrders, a.id, "wo");
      if (
        typeof a.qualified !== "number" || typeof a.defective !== "number" ||
        a.qualified < 0 || a.defective < 0 || a.qualified + a.defective !== wo.qty
      ) {
        fail(ERROR_CODE.WO_REPORT_MISMATCH, `${a.qualified}+${a.defective} != qty ${wo.qty}`, wo.id);
      }
      if (a.qualified > 0) inventory.receive(db, wo.productCode, a.qualified, "wo_finished_in", wo.id);
      wo.completedQty = a.qualified;
      wo.scrappedQty = a.defective;
      const mo = findOr404(db.productionOrders, wo.productionOrderId, "mo");
      mo.completedQty += a.qualified;
      mo.scrappedQty += a.defective;
      // 释放设备（I9 双向一致）
      if (wo.equipmentId) {
        const eq = findOr404(db.equipments, wo.equipmentId, "eq");
        eq.status = "idle";
        eq.workOrderId = null;
        wo.equipmentId = null;
      }
      wo.status = "completed";
      bump(wo);
      bump(mo);
      return { id: wo.id, qualified: a.qualified, defective: a.defective };
    },
    "wo.cancel": (ctx, args, db) => {
      // 取消结清（D26/D28，对齐 SAP TECO）：created 未投产恒 0 直接取消；picked/in_progress 可申报
      // 产出（合格入库 + 报废落账）；退料口径 = 未开始部分用料（物料守恒：领料总量 = 已消耗 + 退回，
      // 纯取消 0/0 全额退回与 D3 一致）；释放设备（I9）。
      const a = (args ?? {}) as { id?: unknown; qualified?: unknown; defective?: unknown };
      const wo = findOr404(db.workOrders, targetIdOf(args), "wo");
      const qualified = typeof a.qualified === "number" ? a.qualified : 0;
      const defective = typeof a.defective === "number" ? a.defective : 0;
      const reported = qualified + defective;
      if (!Number.isInteger(qualified) || qualified < 0 || !Number.isInteger(defective) || defective < 0) {
        fail(ERROR_CODE.WO_CANCEL_REPORT_INVALID, `qualified ${qualified} / defective ${defective}`, wo.id);
      }
      if ((wo.status === "created" || wo.status === "picked") && reported > 0) {
        fail(ERROR_CODE.WO_CANCEL_REPORT_INVALID, "not started work order has no production", wo.id); // 未开工不可能有产出（D29）
      }
      if (reported > wo.qty) {
        fail(ERROR_CODE.WO_CANCEL_REPORT_OVERFLOW, `${qualified}+${defective} > qty ${wo.qty}`, wo.id); // = qty 满额补报合法（D28）
      }
      if (qualified > 0) inventory.receive(db, wo.productCode, qualified, "wo_finished_in", wo.id);
      // 退回未开始部分用料：领料总量 − 已消耗（单件用料 × 申报和）（D28）；满额补报零退库
      const bom = findOr404(db.boms, wo.bomId, "bom");
      for (const [materialCode, picked] of Object.entries(wo.pickedQty)) {
        const perUnit = bom.lines.find((l) => l.materialCode === materialCode)?.qty ?? 0;
        const unconsumed = picked - perUnit * reported;
        if (unconsumed > 0) inventory.receive(db, materialCode, unconsumed, "wo_return", wo.id);
      }
      wo.pickedQty = {};
      if (wo.equipmentId) {
        const eq = findOr404(db.equipments, wo.equipmentId, "eq");
        eq.status = "idle";
        eq.workOrderId = null;
        wo.equipmentId = null;
      }
      wo.completedQty = qualified; // 申报落账（D26）：cancelled 工单也保留产出事实
      wo.scrappedQty = defective;
      const mo = findOr404(db.productionOrders, wo.productionOrderId, "mo");
      mo.completedQty += qualified;
      mo.scrappedQty += defective;
      bump(mo);
      wo.status = "cancelled";
      bump(wo);
      return { id: wo.id, qualified, defective };
    },

    // ── 6xxx 变更 ──
    "eco.create": (ctx, args, db) => {
      const a = (args ?? {}) as { productCode?: unknown; newLines?: unknown; reason?: unknown };
      if (typeof a.productCode !== "string") fail(ERROR_CODE.ECO_PRODUCT_INVALID, "productCode required");
      const material = db.materials.find((m) => m.code === a.productCode);
      if (!material || material.type !== "finished") {
        fail(ERROR_CODE.ECO_PRODUCT_INVALID, `not a finished product: ${String(a.productCode)}`);
      }
      if (!Array.isArray(a.newLines) || a.newLines.length === 0) fail(ERROR_CODE.ECO_LINE_INVALID);
      const newLines = readOrderLines(a.newLines, db, {
        codeField: "materialCode",
        invalidCode: ERROR_CODE.ECO_LINE_INVALID,
        notFoundCode: ERROR_CODE.ECO_LINE_INVALID,
      }).map((l) => ({ materialCode: l.code, qty: l.qty })) as BomLine[];
      // 跨行重复拒绝（A6 根因）：重复 materialCode 的 BOM 明细会让 wo.pick 的"守卫先行零副作用"失效
      // （逐行独立比对时单行满足、合计不足），创建时即拒（6002 语义含"行合法"）；PO/SO 行可重复不在此列
      const seenCodes = new Set<string>();
      for (const l of newLines) {
        if (seenCodes.has(l.materialCode)) fail(ERROR_CODE.ECO_LINE_INVALID, `duplicate line: ${l.materialCode}`);
        seenCodes.add(l.materialCode);
      }
      // 无实质变更即拦在创建（D31）：与该产品当前 active 版本明细完全相同 → 6003（无 active BOM 跳过，无从比对）；
      // submit 的同名守卫保留为基线漂移后巧合相同的兜底
      const activeAtCreate = activeBomOf(db, a.productCode);
      if (activeAtCreate && sameLines(activeAtCreate.lines, newLines)) {
        fail(ERROR_CODE.ECO_NO_CHANGE, `same as ${activeAtCreate.id}`);
      }
      db.seq.eco += 1;
      const id = `ECO-${String(db.seq.eco).padStart(4, "0")}`;
      const at = now();
      db.ecos.push({
        id,
        productCode: a.productCode,
        baseBomId: "", // draft 期为空串，submit 时落账
        newLines,
        reason: typeof a.reason === "string" ? a.reason : "",
        newBomId: null,
        status: "draft",
        createdAt: at,
        createdBy: ctx.user.id,
        updatedAt: at,
      });
      return { id };
    },
    "eco.submit": (ctx, args, db) => {
      const eco = findOr404(db.ecos, targetIdOf(args), "eco");
      for (const line of eco.newLines) {
        if (!db.materials.some((m) => m.code === line.materialCode)) {
          fail(ERROR_CODE.ECO_LINE_INVALID, `material not found: ${line.materialCode}`, eco.id);
        }
      }
      const active = activeBomOf(db, eco.productCode);
      if (!active) fail(ERROR_CODE.MO_NO_ACTIVE_BOM, `no active bom: ${eco.productCode}`, eco.id);
      if (sameLines(active.lines, eco.newLines)) {
        fail(ERROR_CODE.ECO_NO_CHANGE, `same as ${active.id}`, eco.id);
      }
      eco.baseBomId = active.id; // 落账变更基线
      eco.status = "submitted";
      bump(eco);
      return { id: eco.id, baseBomId: active.id };
    },
    "eco.approve": (ctx, args, db) => {
      const eco = findOr404(db.ecos, targetIdOf(args), "eco");
      const active = activeBomOf(db, eco.productCode);
      if (!active || active.id !== eco.baseBomId) {
        fail(ERROR_CODE.ECO_BASELINE_DRIFT, `base ${eco.baseBomId} != active ${active?.id ?? "none"}`, eco.id);
      }
      eco.status = "approved";
      bump(eco);
      invalidateCompetingEcos(db, eco); // D30：批准即排他——同基线在途单（含已批准的先后批准竞态）自动失效
      return { id: eco.id };
    },
    "eco.reject": (ctx, args, db) => {
      const eco = findOr404(db.ecos, targetIdOf(args), "eco");
      eco.status = "rejected";
      bump(eco);
      return { id: eco.id };
    },
    "eco.release": (ctx, args, db) => {
      const eco = findOr404(db.ecos, targetIdOf(args), "eco");
      // 漂移防御（6004，与 approve 同语义）：D30 自动失效后结构性不可达，兜底防脏数据双 active（I6）
      const active = activeBomOf(db, eco.productCode);
      if (!active || active.id !== eco.baseBomId) {
        fail(ERROR_CODE.ECO_BASELINE_DRIFT, `base ${eco.baseBomId} != active ${active?.id ?? "none"}`, eco.id);
      }
      // 创建新 BOM 版本并切换 active（I6：同一产品 active 恰好一个，先替后切——替代的是
      // 当前 active 版本而非 baseBomId；v2.3 修复：漂移场景下旧实现留双 active 致新版本不生效）
      const versions = db.boms.filter((b) => b.productCode === eco.productCode).map((b) => b.version);
      const version = Math.max(...versions, 0) + 1;
      const newBom: Bom = {
        id: `BOM-${eco.productCode}-v${version}`,
        productCode: eco.productCode,
        version,
        lines: eco.newLines.map((l) => ({ ...l })),
        status: "active",
        ecoId: eco.id,
        createdAt: now(),
      };
      db.boms[db.boms.indexOf(active)] = { ...active, status: "superseded" };
      db.boms.push(newBom);
      eco.newBomId = newBom.id;
      eco.status = "released";
      bump(eco);
      invalidateCompetingEcos(db, eco); // D30：approve 后至 release 前新提交的同基线窗口单一并失效
      return { id: eco.id, bomId: newBom.id };
    },
    "eco.cancel": (ctx, args, db) => {
      const eco = findOr404(db.ecos, targetIdOf(args), "eco");
      eco.status = "cancelled";
      bump(eco);
      return { id: eco.id };
    },

    // ── 7xxx 设备 ──
    "eq.maintain": (ctx, args, db) => {
      const eq = findOr404(db.equipments, targetIdOf(args), "eq");
      eq.status = "maintenance";
      return { id: eq.id };
    },
    "eq.resume": (ctx, args, db) => {
      const eq = findOr404(db.equipments, targetIdOf(args), "eq");
      eq.status = "idle";
      return { id: eq.id };
    },

    // ── 8xxx 账户与角色管理（领域文档 §3.9）──
    // 主数据无状态机：不占转移表；目标定位与管理范围校验（D32 全覆盖规则）由 dispatch 按 TARGET_RESOURCE.manage 统一执行
    "user.create": (ctx, args, db) => {
      // 散列前置（D36）：明文密码经认证控制器散列后才进总线（密码策略也在散列前校验），这里只收 passwordHash 与密码密文 passwordCipher（D39）
      const a = (args ?? {}) as { username?: unknown; passwordHash?: unknown; passwordCipher?: unknown; displayName?: unknown; phone?: unknown; roleIds?: unknown; employeeId?: unknown };
      const username = a.username;
      if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) {
        fail(ERROR_CODE.USER_FIELDS_INVALID, "username must be 3~20 [A-Za-z0-9_]");
      }
      if (typeof a.passwordHash !== "string" || a.passwordHash === "") fail(ERROR_CODE.PASSWORD_POLICY, "passwordHash required");
      if (typeof a.passwordCipher !== "string" || a.passwordCipher === "") fail(ERROR_CODE.PASSWORD_POLICY, "passwordCipher required"); // 与散列成对注入（D39）
      // D12：可选关联待办员工（领导在账户新建页从 accountLinkRequests 下拉选择）——先解析，员工档案为主决定姓名/手机号
      let linkedEmployee: Employee | undefined;
      const rawEmployeeId = a.employeeId;
      if (rawEmployeeId !== undefined && rawEmployeeId !== null && rawEmployeeId !== "") {
        if (typeof rawEmployeeId !== "string") fail(ERROR_CODE.ACCOUNT_LINK_INVALID, "employeeId must be string");
        const emp = db.employees.find((e) => e.id === rawEmployeeId);
        if (!emp || emp.userId !== null || emp.workStatus === "resigned" || emp.approvalId !== null) {
          fail(ERROR_CODE.ACCOUNT_LINK_INVALID, `invalid employee to link: ${rawEmployeeId}`, rawEmployeeId);
        }
        const empPos = db.positions.find((p) => p.id === emp.positionId);
        if (empPos && (empPos.rank === 4 || empPos.roleId === SUPERADMIN_ROLE_ID)) {
          fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, `cannot create superadmin account for position: ${empPos.id}`, emp.id);
        }
        const pending = db.accountLinkRequests.find((r) => r.employeeId === emp.id);
        const isSuper = ctx.user.permissions.includes("*");
        if (!pending || (pending.leaderUserId !== ctx.user.id && !isSuper)) {
          fail(ERROR_CODE.ACCOUNT_LINK_INVALID, `no pending account-link request for current leader: ${emp.id}`, emp.id);
        }
        linkedEmployee = emp;
      }
      // D12 修订：员工档案为主——关联待办员工时账户姓名/手机号强制取员工档案（用户名/密码保持表单值）
      const displayName = linkedEmployee
        ? linkedEmployee.name
        : (typeof a.displayName === "string" ? a.displayName.trim() : "");
      if (displayName === "") fail(ERROR_CODE.USER_FIELDS_INVALID, "displayName required");
      const phone = linkedEmployee ? linkedEmployee.phone : readPhone(a.phone);
      if (liveUsers(db).some((u) => u.username === username)) fail(ERROR_CODE.USER_USERNAME_TAKEN, `username taken: ${username}`);
      if (liveUsers(db).some((u) => u.phone === phone)) fail(ERROR_CODE.USER_PHONE_TAKEN, `phone taken: ${phone}`);
      // D12 修订：不可创建新超管账号（超管角色仅种子账户持有，只能由超管切换职位关联）——先于可分配角色校验给出明确 8043
      if (Array.isArray(a.roleIds) && a.roleIds.includes(SUPERADMIN_ROLE_ID)) {
        fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, "cannot create superadmin account");
      }
      const roleIds = readAssignableRoles(ctx.user, db, a.roleIds);
      db.seq.u += 1;
      const id = `U-${String(db.seq.u).padStart(3, "0")}`;
      const at = now();
      db.users.push({
        id,
        username,
        passwordHash: a.passwordHash,
        passwordCipher: a.passwordCipher, // 密码密文（D39）：仅供超管查看密码，不参与登录比对
        phone,
        displayName,
        roleIds,
        deleted: false,
        createdAt: at,
        updatedAt: at,
      });
      // D12：关联待办员工 → 回写 employee.userId 并移除待办（不生成待分配雇员行）
      if (linkedEmployee) {
        linkedEmployee.userId = id;
        linkedEmployee.updatedAt = at;
        completeAccountLink(db, linkedEmployee.id);
        return { id };
      }
      // H1（用户裁决"账号保留、id 关联雇员"）：创建账户即同步生成"待分配"雇员档案行——
      // deptId/positionId 空串 = 待人事分配（编辑命令后续批次）；薪水 0 = 未定。保证每个账户都有
      // 雇员行（DTWIN 宿舍/HR 列表不缺人）。工号/在岗状态归雇员主档（H3b：方案 B 双写过渡已完结，
      // User 侧过渡字段已删除）。
      db.seq.emp += 1;
      const eeId = `EE-${String(db.seq.emp).padStart(4, "0")}`;
      db.employees.push({
        id: eeId,
        name: displayName,
        pinyin: typeof a.username === "string" ? a.username.trim().toLowerCase() : "", // D12：待分配行占位（人事编辑时补正；账号用户名即拼音风格默认）
        phone,
        photo: "",
        deptId: "",
        positionId: "",
        address: { ...db.suppliers[Math.floor(random() * db.suppliers.length)]!.address },
        age: 18 + Math.floor(random() * 33),
        gender: random() < 0.5 ? "male" : "female",
        salary: 0,
        certificates: [],
        education: "本科", // 账户持有者学历下限（工人往上起码本科；正式档案待人事分配后修正）
        userId: id,
        workStatus: "on_duty",
        annualLeaveDays: 10, // D11：每员工初始 10 天年假
        leaderId: null, // D11：待分配档案未配置直属领导（人事可在员工编辑补设）
        employeeNo: employeeNoOf(at, eeId), // 工号随雇员 id（EE 序号）——与种子口径一致
        approvalId: null, // D10：账户同步行直建不入审批流（审批流只覆盖 emp.create/update/dismiss）
        createdAt: at,
        createdBy: ctx.user.id,
        updatedAt: at,
      });
      return { id };
    },
    "user.update": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; displayName?: unknown; phone?: unknown; roleIds?: unknown };
      const user = findOr404(db.users, targetIdOf(a), "user"); // 目标定位 + 管理范围校验已在 dispatch 完成
      if (typeof a.displayName !== "string" || a.displayName.trim() === "") fail(ERROR_CODE.USER_FIELDS_INVALID, "displayName required");
      const displayName = a.displayName.trim();
      const phone = readPhone(a.phone);
      if (liveUsers(db).some((u) => u.id !== user.id && u.phone === phone)) fail(ERROR_CODE.USER_PHONE_TAKEN, `phone taken: ${phone}`);
      // D12 修订：已关联员工的账户——姓名/手机号以员工档案为准，账户页不可修改
      const linkedEmployee = db.employees.find((e) => e.userId === user.id);
      if (linkedEmployee && (displayName !== linkedEmployee.name || phone !== linkedEmployee.phone)) {
        fail(ERROR_CODE.ACCOUNT_PROFILE_MASTERED, "linked employee profile is master", user.id);
      }
      const roleIds = readAssignableRoles(ctx.user, db, a.roleIds);
      // D12 修订：超管角色不可转授给其他账户，也不可从现有超管账户移除（保持唯一超管账户稳定）
      const hadSuper = user.roleIds.includes(SUPERADMIN_ROLE_ID);
      const hasSuper = roleIds.includes(SUPERADMIN_ROLE_ID);
      if (hadSuper !== hasSuper) {
        fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, hadSuper ? "cannot remove superadmin role" : "cannot grant superadmin role", user.id);
      }
      user.displayName = displayName;
      user.phone = phone;
      user.roleIds = roleIds;
      bump(user);
      hooks.revokeUserTokens(user.id); // 角色可能变化：吊销会话，消除客户端的过期快照（D36）
      return { id: user.id };
    },
    "user.resetPassword": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; passwordHash?: unknown; passwordCipher?: unknown };
      const user = findOr404(db.users, targetIdOf(a), "user");
      if (typeof a.passwordHash !== "string" || a.passwordHash === "") fail(ERROR_CODE.PASSWORD_POLICY, "passwordHash required");
      if (typeof a.passwordCipher !== "string" || a.passwordCipher === "") fail(ERROR_CODE.PASSWORD_POLICY, "passwordCipher required"); // 与散列成对注入（D39）
      user.passwordHash = a.passwordHash; // 随机密码的散列；明文只在认证控制器的响应里出现一次
      user.passwordCipher = a.passwordCipher; // 随机密码的密文：超管此后可经 user.revealPassword 再查看
      bump(user);
      hooks.revokeUserTokens(user.id);
      return { id: user.id };
    },
    "user.delete": (ctx, args, db) => {
      const user = findOr404(db.users, targetIdOf(args), "user");
      if (user.roleIds.includes(SUPERADMIN_ROLE_ID)) {
        fail(ERROR_CODE.SUPERADMIN_POLICY_VIOLATION, "cannot delete superadmin account", user.id);
      }
      const at = now();
      user.deleted = true; // 软删除（D33，口径同 D25）：不可登录、不可被管理；名下单据与审计字段保留
      user.updatedAt = at;
      hooks.revokeUserTokens(user.id);
      // D12 修订：清理关联员工指向；其作为直属领导的待审批请假单失效并通知申请人；名下账户待办改派兜底超管
      const invalidatedLeaderLeaves: Array<{ employeeId: string; leaveIds: string[] }> = [];
      for (const emp of db.employees) {
        if (emp.userId !== user.id) continue;
        emp.userId = null;
        emp.updatedAt = at;
        invalidatedLeaderLeaves.push(...invalidatePendingLeavesAwaitingLeader(db, emp.id, at));
        invalidatePendingLeavesOfEmployee(db, emp.id, at);
      }
      reassignAccountLinkRequests(db, user.id);
      return { id: user.id, invalidatedLeaderLeaves };
    },
    "user.revealPassword": (ctx, args, db) => {
      // 查看密码（D39，仅演示环境）：只读。权限点与管理范围校验由 dispatch 统一完成，这里只取回密文——
      // 解密在认证控制器（异步运算不进总线），密文不出服务端边界
      const user = findOr404(db.users, targetIdOf(args), "user");
      return { id: user.id, passwordCipher: user.passwordCipher };
    },
    "role.create": (ctx, args, db) => {
      const a = (args ?? {}) as { name?: unknown; level?: unknown; dataScope?: unknown; permissions?: unknown };
      const name = readRoleName(db, a.name, null);
      const level = readRoleLevel(ctx.user, a.level);
      const dataScope = readDataScope(a.dataScope);
      const permissions = readPermissionList(a.permissions);
      checkRolePermissions(ctx.user, permissions, level, true); // 新建一律比较克隆
      db.seq.role += 1;
      const id = `ROLE-${String(db.seq.role).padStart(4, "0")}`;
      const at = now();
      db.roles.push({ id, name, level, permissions, dataScope, deleted: false, createdAt: at, updatedAt: at });
      return { id };
    },
    "role.update": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; name?: unknown; level?: unknown; dataScope?: unknown; permissions?: unknown };
      const role = findOr404(db.roles, targetIdOf(a), "role"); // 现层级 < 操作者层级已由管理范围校验保证
      const name = readRoleName(db, a.name, role.id);
      const level = readRoleLevel(ctx.user, a.level);
      const dataScope = readDataScope(a.dataScope);
      const permissions = readPermissionList(a.permissions);
      const permissionSetChanged = !samePermissionSet(permissions, role.permissions);
      checkRolePermissions(ctx.user, permissions, level, permissionSetChanged); // 克隆规则仅在权限集合变化时比较
      const snapshotChanged = permissionSetChanged || level !== role.level || dataScope !== role.dataScope; // 须在落账前比较
      role.name = name;
      role.level = level;
      role.dataScope = dataScope;
      role.permissions = permissions;
      bump(role);
      if (snapshotChanged) revokeRoleHolders(db, role.id); // 权限/层级/数据范围变化 → 持有者的会话快照过期
      return { id: role.id };
    },
    "role.delete": (ctx, args, db) => {
      const role = findOr404(db.roles, targetIdOf(args), "role");
      if (role.id === SUPERADMIN_ROLE_ID) fail(ERROR_CODE.SUPERADMIN_LINK_PROTECTED, "cannot delete superadmin role", role.id);
      if (liveUsers(db).some((u) => u.roleIds.includes(role.id))) {
        fail(ERROR_CODE.ROLE_IN_USE, `role in use: ${role.id}`, role.id); // 引用拒删，防悬挂 roleIds
      }
      clearRolePositions(db, role.id); // D12：删除角色时解除职位关联
      role.deleted = true;
      bump(role);
      return { id: role.id };
    },

    // ── 系统 ──
    // ── HRM 员工（H1，2026-12-25；H2 修订）：人事录入——全部字段业务人工填写
    // （随机生成仅属于种子初始数据，用户裁决修订），服务端逐项校验后落档。
    // D10 起录入即待审批（用户提案）：待审批数据存 employeeAudits（完整提案）；员工表只建
    // **空壳行**（仅 id + 关联待审批 id，其余字段占位空值）——查询投影对 create 行以提案数据
    // 覆盖展示（"显示时候显示待审核表的数据"）；审批通过把提案覆盖到员工行，驳回真删空壳行 ──
    "emp.create": (ctx, args, db) => {
      const core = readEmployeeCore(db, args);
      const positionRank = db.positions.find((p) => p.id === core.positionId)!.rank;
      const draft: EmployeeDraft = { ...core, leaderId: readLeaderId(db, args, "", core.deptId, positionRank) }; // 入职恒在岗（在岗↔请假由请假系统驱动）
      // D12：员工手机号将被自动建号用作登录手机号 → 不得与未删除账户冲突（前置校验，避免入职审批时失败）
      if (liveUsers(db).some((u) => u.phone === draft.phone)) fail(ERROR_CODE.USER_PHONE_TAKEN, `employee phone taken: ${draft.phone}`);
      db.seq.emp += 1;
      const id = `EE-${String(db.seq.emp).padStart(4, "0")}`;
      const at = now();
      db.seq.ea += 1;
      const auditId = `EA-${String(db.seq.ea).padStart(4, "0")}`;
      db.employeeAudits.push({
        id: auditId, employeeId: id, op: "create", data: cloneDraft(draft),
        submittedBy: ctx.user.id, submittedAt: at,
      });
      db.employees.push({
        id, // 空壳行（D10 用户口径）：仅 id + 关联待审批 id，其余字段占位空值——展示时以待审批表数据为准
        name: "", pinyin: "", phone: "", photo: "", deptId: "", positionId: "",
        address: { text: "", lng: 0, lat: 0 },
        age: 0, gender: "male", salary: 0, certificates: [], education: "本科",
        userId: null, // emp.create 恒建无账户档案（车间工人/职能新增基层）；账户持有者档案由 user.create 同步生成
        workStatus: "on_duty", annualLeaveDays: 10, leaderId: null, // 空壳默认值——提案通过时 leaderId 随 applyEmployeeDraft 落账
        employeeNo: employeeNoOf(at, id), approvalId: auditId,
        createdAt: at, createdBy: ctx.user.id, updatedAt: at,
      });
      return { id, auditId };
    },

    // ── D10 人事审批流（用户提案落地）：员工行在待审批期保持原值，通过时才被 audit.data 覆盖──
    // 档案编辑提案（emp:edit，人事管理员）：行数据不动（DTWIN 恒见编辑前）
    "emp.update": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown };
      const emp = findOr404(db.employees, targetIdOf(a), "employee");
      if (emp.approvalId !== null) fail(ERROR_CODE.EMP_PENDING_EXISTS, `pending audit exists: ${emp.id}`, emp.id);
      if (emp.workStatus === "resigned") fail(ERROR_CODE.EMP_RESIGNED, `resigned readonly: ${emp.id}`, emp.id);
      const core = readEmployeeCore(db, args);
      const positionRank = db.positions.find((p) => p.id === core.positionId)!.rank;
      const draft = cloneDraft({ ...core, leaderId: readLeaderId(db, args, emp.id, core.deptId, positionRank) }); // 校验先行（失败零副作用）
      if (liveUsers(db).some((u) => u.phone === draft.phone && u.id !== emp.userId)) {
        fail(ERROR_CODE.USER_PHONE_TAKEN, `employee phone taken: ${draft.phone}`);
      }
      const at = now();
      db.seq.ea += 1;
      const auditId = `EA-${String(db.seq.ea).padStart(4, "0")}`;
      db.employeeAudits.push({
        id: auditId, employeeId: emp.id, op: "update", data: draft,
        submittedBy: ctx.user.id, submittedAt: at,
      });
      emp.approvalId = auditId;
      bump(emp); // 提案挂档时刻（数据未被改动）
      return { id: emp.id, auditId };
    },

    // 辞退提案（emp:dismiss，人事管理员）：行保持在职展示（DTWIN 不变），通过置已离职归档（假删除）
    "emp.dismiss": (ctx, args, db) => {
      const emp = findOr404(db.employees, targetIdOf(args), "employee");
      if (emp.approvalId !== null) fail(ERROR_CODE.EMP_PENDING_EXISTS, `pending audit exists: ${emp.id}`, emp.id);
      if (emp.workStatus === "resigned") fail(ERROR_CODE.EMP_RESIGNED, `resigned readonly: ${emp.id}`, emp.id);
      const at = now();
      db.seq.ea += 1;
      const auditId = `EA-${String(db.seq.ea).padStart(4, "0")}`;
      db.employeeAudits.push({
        id: auditId, employeeId: emp.id, op: "dismiss", data: null,
        submittedBy: ctx.user.id, submittedAt: at,
      });
      emp.approvalId = auditId;
      bump(emp);
      return { id: emp.id, auditId };
    },

    // 审批裁决（emp:audit，业务经理/超管——职责分离决议 #2）：通过 data 覆盖（dismiss 置已离职）；
    // 驳回仅清关联，create 驳回另需真删除员工行（其余员工行待审批期未被改动，无需还原）
    "emp.audit": (ctx, args, db) => {
      const a = (args ?? {}) as { id?: unknown; pass?: unknown };
      if (typeof a.pass !== "boolean") fail(ERROR_CODE.VALIDATION, "pass must be boolean");
      void ctx;
      const emp = findOr404(db.employees, targetIdOf(a), "employee");
      const auditId = emp.approvalId;
      if (auditId === null) fail(ERROR_CODE.EMP_NOT_PENDING, `no pending audit: ${emp.id}`, emp.id);
      const audit = db.employeeAudits.find((x) => x.id === auditId) ?? fail(ERROR_CODE.EMP_NOT_PENDING, `audit row missing: ${auditId}`, emp.id);
      const at = now();
      // 审批行与关联随即删除——op/提交人/员工名经命令结果转出（通知规则从 result.data 取收件人）
      const result: {
        id: string;
        op: string;
        pass: boolean;
        submittedBy: string;
        employeeName: string;
        autoAccount?: { userId: string; username: string };
        needAccountLink?: { leaderUserId: string; employeeId: string };
        invalidatedLeaveIds?: string[];
        invalidatedLeaderLeaves?: Array<{ employeeId: string; leaveIds: string[] }>;
      } = {
        id: emp.id, op: audit.op, pass: a.pass, submittedBy: audit.submittedBy,
        // D12 修正：crate 空壳行 name 为空——通知取提案姓名（驳回真删后 db 无从读取，也须靠结果转出）
        employeeName: audit.data?.name ?? emp.name,
      };
      // D12：入职职位已关联角色时，手机号冲突须在覆盖员工行之前拦截（失败零副作用）
      const createDraft = audit.op === "create" && a.pass ? audit.data : null;
      if (createDraft) {
        const position = db.positions.find((p) => p.id === createDraft.positionId);
        // D12 修订：超管档职位（厂长）不自动建号，跳过手机号占用预检
        const isSuperPosition = position !== undefined && (position.rank === 4 || position.roleId === SUPERADMIN_ROLE_ID);
        const role = position?.roleId ? db.roles.find((r) => r.id === position.roleId && !r.deleted) : undefined;
        if (!isSuperPosition && role && liveUsers(db).some((u) => u.phone === createDraft.phone)) {
          fail(ERROR_CODE.USER_PHONE_TAKEN, `phone taken when auto-creating account: ${createDraft.phone}`);
        }
      }
      const previousLeaderId = emp.leaderId;
      const updateDraft = audit.op === "update" && a.pass ? audit.data : null;
      if (updateDraft && emp.userId !== null) {
        const linkedUser = liveUsers(db).find((u) => u.id === emp.userId);
        if (linkedUser && liveUsers(db).some((u) => u.id !== linkedUser.id && u.phone === updateDraft.phone)) {
          fail(ERROR_CODE.USER_PHONE_TAKEN, `phone taken when updating linked account: ${updateDraft.phone}`);
        }
      }
      if (a.pass) {
        if (audit.op === "dismiss") {
          emp.workStatus = "resigned"; // 归档假删除：行保留
          // D12 修订：离职即停用关联账户（超管账户永不停止），并让相关 pending 请假单失效
          invalidatePendingLeavesOfEmployee(db, emp.id, at);
          const leaderGroups = invalidatePendingLeavesAwaitingLeader(db, emp.id, at);
          if (leaderGroups.length > 0) result.invalidatedLeaderLeaves = leaderGroups;
          if (emp.userId !== null) {
            const linkedUser = db.users.find((u) => u.id === emp.userId);
            if (linkedUser && linkedUser.roleIds.includes(SUPERADMIN_ROLE_ID)) {
              // 超管账户永远不停用：保留 userId 与账户
            } else {
              if (linkedUser && !linkedUser.deleted) {
                linkedUser.deleted = true;
                linkedUser.updatedAt = at;
                hooks.revokeUserTokens(linkedUser.id);
              }
              emp.userId = null;
              if (linkedUser) reassignAccountLinkRequests(db, linkedUser.id);
            }
          }
        } else if (audit.data) {
          applyEmployeeDraft(emp, audit.data); // create/update：提案覆盖员工行
          if (audit.op === "update") {
            // D12 修订：员工档案为主——同步关联未删除账户的姓名/手机号（用户名/密码/角色不同步）
            if (emp.userId !== null) {
              const linkedUser = liveUsers(db).find((u) => u.id === emp.userId);
              if (linkedUser) {
                linkedUser.displayName = emp.name;
                linkedUser.phone = emp.phone;
                linkedUser.updatedAt = at;
              }
            }
            // D12 修订：直属领导变更 → 该员工 pending 请假单失效（approved 保持有效）
            if (audit.data.leaderId !== previousLeaderId) {
              const invalidated = invalidatePendingLeavesOfEmployee(db, emp.id, at);
              if (invalidated.length > 0) result.invalidatedLeaveIds = invalidated;
            }
          }
        }
      } else if (audit.op === "create") {
        const idx = db.employees.indexOf(emp);
        if (idx >= 0) db.employees.splice(idx, 1); // 驳回入职：真删除（用户口径）
      }
      if (a.pass && audit.op === "create" && audit.data) {
        // D12：入职账号联动——职位已关联角色 → 自动建号（拼音用户名 + 冲突序号）；
        // 未关联角色 → 沿 leaderId 向上找有 SYS 权限的领导写待办并通知（由领导手动建号关联）；
        // D12 修订：超管档职位（厂长）不自动建号、不写待办（超管账号不可新建，只能由超管自行切换职位关联）
        const position = db.positions.find((p) => p.id === emp.positionId);
        const isSuperPosition = position !== undefined && (position.rank === 4 || position.roleId === SUPERADMIN_ROLE_ID);
        const role = position?.roleId ? db.roles.find((r) => r.id === position.roleId && !r.deleted) : undefined;
        if (!isSuperPosition) {
          if (role) {
            const user = createAutoAccount(db, emp, role.id, at);
            emp.userId = user.id;
            result.autoAccount = { userId: user.id, username: user.username };
          } else {
            const leaderUserId = resolveAccountLinkLeaderUserId(db, emp);
            if (leaderUserId !== "") {
              appendAccountLinkRequest(db, leaderUserId, emp.id, at);
              result.needAccountLink = { leaderUserId, employeeId: emp.id };
            }
          }
        }
      }
      emp.approvalId = null;
      const auditIdx = db.employeeAudits.indexOf(audit);
      if (auditIdx >= 0) db.employeeAudits.splice(auditIdx, 1);
      if (db.employees.includes(emp)) bump(emp);
      return result;
    },

    // ── D11 请假（2026-12-27）：单级直属领导审批；逻辑在 leave.service（字段/重叠/审批/年假扣减）──
    "leave.apply": (ctx, args, db) => applyLeave(db, ctx, args, now()),
    "leave.audit": (ctx, args, db) => auditLeave(db, ctx, args, now()),

    // ── D12 组织管理（2026-12-28）：部门/职位 CRUD + 职位↔角色 1:1 关联（范围/守卫在 org.service）──
    "dept.create": (ctx, args, db) => createDept(db, ctx, args),
    "dept.update": (ctx, args, db) => updateDept(db, ctx, args),
    "dept.delete": (ctx, args, db) => deleteDept(db, ctx, args),
    "pos.create": (ctx, args, db) => createPos(db, ctx, args),
    "pos.update": (ctx, args, db) => updatePos(db, ctx, args),
    "pos.delete": (ctx, args, db) => deletePos(db, ctx, args),
    "pos.bindRole": (ctx, args, db) => bindPositionRole(db, ctx, args),
    "role.bindPosition": (ctx, args, db) => bindRolePosition(db, ctx, args),

    "sys.reset": (ctx, args, db) => {
      // 【预留命令】规划中的服务端 GUI（模拟终端）专用入口，前端暂无调用方（勿因"零引用"删除）。
      // 就地重建种子（保持引用稳定：engine/transport 闭包持有的 db 不失效）
      Object.assign(db, buildSeedDb());
      return { ok: true };
    },
  };

  function dispatch(
    db: FactoryDb,
    ctx: CommandContext | undefined,
    method: CommandType,
    args: unknown,
  ): BusinessResult<unknown> {
    try {
      // 防御性兜底：stub 只发已知方法，未登记 → UNKNOWN_COMMAND（架构文档 §4.7）
      const permission = (COMMAND_PERMISSION as Record<string, Permission | undefined>)[method];
      if (!permission) fail(ERROR_CODE.UNKNOWN_COMMAND, `unknown command: ${method}`);
      // ① 操作者上下文必带（I13）——它同时是单据 createdBy 的来源
      if (!ctx?.user) fail(ERROR_CODE.FORBIDDEN, "no user context");
      // ② 功能权限（拦纵向越权）
      if (!hasPermission(ctx.user, permission)) fail(ERROR_CODE.FORBIDDEN, `missing permission: ${permission}`);
      // ③④ 目标定位 + 横向数据权限（拦横向越权）+ 转移表查表
      const targetSpec = TARGET_RESOURCE[method];
      let target: { status: string } | undefined;
      if (targetSpec) {
        const list = db[targetSpec.list] as unknown as ReadonlyArray<{ id: string; status?: string; createdBy?: string }>;
        const target1 = list.find((x) => x.id === targetIdOf(args));
        if (!target1) fail(ERROR_CODE.NOT_FOUND, `${targetSpec.entity} not found: ${targetIdOf(args)}`);
        // 软删除数据对所有命令不可达（D25）：等价 NOT_FOUND——防已删除单据被 audit/receive 等命令"复活"
        if ("deleted" in target1 && target1.deleted === true) {
          fail(ERROR_CODE.NOT_FOUND, `${targetSpec.entity} deleted: ${target1.id}`);
        }
        // own 语义（D14）：单据按 createdBy 校验；设备等主数据无归属概念，跳过
        if (ctx.user.dataScope === "own" && typeof target1.createdBy === "string" && target1.createdBy !== ctx.user.id) {
          fail(ERROR_CODE.FORBIDDEN, `dataScope own: ${targetSpec.entity} ${target1.id} not owned`);
        }
        // 管理范围（D32 全覆盖规则，§3.9）：账户/角色的写命令只作用于操作者可管理的对象
        if (targetSpec.manage === "role" && !canManageRole(ctx.user, target1 as unknown as Role)) {
          fail(ERROR_CODE.ROLE_OUT_OF_SCOPE, `role out of scope: ${target1.id}`, target1.id);
        }
        if (targetSpec.manage === "user" && !canManageAccount(ctx.user, target1 as unknown as User, db.roles)) {
          fail(ERROR_CODE.USER_OUT_OF_SCOPE, `user out of scope: ${target1.id}`, target1.id);
        }
        target = { status: target1.status ?? "" };
        // 转移表白名单（I3/I12）：create 类不在 TARGET_RESOURCE（无目标态），引擎事件不经 dispatch；
        // noTransition（软删除，D22）无目标态不查表，handler 手动守卫
        if (!targetSpec.noTransition) {
          const currentStatus = target.status;
          const hit = TRANSITIONS.some(
            (t) => t.entity === targetSpec.entity && t.event === method && t.from.includes(currentStatus),
          );
          if (!hit) fail(ERROR_CODE.INVALID_TRANSITION, `${targetSpec.entity}@${currentStatus} -${method}->`, target1.id);
        }
      }
      // ⑤⑥ 守卫 + 副作用（handler 内先校验后落账）
      const handler = handlers[method];
      if (!handler) fail(ERROR_CODE.NOT_IMPLEMENTED, `command not implemented yet: ${method}`);
      const data = handler(ctx, args, db);
      // 【自动】转移检查（§3.3）+ I1 兜底断言
      applyAutoTransitions(db);
      inventory.assertNoNegativeStock(db);
      return ok(data);
    } catch (e) {
      if (isDomainError(e)) return { code: e.code, data: undefined };
      throw e; // 非领域异常 → 传输层转 500
    }
  }

  /** 【自动】转移：工单 start/report/cancel 事务尾部检查（领域文档 §3.3，一次最多触发一条） */
  function applyAutoTransitions(db: FactoryDb): void {
    for (const rule of AUTO_TRANSITIONS) {
      for (const mo of db.productionOrders) {
        if (!rule.from.includes(mo.status)) continue;
        const workOrders = db.workOrders.filter((w) => w.productionOrderId === mo.id);
        const hasActive = workOrders.some((w) => ACTIVE_WO.includes(w.status));
        const hit =
          rule.when === "any_work_order_in_progress"
            ? workOrders.some((w) => w.status === "in_progress")
            : mo.completedQty >= mo.qty && !hasActive; // production_completed_no_active_work_order（I8）
        if (hit) mo.status = rule.target as ProductionOrderStatus;
      }
    }
  }

  return { dispatch };
}
