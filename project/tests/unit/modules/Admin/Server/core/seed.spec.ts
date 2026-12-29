// 种子数据烟测（领域文档 §6 / D37）：结构逐项断言，admin 散列与默认散列算法一致性（C13 强耦合把守），
// 演示角色矩阵的层级、管理类门槛（I17）、权限依赖（I18）与"上级覆盖下级"的全覆盖关系（D32）。
import { describe, expect, it } from "vitest";

import {
  ADMIN_PASSWORD_CIPHER,
  ADMIN_PASSWORD_HASH,
  DEMO_PASSWORD_CIPHER,
  DEMO_PASSWORD_HASH,
  buildSeedDb,
} from "@/modules/Admin/modules/Server/core/data/seed";
import { PERMISSION_CATALOG, PERMISSION_MAP, subtreeOf } from "@/modules/Admin/modules/Server/core/domain/permissions";
import type { Employee } from "@/modules/Admin/modules/Server/core";
import { sha256Hash } from "@/modules/Admin/modules/Server/core/security/hash";
import { leaderCandidateProblem } from "@/modules/Admin/modules/Server/core/domain/leader";

describe("seed 种子数据", () => {
  const db = buildSeedDb();

  it("物料：5 项，原料 2 + 成品 3，价格符合 §6", () => {
    expect(db.materials.map((m) => m.code)).toEqual(["A", "B", "AA", "AB", "BB"]);
    expect(db.materials.find((m) => m.code === "A")?.price).toBe(10);
    expect(db.materials.find((m) => m.code === "B")?.price).toBe(25);
    expect(db.materials.find((m) => m.code === "AA")?.price).toBe(80);
    expect(db.materials.filter((m) => m.type === "raw")).toHaveLength(2);
    expect(db.materials.filter((m) => m.type === "finished")).toHaveLength(3);
  });

  it("BOM：三条 v1 全 active，配比 2A / 1A+1B / 2B，ecoId 为 null", () => {
    expect(db.boms).toHaveLength(3);
    expect(db.boms.every((b) => b.status === "active" && b.ecoId === null && b.version === 1)).toBe(true);
    const aa = db.boms.find((b) => b.id === "BOM-AA-v1");
    expect(aa?.lines).toEqual([{ materialCode: "A", qty: 2 }]);
    const ab = db.boms.find((b) => b.id === "BOM-AB-v1");
    expect(ab?.lines).toEqual([
      { materialCode: "A", qty: 1 },
      { materialCode: "B", qty: 1 },
    ]);
  });

  it("供应商字典（2026-12-22）：8 家虚拟供应商，名称唯一、地址含文本与经纬度，含演示链引用的华东原料", () => {
    expect(db.suppliers).toHaveLength(8);
    const names = db.suppliers.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length); // 名称唯一（采购单外键）
    for (const s of db.suppliers) {
      expect(s.address.text.length).toBeGreaterThan(0);
      expect(Number.isFinite(s.address.lng) && Number.isFinite(s.address.lat)).toBe(true); // d9 GIS 落点坐标
    }
    expect(db.suppliers.some((s) => s.name === "华东原料")).toBe(true); // demo.service 演示链引用
  });

  it("库存：5 项全 0 开局，openingBalance 全 0", () => {
    expect(db.inventoryItems).toHaveLength(5);
    expect(db.inventoryItems.every((i) => i.qty === 0 && i.openingBalance === 0)).toBe(true);
    expect(db.movements).toEqual([]);
  });

  it("设备：3 台全 idle 且无占用工单", () => {
    expect(db.equipments.map((e) => e.id)).toEqual(["EQ-001", "EQ-002", "EQ-003"]);
    expect(db.equipments.every((e) => e.status === "idle" && e.workOrderId === null)).toBe(true);
  });

  it("账户：11 个（admin + 10 个演示账户，H1 增人事管理员/专员），手机号自 18500000000 递增，admin 绑定 superadmin", () => {
    expect(db.users).toHaveLength(11);
    const admin = db.users[0];
    expect(admin?.username).toBe("admin");
    expect(admin?.phone).toBe("18500000000");
    expect(admin?.roleIds).toEqual(["role-superadmin"]);
    expect(admin?.passwordHash).toBe(ADMIN_PASSWORD_HASH);
    expect(admin?.passwordCipher).toBe(ADMIN_PASSWORD_CIPHER);
    expect(db.users.slice(0, 10).every((u, i) => u.phone === `1850000000${i}`)).toBe(true);
    expect(db.users[10]!.phone).toBe("18500000010"); // U-011 两位序号进位
    expect(db.users.slice(1).every((u) => u.passwordHash === DEMO_PASSWORD_HASH)).toBe(true);
    expect(db.users.slice(1).every((u) => u.passwordCipher === DEMO_PASSWORD_CIPHER)).toBe(true);
    expect(db.users.every((u) => !u.deleted)).toBe(true);
  });

  it("角色：11 个，层级矩阵与数据范围符合 D37（H1 增人事管理员/专员）；超管通配全部", () => {
    expect(db.roles).toHaveLength(11);
    expect(db.roles.find((r) => r.id === "role-superadmin")).toMatchObject({
      permissions: ["*"],
      dataScope: "all",
      level: 9,
    });
    const levels: Record<string, number> = {
      "role-ops-manager": 3,
      "role-erp-admin": 2,
      "role-mes-admin": 2,
      "role-plm-admin": 2,
      "role-workshop-supervisor": 1,
      "role-erp-clerk": 1,
      "role-mes-operator": 1,
      "role-plm-engineer": 1,
      "role-hr-admin": 2, // 人事部两层（H1）：管理员持 HRM 子树
      "role-hr-assistant": 1, // 职能基层：可接触系统（处理请假/申请等），v1 仅 ESS
    };
    for (const [id, level] of Object.entries(levels)) expect(db.roles.find((r) => r.id === id)?.level).toBe(level);
    expect(db.roles.find((r) => r.id === "role-erp-clerk")?.dataScope).toBe("own");
    expect(db.roles.every((r) => !r.deleted)).toBe(true);
  });

  it("admin 密码 88888888、演示账户密码 123456 的散列与默认散列算法一致（种子↔算法强耦合把守）", async () => {
    await expect(sha256Hash.digest("88888888")).resolves.toBe(ADMIN_PASSWORD_HASH);
    await expect(sha256Hash.digest("123456")).resolves.toBe(DEMO_PASSWORD_HASH);
  });

  it("序列与单据：从零起步，首单号 -0001 起", () => {
    expect(db.seq).toEqual({ po: 0, so: 0, mo: 0, wo: 0, eco: 0, mv: 0, log: 0, nt: 0, emp: 18, u: 11, role: 0, att: 0, ea: 0, lv: 0, dep: 8, pos: 14, al: 0 }); // D10：att/ea；D11：lv；D12：dep/pos/al
    expect(db.purchaseOrders).toEqual([]);
    expect(db.salesOrders).toEqual([]);
    expect(db.productionOrders).toEqual([]);
    expect(db.workOrders).toEqual([]);
    expect(db.ecos).toEqual([]);
  });
});

describe("种子角色矩阵（D32 全覆盖规则 / D34 权限目录）", () => {
  const db = buildSeedDb();
  const byId = new Map(db.roles.map((r) => [r.id, r]));
  const perms = (id: string): string[] => byId.get(id)?.permissions ?? [];
  const staff = db.roles.filter((r) => r.id !== "role-superadmin");
  const covers = (a: string, b: string): boolean => perms(b).every((p) => perms(a).includes(p));

  it("种子权限点都在目录内；超管专属只被通配持有（I16）", () => {
    for (const r of staff) for (const p of perms(r.id)) expect(PERMISSION_MAP.has(p)).toBe(true);
    const superOnly = PERMISSION_CATALOG.filter((p) => p.superadminOnly).map((p) => p.code);
    expect(superOnly).toEqual(["user:reveal", "menu:sys-permission", "sys:reset", "menu:sys-log", "log:list"]); // 目录顺序；user:reveal 查看密码（D39）；menu:sys-log/log:list 操作日志仅超管（S1 用户裁决）
    for (const r of staff) for (const p of superOnly) expect(perms(r.id)).not.toContain(p);
  });

  it("HRM 准入收口（H1 用户裁决）：员工数据归人事部——部门管理员收回，业务经理（更上级）与人事管理员持有", () => {
    expect(perms("role-ops-manager")).toContain("menu:hrm");
    expect(perms("role-hr-admin")).toContain("menu:hrm");
    for (const id of ["role-erp-admin", "role-mes-admin", "role-plm-admin"]) {
      expect(perms(id)).not.toContain("menu:hrm");
    }
  });

  it("部门/职位/雇员种子（H1）：8 部门 / 14 职位 / 18 雇员；职位恒叶子；账户持有者 rank ≥2（人事专员为职能基层例外）；车间工人无账户", () => {
    expect(db.departments).toHaveLength(8);
    expect(db.departments[0]).toMatchObject({ id: "DEP-01", name: "庐州智造厂", parentId: null });
    expect(db.departments.every((d) => d.parentId === null || db.departments.some((p) => p.id === d.parentId))).toBe(true);
    expect(db.positions).toHaveLength(14);
    expect(db.positions.every((p) => db.departments.some((d) => d.id === p.deptId))).toBe(true); // 职位必须挂部门（叶子）
    expect(db.employees).toHaveLength(18);
    const positionById = new Map(db.positions.map((p) => [p.id, p]));
    for (const e of db.employees) {
      if (e.userId !== null) {
        expect(db.users.some((u) => u.id === e.userId)).toBe(true); // 关联账户存在
        const rank = positionById.get(e.positionId)!.rank;
        if (rank === 1) expect(e.positionId).toBe("POS-14"); // rank1 有账户者仅人事专员（职能基层例外）
        else expect(rank === 2 || rank === 3 || rank === 4).toBe(true); // 有角色 = 主任以上（超管为 4 档）
      } else {
        expect(positionById.get(e.positionId)!.rank).toBe(1); // 无账户者恒基层（车间工人）
      }
      expect(db.suppliers.some((sp) => sp.address.text === e.address.text)).toBe(true); // 地址出自世界观池
      expect(e.age).toBeGreaterThanOrEqual(18);
      expect(e.age).toBeLessThanOrEqual(50);
      expect(e.photo).toBe(""); // 占位字段
    }
    // 映射抽检（用户裁决矩阵）：admin=厂长 / zhangsan=采购主任 / 何敏=人事管理员 / 苏晓=人事专员
    const nameOf = (uid: string | null): Employee | undefined => db.employees.find((e) => e.userId === uid);
    expect(nameOf("U-001")).toMatchObject({ positionId: "POS-01", deptId: "DEP-01" });
    expect(nameOf("U-007")).toMatchObject({ positionId: "POS-04", deptId: "DEP-03" });
    expect(nameOf("U-010")).toMatchObject({ name: "何敏", positionId: "POS-13" });
    expect(nameOf("U-011")).toMatchObject({ name: "苏晓", positionId: "POS-14" });

    // D11/D12：全员初始年假 10 天；直属领导映射合法（超管无上级）；拼音齐备；请假/待办集合种子恒空
    expect(db.employees.every((e) => e.annualLeaveDays === 10)).toBe(true);
    expect(db.leaveRequests).toEqual([]);
    expect(db.accountLinkRequests).toEqual([]);
    expect(db.employees.every((e) => /^[a-z]{3,16}$/.test(e.pinyin))).toBe(true);
    const pinyinOf = new Map(db.employees.map((e) => [e.id, e.pinyin]));
    expect(pinyinOf.get("EE-0001")).toBe("chaojiguanliyuan");
    expect(pinyinOf.get("EE-0007")).toBe("zhangsan");
    const byId = new Map(db.employees.map((e) => [e.id, e]));
    expect(byId.get("EE-0001")?.leaderId).toBeNull(); // D12：超级管理员（厂长）无上级
    for (const e of db.employees) {
      if (e.id === "EE-0001") continue;
      expect(e.leaderId).toBeTruthy();
      const leader = byId.get(e.leaderId!);
      expect(leader).toBeDefined();
      expect(leader!.workStatus).not.toBe("resigned");
      expect(leader!.userId).not.toBeNull(); // 审批人须关联账户（可登录）
      expect(leader!.id).not.toBe(e.id);
      expect(leaderCandidateProblem(db, leader!, e.deptId, e.id)).toBe(""); // D12 修订：候选范围/权限/无环
    }
    // D12：角色↔职位 1:1 种子关联（11 组；POS-08/11/12 未关联用于演示通知流程）
    const linked = db.positions.filter((p) => p.roleId !== null);
    expect(linked).toHaveLength(11);
    expect(new Set(linked.map((p) => p.roleId)).size).toBe(11);
    expect(db.positions.find((p) => p.id === "POS-01")?.roleId).toBe("role-superadmin");
    expect(db.positions.find((p) => p.id === "POS-01")?.rank).toBe(4); // D12 修订：厂长 = 超管档（4）
    for (const id of ["POS-08", "POS-11", "POS-12"]) {
      expect(db.positions.find((p) => p.id === id)?.roleId).toBeNull();
    }
  });

  it("ESS 全员（S3 + D11 请假）：8 个非超管角色各持 menu:portal 子树（工作台/消息通知/请假管理三页）", () => {
    for (const r of staff) {
      for (const p of ["menu:portal", "menu:portal-workbench", "workbench:view", "menu:portal-notif", "notif:view"]) {
        expect(perms(r.id)).toContain(p);
      }
    }
  });

  it("管理类权限点只出现在层级 ≥ 2 的角色上（I17）；管理类分域持有——SYS 归四管理角色、HRM 归人事+更上级（H1 准入收口）", () => {
    const management = PERMISSION_CATALOG.filter((p) => p.management).map((p) => p.code);
    for (const r of staff) {
      const held = management.filter((p) => perms(r.id).includes(p));
      if (r.level < 2) expect(held).toEqual([]);
    }
    const sysManagement = management.filter((p) => (subtreeOf("menu:sys") as readonly string[]).includes(p));
    const hrManagement = management.filter((p) => (subtreeOf("menu:hrm") as readonly string[]).includes(p));
    for (const id of ["role-ops-manager", "role-erp-admin", "role-mes-admin", "role-plm-admin"]) {
      for (const p of sysManagement) expect(perms(id)).toContain(p);
      expect(perms(id)).toContain("permission:list"); // 角色管理菜单的依赖
    }
    // HRM 准入收口（H1 用户裁决）+ D10 职责分离（决议 #2）：审批 emp:audit 归业务经理（上收更上级）；
    // 人事操作 emp:edit/emp:dismiss 归人事管理员；其余 HRM 管理类两点同持；三部门管理员收回
    for (const p of hrManagement) {
      if (p === "emp:audit") {
        expect(perms("role-ops-manager")).toContain(p);
        expect(perms("role-hr-admin")).not.toContain(p); // 人事管理员不可自批
      } else if (p === "emp:edit" || p === "emp:dismiss") {
        expect(perms("role-hr-admin")).toContain(p);
        expect(perms("role-ops-manager")).not.toContain(p);
      } else {
        expect(perms("role-ops-manager")).toContain(p);
        expect(perms("role-hr-admin")).toContain(p);
      }
    }
    for (const id of ["role-erp-admin", "role-mes-admin", "role-plm-admin"]) {
      for (const p of hrManagement) expect(perms(id)).not.toContain(p);
    }
  });

  it("权限集合对依赖关系封闭（I18）", () => {
    for (const r of staff) {
      for (const code of perms(r.id)) {
        for (const dep of PERMISSION_MAP.get(code)?.dependsOn ?? []) expect(perms(r.id)).toContain(dep);
      }
    }
  });

  it("全覆盖：业务经理覆盖其余全部角色（D10 例外：职责分离后不再覆盖人事管理员）；系统管理员只覆盖本系统的下级，跨系统的角色管不了", () => {
    for (const r of staff) {
      if (r.id !== "role-ops-manager" && r.id !== "role-hr-admin") expect(covers("role-ops-manager", r.id)).toBe(true);
    }
    expect(covers("role-ops-manager", "role-hr-admin")).toBe(false); // D10 决议 #2：缺 emp:edit/emp:dismiss——人事管理员的角色/账户归超管直管
    expect(covers("role-erp-admin", "role-erp-clerk")).toBe(true);
    expect(covers("role-mes-admin", "role-mes-operator")).toBe(true);
    expect(covers("role-plm-admin", "role-plm-engineer")).toBe(true);
    // 不越权：ERP 管理员管不了 PLM 工程师；跨系统的车间主管只有业务经理和超管能管
    expect(covers("role-erp-admin", "role-plm-engineer")).toBe(false);
    expect(covers("role-erp-admin", "role-workshop-supervisor")).toBe(false);
    expect(covers("role-mes-admin", "role-workshop-supervisor")).toBe(false);
  });
});
