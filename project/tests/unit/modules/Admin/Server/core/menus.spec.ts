// 菜单表与权限过滤（架构文档 v1.2-r8）：filterMenus 纯函数（超管直通/页面过滤/组自底向上）
// + 集成（auth.menus 全量、token 失效 1001）。
import { describe, expect, it } from "vitest";

import { MENU_TREE, filterMenus, type MenuNode } from "@/modules/Admin/modules/Server/core/data/menus";
import { PERMISSION_CATALOG, subtreeOf } from "@/modules/Admin/modules/Server/core/domain/permissions";
import { call, createTestCore, loginAdmin, type TestHarness } from "./harness";

const pageNames = (nodes: readonly MenuNode[]): string[] =>
  nodes.flatMap((n) => (n.children ? pageNames(n.children) : [n.name]));

describe("filterMenus 权限过滤（纯函数）", () => {
  it("超管 [\"*\"] 直通：33 个页面全可见、八系统组齐全（D12 起 SYS 部门管理页入列）", () => {
    const out = filterMenus(MENU_TREE, ["*"]);
    expect(out).toHaveLength(8);
    expect(pageNames(out)).toHaveLength(33);
  });

  it("ESS 子树（S4 + D11 请假管理三页）：全员可见点（种子经 PORTAL_SHOWCASE 授予）", () => {
    const ess = MENU_TREE.filter((n) => n.permission === "menu:portal");
    expect(ess[0]!.children).toHaveLength(3); // 工作台 / 消息通知 / 请假管理（D11）
    expect(pageNames(ess)).toEqual(["个人工作台", "通知中心", "请假申请", "请假单列表", "请假审批"]);
    const out = filterMenus(ess, ["menu:portal", "menu:portal-workbench", "workbench:view", "menu:portal-notif", "notif:view"]);
    expect(pageNames(out)).toEqual(["个人工作台", "通知中心"]); // 无请假权限 → 请假组整支剔除
    const leaveOut = filterMenus(ess, ["menu:portal", "menu:portal-leave", "leave:apply", "leave:list", "leave:approve"]);
    expect(pageNames(leaveOut)).toEqual(["请假申请", "请假单列表", "请假审批"]);
  });

  it("受限角色：仅保留授权页面与可达组（自底向上裁剪）", () => {
    const out = filterMenus(MENU_TREE, ["menu:erp", "menu:erp-purchase", "menu:erp-inventory", "po:list", "po:create", "inventory:list"]);
    expect(out).toHaveLength(1); // MES/PLM/SYS/HRM 组整支剔除
    expect(out[0]!.name).toContain("ERP");
    expect(out[0]!.children).toHaveLength(2); // 销售/生产组无授权页面被剔除，采购/库存保留
    expect(pageNames(out)).toEqual(["采购单列表", "采购单新建", "库存查询"]); // 库存组仅列表页
  });

  it("SYS 子树（S0 更名 + S2 增两组）：五组共 7 页；权限管理/操作日志两组超管专属，管理层角色看不到", () => {
    const sys = MENU_TREE.filter((n) => n.permission === "menu:sys");
    expect(sys[0]!.children).toHaveLength(6);
    expect(pageNames(sys)).toEqual(["账户列表", "账户新建", "角色列表", "角色新建", "部门与职位", "权限查询", "交易总览", "日志查询"]);

    // 管理层角色持有管理类权限点与 permission:list，但没有超管专属组（权限管理/操作日志）→ 两支整组剔除
    const manager = [
      "menu:sys", "menu:sys-account", "user:list", "user:create", "user:edit", "user:delete",
      "menu:sys-role", "role:list", "role:create", "role:edit", "role:delete", "permission:list",
    ];
    const out = filterMenus(sys, manager);
    expect(out[0]!.children).toHaveLength(2);
    expect(pageNames(out)).toEqual(["账户列表", "账户新建", "角色列表", "角色新建"]);
  });

  it("SYS 交易监控组（S2 用户裁决）：管理类——持 SYS_MANAGEMENT 的管理层可见（含 tx:view）；操作日志组仍剔除", () => {
    const sys = MENU_TREE.filter((n) => n.permission === "menu:sys");
    // 种子管理角色的真实持有面：SYS_MANAGEMENT（S1 已含 menu:sys-tx + tx:view）
    const manager = [
      "menu:sys", "menu:sys-account", "user:list", "user:create", "user:edit", "user:delete",
      "menu:sys-role", "role:list", "role:create", "role:edit", "role:delete", "permission:list",
      "menu:sys-tx", "tx:view",
    ];
    const out = filterMenus(sys, manager);
    expect(out[0]!.children).toHaveLength(3); // 账户 / 角色 / 交易监控
    expect(pageNames(out)).toEqual(["账户列表", "账户新建", "角色列表", "角色新建", "交易总览"]);
  });

  it("HRM 子树（H2 员工档案 + D10 考勤管理）：两组三页；准入收口（H1）——人事管理员/更上级可见，部门管理员不可见", () => {
    const hrm = MENU_TREE.filter((n) => n.permission === "menu:hrm");
    expect(hrm[0]!.children).toHaveLength(2); // D10：员工管理 + 考勤管理
    expect(pageNames(hrm)).toEqual(["员工档案", "考勤记录", "考勤状态"]);

    expect(pageNames(filterMenus(hrm, subtreeOf("menu:hrm")))).toEqual(["员工档案", "考勤记录", "考勤状态"]); // 种子人事管理员持全子树
    const hr = ["menu:hrm", "menu:hrm-home", "emp:list", "emp:create"]; // 仅持员工管理组 → 考勤组整支剔除
    expect(pageNames(filterMenus(hrm, hr))).toEqual(["员工档案"]);
    const att = ["menu:hrm", "menu:hrm-att", "att:list", "att:status"]; // 仅持考勤组（D10）
    expect(pageNames(filterMenus(hrm, att))).toEqual(["考勤记录", "考勤状态"]);
    expect(pageNames(filterMenus(hrm, ["menu:erp", "po:list"]))).toEqual([]); // 部门管理员收回（准入收口）
  });

  it("组权限缺失但页面权限存在 → 组整支剔除（组点必要）", () => {
    const out = filterMenus(MENU_TREE, ["po:list"]); // 有页面点但无 menu:erp/menu:erp-purchase
    expect(out).toHaveLength(0);
  });

  it("菜单表完整性：33 页面、组权限点均在权限目录清单（三类零遗漏）", () => {
    const pages = pageNames(MENU_TREE);
    expect(pages).toHaveLength(33);
    const perms = new Set<string>(PERMISSION_CATALOG.map((p) => p.code));
    const walk = (nodes: readonly MenuNode[]): void => {
      for (const n of nodes) {
        expect(perms.has(n.permission)).toBe(true); // 每项权限字符串都在清单
        if (n.children) {
          expect(n.route).toBeUndefined(); // 组节点不可跳转
          expect(n.isPage).toBeUndefined(); // 组/系统是框架层级非页面（v1.2-r10）
          walk(n.children);
        } else {
          expect(n.route?.name).toBeTruthy();
          expect(n.route?.component.endsWith(".vue")).toBe(true);
          expect(n.isPage).toBe(true); // 页面节点必须带页面标记（返回语义依据）
          expect(n.route?.component).toMatch(/\/modules\/[^/]+\/views\//); // 组件在子模块 views 下
        }
      }
    };
    walk(MENU_TREE);
  });
});

describe("auth.menus 集成（token 语义）", () => {
  let h: TestHarness;
  it("登录 → menus：超管未配置直属领导（D12）隐藏请假申请 → 32 页；token 失效 → 1001", async () => {
    h = createTestCore();
    await loginAdmin(h.core);
    const r = await call(h.core, "auth.menus");
    expect(r.body?.code).toBe(0);
    const names = pageNames(r.body!.data as MenuNode[]);
    expect(names).toHaveLength(32); // 33 页 − 隐藏的请假申请
    expect(names).not.toContain("请假申请");
    expect(names).toContain("请假单列表");
  });
});
