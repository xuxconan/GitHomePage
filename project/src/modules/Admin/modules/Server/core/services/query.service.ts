// 查询服务（架构文档 §4.7 免权限分级②）：免权限点但需登录态，按 dataScope 过滤结果集。
// 管理类资源（accounts/roles/permissions，v1.2-r23）是首批要求页面访问点的资源，且只返回操作者可管理的对象（D32/D35）。
// 通用 list；页面统计（StatCard 等）由客户端 controller 自查询快照派生，服务端暂无聚合接口。
import { ERROR_CODE, fail } from "../domain/error-codes";
import {
  accountLevelOf,
  canManageAccount,
  canManageRole,
  hasPermission,
  PERMISSION_CATALOG,
  type Permission,
} from "../domain/permissions";
import { ok, type BusinessResult, type QueryListArgs } from "../dtos";
import { subordinateIdsOf } from "../domain/leave";
import { SUPERADMIN_ROLE_ID, deptScopeOf } from "../domain/org";
import type { AccountLinkRow, FactoryDb, LeaveProfile, Role, SessionUser, User } from "../domain/types";

const QUERY_RESOURCES = [
  "users",
  "materials",
  "suppliers",
  "boms",
  "inventoryItems",
  "movements",
  "operationLogs", // 操作日志（S1，仅超管：log:list 超管专属，无任何非超管消费方）
  "notifications", // 站内通知（S3）：免权限点需登录态（self-scope），恒按 recipientId = 当前会话过滤
  "departments", // 部门树（H1 静态字典）：登录态可查（录入表单下拉用）
  "positions", // 职位（H1 静态字典）：登录态可查
  "employees", // 雇员主档（H1 真实体，employee:list 把守）：DTWIN 宿舍 + HR 档案页共用
  "attendances", // 考勤打卡记录（D10，仅展示，att:list 把守）：HRM 考勤记录/状态两页消费
  "employeeAudits", // 人事变动待审批单（D10，emp:audit 把守）：HRM 档案页审批面板消费
  "leaveRequests", // 请假单（D11，登录态 self-scope）：本人 + 全部下级（leaderId 链递归）
  "leaveProfiles", // 请假上下文（D11，登录态 self-scope）：当前员工的剩余年假 + 直属领导（申请页/审批页用）
  "deptScopes", // 部门管理范围（D12，登录态 self-scope）：未关联职位只读；已关联=部门子树+严格小于档位职位
  "accountLinkRequests", // 领导待关联员工待办（D12，登录态 self-scope）：账户新建页关联员工下拉
  "roleNames", // 角色名字典（D12 修订，登录态）：部门管理页展示关联角色名（不受角色管理范围过滤，不依赖 role:list）
  "purchaseOrders",
  "shipments",
  "salesOrders",
  "productionOrders",
  "workOrders",
  "equipments",
  "ecos",
  "accounts",
  "roles",
  "permissions",
] as const;

type QueryResource = (typeof QUERY_RESOURCES)[number];
/** 直接对应 db 集合的资源 */
type DbResource = Exclude<QueryResource, "users" | "accounts" | "roles" | "permissions" | "employees" | "leaveProfiles" | "deptScopes" | "accountLinkRequests" | "roleNames">;

/** 要求页面访问点的资源（未标注的仅需登录态）。permissions 的权限点 permission:list 对管理层开放——
 *  角色权限的显示与选择都要查目录；权限查询页只对超管可见，靠的是页面所在的菜单组超管专属（D35）。
 *  employees 的权限点 employee:list 独立于 user:list（d8 数字孪生宿舍展示的数据接口，2026-12-16） */
const RESOURCE_PERMISSION: Partial<Record<QueryResource, Permission>> = {
  shipments: "shipment:list", // d9 G4b（2026-12-23 用户裁决）：运货单与 GIS 菜单强关联，接口同样把守
  operationLogs: "log:list", // S1（2026-12-24 用户裁决）：操作日志仅超管——log:list 超管专属，角色授予面根本拿不到
  accounts: "user:list",
  roles: "role:list",
  permissions: "permission:list",
  employees: "employee:list",
  attendances: "att:list", // D10：考勤数据与考勤页强关联（两页面点 dependsOn 均含 att:list，依赖封闭同 GIS 先例）
  employeeAudits: "emp:audit", // D10：审批队列仅审批人可查（职责分离，决议 #2）
};

/** 排序字段白名单（D24）：仅业务时间维度；order ∈ asc/desc 在调用处校验。
 *  at（S1）：操作日志的时间维度（流水类实体用 at 非 createdAt） */
const SORT_FIELDS = ["createdAt", "approvedAt", "at", "submittedAt"] as const; // D11：submittedAt = 请假单提交时间

export function createQueryService() {
  function list(
    db: FactoryDb,
    user: SessionUser | undefined,
    args: QueryListArgs | undefined,
  ): BusinessResult<readonly Record<string, unknown>[]> {
    const resource = args?.resource;
    if (typeof resource !== "string" || !(QUERY_RESOURCES as readonly string[]).includes(resource)) {
      fail(ERROR_CODE.UNKNOWN_RESOURCE, `unknown query resource: ${String(resource)}`);
    }
    const name = resource as QueryResource;
    const required = RESOURCE_PERMISSION[name];
    if (required && !hasPermission(user ?? null, required)) {
      fail(ERROR_CODE.FORBIDDEN, `missing permission: ${required}`);
    }
    // 权限目录不读 db（代码枚举，模拟数据库里的权限表）：扁平数组原样返回，每行带 parent 与依赖权限，顺序即树的先序
    if (name === "permissions") {
      return ok(PERMISSION_CATALOG.map((p) => ({ ...p, dependsOn: [...p.dependsOn] })));
    }
    // 名字字典（D35）：users 收紧为 { id, displayName } 最小投影——单据列表把创建人/审核人 id 翻成姓名用；
    // 是软删除过滤（D25）的成文例外：包含已删除账户，历史单据的责任人仍能显示姓名
    if (name === "users") {
      return ok(db.users.map((u) => ({ id: u.id, displayName: u.displayName })));
    }
    // 角色名字典（D12 修订）：部门管理页展示关联角色名——登录态可读，不受角色管理范围过滤（管理列表仍走 roles）
    if (name === "roleNames") {
      return ok(db.roles.filter((r) => !r.deleted).map((r) => ({ id: r.id, name: r.name })));
    }
    // 员工列表（H1 切换真实体，d8 §6.1 预告的"接口随迁"）：全字段投影（HR 档案页消费）并附
    // displayName 兼容字段（DTWIN 宿舍零改动）。不做管理范围过滤（HR 全局视图，同审计先例）；
    // 投影含薪水——敏感数据由 employee:list 把守（准入随 HRM 收口：人事 + 更上级 + 超管）。
    // D10 审批态（用户口径修订）：待审批入职（op=create）的员工行为空壳（仅 id+approvalId），
    // 查询投影以提案数据覆盖展示（"显示待审核表的数据"）并附 pendingOp=create——HRM 列表/详情
    // 可见（审核入口在详情抽屉）；DTWIN 等展示消费方须自行过滤 pendingOp=create（待审批入职不出现）。
    // update/dismiss 待审批行照常返回原值（编辑前/在职），附 pendingOp 供徽标/详情 diff
    if (name === "employees") {
      const auditOf = (approvalId: string | null) =>
        approvalId === null ? undefined : db.employeeAudits.find((x) => x.id === approvalId);
      return ok(
        db.employees.map((e) => {
          const audit = auditOf(e.approvalId);
          const op = audit?.op;
          // create 空壳行：以提案字段覆盖展示（id/approvalId/employeeNo/建档审计字段保留员工行自身值）
          const view = op === "create" && audit?.data ? { ...e, ...audit.data } : e;
          return {
            ...view,
            displayName: view.name,
            pendingOp: op === "create" || op === "update" || op === "dismiss" ? op : null,
          };
        }),
      );
    }
    // 账号待办（D12，self-scope）：只返回当前登录领导名下的待关联员工，投影拼员工/职位/部门信息
    if (name === "accountLinkRequests") {
      const rows: AccountLinkRow[] = db.accountLinkRequests
        .filter((r) => r.leaderUserId === user?.id)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((r) => {
          const emp = db.employees.find((e) => e.id === r.employeeId);
          const pos = emp ? db.positions.find((p) => p.id === emp.positionId) : undefined;
          const dept = emp ? db.departments.find((d) => d.id === emp.deptId) : undefined;
          return {
            id: r.id,
            employeeId: r.employeeId,
            employeeName: emp?.name ?? "",
            employeeNo: emp?.employeeNo ?? "",
            phone: emp?.phone ?? "",
            positionId: emp?.positionId ?? "",
            positionName: pos?.name ?? "待分配",
            deptName: dept?.name ?? "待分配",
            createdAt: r.createdAt,
          };
        });
      return ok(rows.map((r) => ({ ...r })));
    }
    // 部门管理范围（D12，self-scope）：按登录账号角色→关联职位计算（未关联职位 hasPosition=false 只读）
    if (name === "deptScopes") {
      return ok([{ ...deptScopeOf(db, user!) }]);
    }
    // 请假上下文（D11，self-scope）：当前登录员工一行——剩余年假 + 部门名 + 直属领导姓名；未关联员工返回 []
    if (name === "leaveProfiles") {
      const me = db.employees.find((e) => e.userId === user?.id);
      if (!me) return ok([]);
      const leader = me.leaderId ? db.employees.find((e) => e.id === me.leaderId) : undefined;
      const dept = db.departments.find((d) => d.id === me.deptId);
      const profile: LeaveProfile = {
        employeeId: me.id,
        employeeNo: me.employeeNo,
        name: me.name,
        deptName: dept?.name ?? "",
        annualLeaveDays: me.annualLeaveDays,
        leaderId: me.leaderId ?? "",
        leaderName: leader?.name ?? "",
      };
      return ok([{ ...profile }]);
    }
    const source = name === "accounts" ? db.users : name === "roles" ? db.roles : db[name as DbResource];
    let rows = source as unknown as ReadonlyArray<Record<string, unknown>>;
    // 通知 self-scope 特判（S3）：恒按收件人过滤——收件人语义优先于 createdBy 惯例，不进 dataScope 通路
    //（ own 过滤按 createdBy 判字段存在性，通知无 createdBy 字段天然不受 own 影响，这里显式按 recipient 收窄）
    if (name === "notifications") {
      rows = rows.filter((row) => row["recipientId"] === (user?.id ?? ""));
    }
    // 请假单 self+subordinates 过滤（D11）：本人 + 按 leaderId 链递归的全部下级（审批资格仍只看单据 leaderId）
    if (name === "leaveRequests") {
      const me = db.employees.find((e) => e.userId === (user?.id ?? ""));
      if (!me) return ok([]);
      const subs = subordinateIdsOf(db.employees, me.id);
      rows = rows.filter((row) => row["employeeId"] === me.id || subs.has(row["employeeId"] as string));
    }
    // 软删除过滤（D25，v1.9）：含 deleted 字段的资源恒不返回已删除数据（先于 dataScope/排序）
    rows = rows.filter((row) => row["deleted"] !== true);
    // 管理范围（D32 全覆盖规则）：账户/角色列表只返回操作者可管理的对象（上面的权限点校验已保证 user 存在）
    const operator = user!;
    if (name === "roles") {
      // D12 修订：超管需在角色页看到 role-superadmin 以切换其关联职位（仅通配超管可见；编辑/删除仍由服务端拒绝）
      const wildcard = operator.permissions.includes("*");
      rows = rows.filter((row) => {
        const role = row as unknown as Role;
        return canManageRole(operator, role) || (wildcard && role.id === SUPERADMIN_ROLE_ID);
      });
    }
    if (name === "accounts") {
      // 账户管理列表：凭据脱敏（C13/D39）恒剔除 passwordHash 与 passwordCipher——密码明文只能经 user.revealPassword 单条取回；
      // 并带派生的账户层级（不落库）
      rows = rows
        .filter((row) => canManageAccount(operator, row as unknown as User, db.roles))
        .map((row) => {
          const rest: Record<string, unknown> = { ...row };
          delete rest["passwordHash"];
          delete rest["passwordCipher"];
          const linkedEmployeeId = db.employees.find((e) => e.userId === row.id)?.id ?? null;
          return { ...rest, level: accountLevelOf(row as unknown as User, db.roles), linkedEmployeeId };
        });
    }
    const scope = user?.dataScope ?? "all";
    // own 语义（D14）：单据类资源按 createdBy 过滤；主数据（物料/BOM/设备）无 createdBy 概念不受限
    const scoped =
      scope === "own" && rows.length > 0 && "createdBy" in rows[0]!
        ? rows.filter((row) => row["createdBy"] === user?.id)
        : rows;
    // 服务端排序（D24，v1.9）：field 白名单（防任意字段排序），order asc/desc；非法参数判 1005；
    // 必须服务端排序——客户端排序在分页场景下页内有序但跨页乱序；缺失排序键（如未审核单无 approvedAt）恒排最后
    const sort = args?.sort;
    if (sort !== undefined) {
      const field = (sort as { field?: unknown }).field;
      const order = (sort as { order?: unknown }).order;
      if (
        typeof field !== "string" || !(SORT_FIELDS as readonly string[]).includes(field) ||
        (order !== "asc" && order !== "desc")
      ) {
        fail(ERROR_CODE.VALIDATION, `invalid sort: ${JSON.stringify(sort)}`);
      }
      const sortField = field as (typeof SORT_FIELDS)[number];
      const dir = order === "asc" ? 1 : -1;
      const sorted = [...scoped].sort((x, y) => {
        const a = x[sortField];
        const b = y[sortField];
        const missA = !(sortField in x) || typeof a !== "number";
        const missB = !(sortField in y) || typeof b !== "number";
        if (missA && missB) return 0;
        if (missA) return 1; // 缺失排序键（如未审核单的 approvedAt）恒排最后
        if (missB) return -1;
        return (a - b) * dir;
      });
      return ok(sorted.map((row) => ({ ...row })));
    }
    return ok(scoped.map((row) => ({ ...row }))); // 浅拷贝快照，调用方不得改动服务端状态
  }

  return { list };
}
