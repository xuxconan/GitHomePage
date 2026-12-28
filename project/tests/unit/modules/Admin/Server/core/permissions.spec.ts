// 权限烟测（架构文档 §4.1/领域文档 §2.11/D34）：映射全覆盖双保险、权限目录结构（parent / dependsOn / 标记列）、
// 通配/缺权、数据范围取宽、会话快照（含账户层级）。
import { describe, expect, it } from "vitest";

import type { CommandType } from "@/modules/Admin/modules/Server/core/dtos";
import {
  buildSessionUser,
  COMMAND_PERMISSION,
  hasPermission,
  PERMISSION_CATALOG,
  PERMISSION_MAP,
  rootOf,
  subtreeOf,
  widestDataScope,
} from "@/modules/Admin/modules/Server/core/domain/permissions";
import type { Role, SessionUser, User } from "@/modules/Admin/modules/Server/core/domain/types";

const ALL_COMMANDS: CommandType[] = [
  "po.create", "po.update", "po.audit", "po.delete", "po.receive", "po.archive",
  "so.create", "so.update", "so.audit", "so.delete", "so.ship", "so.archive",
  "mo.create", "mo.update", "mo.audit", "mo.delete", "mo.release", "mo.cancel", "mo.archive",
  "wo.create", "wo.pick", "wo.start", "wo.report", "wo.cancel",
  "eco.create", "eco.submit", "eco.approve", "eco.reject", "eco.release", "eco.cancel",
  "eq.maintain", "eq.resume",
  "sys.reset",
  "user.create", "user.update", "user.resetPassword", "user.delete", "user.revealPassword",
  "role.create", "role.update", "role.delete",
  "emp.create", "emp.update", "emp.dismiss", "emp.audit", // D10：编辑/辞退提案 + 审批裁决
  "leave.apply", "leave.audit", // D11：请假申请 / 直属领导审批
  "dept.create", "dept.update", "dept.delete", "pos.create", "pos.update", "pos.delete", // D12：部门/职位 CRUD
  "pos.bindRole", "role.bindPosition", // D12：职位↔角色关联
];

describe("permissions 权限映射", () => {
  it("COMMAND_PERMISSION 与 CommandType 双向一致（零遗漏的类型化落地）", () => {
    const keys = Object.keys(COMMAND_PERMISSION);
    expect(keys).toHaveLength(ALL_COMMANDS.length);
    for (const cmd of ALL_COMMANDS) expect(keys).toContain(cmd);
  });

  it("每个映射的权限点都在权限目录主清单中", () => {
    const catalogCodes = PERMISSION_CATALOG.map((p) => p.code);
    for (const p of Object.values(COMMAND_PERMISSION)) expect(catalogCodes).toContain(p);
  });

  it('["*"] 通配恒通过；缺权拒绝；无用户拒绝（I13）', () => {
    const superUser: SessionUser = {
      id: "U-001", username: "admin", displayName: "超级管理员", roleIds: ["role-superadmin"],
      permissions: ["*"], dataScope: "all", level: 9,
    };
    const lowUser: SessionUser = { ...superUser, id: "U-002", permissions: ["po:create"], level: 1 };
    expect(hasPermission(superUser, "sys:reset")).toBe(true);
    expect(hasPermission(lowUser, "po:create")).toBe(true);
    expect(hasPermission(lowUser, "so:ship")).toBe(false);
    expect(hasPermission(null, "po:create")).toBe(false);
  });

  it("数据权限取最宽：all > department > own", () => {
    expect(widestDataScope(["own", "department"])).toBe("department");
    expect(widestDataScope(["department", "all"])).toBe("all");
    expect(widestDataScope(["own"])).toBe("own");
    expect(widestDataScope([])).toBe("own");
  });

  it("会话快照：权限取并集、数据范围取最宽、层级取最高（登录时固化）", () => {
    const clerk: User = {
      id: "U-002", username: "clerk", passwordHash: "x", passwordCipher: "x",
      phone: "13000000000", displayName: "专员",
      roleIds: ["a", "b"],
      deleted: false, createdAt: 0, updatedAt: 0,
    };
    const roleA: Role = {
      id: "a", name: "A", level: 1, permissions: ["po:create"], dataScope: "own", deleted: false, createdAt: 0, updatedAt: 0,
    };
    const roleB: Role = {
      id: "b", name: "B", level: 3, permissions: ["so:ship", "po:audit"], dataScope: "department", deleted: false, createdAt: 0, updatedAt: 0,
    };
    const session = buildSessionUser(clerk, [roleA, roleB]);
    expect([...session.permissions].sort()).toEqual(["po:audit", "po:create", "so:ship"]);
    expect(session.dataScope).toBe("department");
    expect(session.level).toBe(3);
    expect(buildSessionUser(clerk, []).level).toBe(0); // 无角色为 0
  });
});

describe("权限目录（D34：扁平数组 + parent + dependsOn）", () => {
  const indexOf = new Map(PERMISSION_CATALOG.map((p, i) => [p.code, i]));

  it("编码唯一；每个权限点的上级都在目录内且排在它之前（树的先序，不交叉）", () => {
    expect(new Set(PERMISSION_CATALOG.map((p) => p.code)).size).toBe(PERMISSION_CATALOG.length);
    for (const p of PERMISSION_CATALOG) {
      if (p.parent === null) continue;
      expect(indexOf.has(p.parent)).toBe(true);
      expect(indexOf.get(p.parent)!).toBeLessThan(indexOf.get(p.code)!);
    }
  });

  it("根节点是八个系统菜单点；rootOf 沿 parent 链归到系统", () => {
    const roots = PERMISSION_CATALOG.filter((p) => p.parent === null).map((p) => p.code);
    expect(roots).toEqual(["menu:erp", "menu:mes", "menu:plm", "menu:sys", "menu:dtwin", "menu:gis", "menu:hrm", "menu:portal"]);
    expect(rootOf("workbench:view")).toBe("menu:portal"); // S3：ESS 个人工作台（全员）
    expect(rootOf("po:audit")).toBe("menu:erp");
    expect(rootOf("sys:reset")).toBe("menu:sys"); // S0 更名：系统级命令随 SYS 更名归位
    expect(rootOf("emp:list")).toBe("menu:hrm"); // H2：HRM 子树 = 员工档案页
    expect(rootOf("dtwin:view")).toBe("menu:dtwin");
    expect(rootOf("gis:view")).toBe("menu:gis");
    expect(rootOf("not-exist")).toBeNull();
  });

  it("依赖权限都指向目录内的权限点且不成环；菜单组依赖它要显示的页面与接口", () => {
    for (const p of PERMISSION_CATALOG) {
      for (const dep of p.dependsOn) expect(indexOf.has(dep)).toBe(true);
      const seen = new Set<string>();
      const stack = [...p.dependsOn];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        expect(cur).not.toBe(p.code); // 依赖链绕回自己即成环
        if (seen.has(cur)) continue;
        seen.add(cur);
        stack.push(...(PERMISSION_MAP.get(cur)?.dependsOn ?? []));
      }
    }
    expect(PERMISSION_MAP.get("menu:sys-role")?.dependsOn).toEqual(["role:list", "permission:list"]);
    expect(PERMISSION_MAP.get("menu:sys-tx")?.dependsOn).toEqual(["tx:view"]); // S1：授予交易监控必须同时授页面
    expect(PERMISSION_MAP.get("menu:sys-log")?.dependsOn).toEqual(["log:list"]); // S1：操作日志组依赖页面点
    expect(PERMISSION_MAP.get("menu:portal")?.dependsOn).toEqual(["workbench:view", "notif:view", "leave:apply", "leave:list", "leave:approve"]); // S3 双页 + D11 请假三页依赖封闭
    expect(PERMISSION_MAP.get("menu:hrm")?.dependsOn).toEqual(["emp:list"]); // H2：授予 HRM 菜单必须同时授员工档案页（依赖封闭同 menu:dtwin）
    expect(PERMISSION_MAP.get("menu:erp-purchase")?.dependsOn).toEqual(["po:list"]);
    expect(PERMISSION_MAP.get("menu:gis")?.dependsOn).toEqual(["gis:view", "shipment:list"]); // d9 G4b：GIS 与运货单强关联（用户裁决）
  });

  it("query.list shipments 要求 shipment:list（运货单与 GIS 菜单强关联的接口把守，d9 G4b）", async () => {
    const { createQueryService } = await import("@/modules/Admin/modules/Server/core/services/query.service");
    const { buildSeedDb } = await import("@/modules/Admin/modules/Server/core/data/seed");
    const query = createQueryService();
    const db = buildSeedDb();
    const base = { id: "U-001", username: "u", displayName: "u", roleIds: [], dataScope: "all" as const, level: 9 };
    // 无 shipment:list → 接口拒绝（fail() 短路抛 DomainError，transport 总线统一捕获转业务码）
    expect(() => query.list(db, { ...base, permissions: ["menu:erp"] }, { resource: "shipments" })).toThrow();
    const allowed = query.list(db, { ...base, permissions: ["shipment:list"] }, { resource: "shipments" });
    expect(allowed.code).toBe(0); // 有权限（种子角色经 SHOWCASE 子树自动持有）→ 正常返回
  });

  it("超管专属与管理类由目录的数据标出：permission:list 不超管专属，它所在的菜单组才是", () => {
    const superOnly = PERMISSION_CATALOG.filter((p) => p.superadminOnly).map((p) => p.code).sort();
    expect(superOnly).toEqual(["log:list", "menu:sys-log", "menu:sys-permission", "sys:reset", "user:reveal"]);
    expect(PERMISSION_MAP.get("permission:list")).toMatchObject({ superadminOnly: false, management: false, parent: "menu:sys-permission" });
    expect(PERMISSION_MAP.get("user:reveal")).toMatchObject({ superadminOnly: true, management: false, kind: "api", parent: "menu:sys-account" }); // 查看密码（D39）：超管专属、不标管理类
    // S1（2026-12-24 用户裁决）：操作日志仅超管——菜单组与页面点双双超管专属（审计数据无非超管消费方）
    expect(PERMISSION_MAP.get("menu:sys-log")).toMatchObject({ superadminOnly: true, management: false, kind: "menu", parent: "menu:sys" });
    expect(PERMISSION_MAP.get("log:list")).toMatchObject({ superadminOnly: true, management: false, kind: "page", parent: "menu:sys-log" });
    // S1：交易监控 = 管理员以上（管理类，可授予层级 ≥ 2 角色）
    expect(PERMISSION_MAP.get("menu:sys-tx")).toMatchObject({ superadminOnly: false, management: true, kind: "menu", parent: "menu:sys" });
    expect(PERMISSION_MAP.get("tx:view")).toMatchObject({ superadminOnly: false, management: true, kind: "page", parent: "menu:sys-tx" });
    const management = PERMISSION_CATALOG.filter((p) => p.management).map((p) => p.code).sort();
    expect(management).toEqual([
      "att:list", "att:status", // D10：考勤两页（挂 menu:hrm-att，管理类随 HRM 域）
      "dept:list", "dept:manage", // D12：部门管理页与组织写操作（管理类，挂 menu:sys-dept）
      "emp:audit", "emp:create", "emp:dismiss", "emp:edit", "emp:list", // H1 档案页/录入 + D10 审批流三点（职责分离决议 #2）
      "menu:hrm", "menu:hrm-att", "menu:hrm-home", // H2 占位页退役后仅系统点与组点；D10 增考勤管理组
      "menu:sys", "menu:sys-account", "menu:sys-dept", "menu:sys-role", "menu:sys-tx", // D12 增部门管理组
      "role:create", "role:delete", "role:edit", "role:list",
      "tx:view",
      "user:create", "user:delete", "user:edit", "user:list",
    ]);
  });

  it("subtreeOf：某系统的全部权限点（不含超管专属），按目录顺序", () => {
    const mes = subtreeOf("menu:mes");
    expect(mes[0]).toBe("menu:mes");
    expect(mes).toContain("wo:cancel");
    expect(mes).not.toContain("menu:erp");
    const sys = subtreeOf("menu:sys");
    expect(sys).toContain("permission:list"); // 查询接口的权限对管理层开放
    expect(sys).not.toContain("menu:sys-permission");
    expect(sys).not.toContain("sys:reset");
    const hrm = subtreeOf("menu:hrm"); // H1：占位页 + 员工数据接口（自 menu:sys 归队）——emp:list/emp:create 属
    // menu:hrm-home 子树却在目录中排其后（先序只约束 parent 先于 child），subtreeOf 按目录顺序输出；
    // D10 尾部增考勤管理组三点
    expect(hrm).toEqual([
      "menu:hrm", "menu:hrm-home", "employee:list", "emp:list", "emp:create",
      "emp:edit", "emp:dismiss", "emp:audit", // D10：人事审批流三点
      "menu:hrm-att", "att:list", "att:status", // D10：考勤管理
    ]); // H2：占位页 hr:view 退役
  });
});
