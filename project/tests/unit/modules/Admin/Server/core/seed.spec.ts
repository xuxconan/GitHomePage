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
import { PERMISSION_CATALOG, PERMISSION_MAP } from "@/modules/Admin/modules/Server/core/domain/permissions";
import { sha256Hash } from "@/modules/Admin/modules/Server/core/security/hash";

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

  it("账户：9 个（admin + 8 个演示账户），手机号自 18500000000 递增，admin 绑定 superadmin", () => {
    expect(db.users).toHaveLength(9);
    const admin = db.users[0];
    expect(admin?.username).toBe("admin");
    expect(admin?.phone).toBe("18500000000");
    expect(admin?.roleIds).toEqual(["role-superadmin"]);
    expect(admin?.passwordHash).toBe(ADMIN_PASSWORD_HASH);
    expect(admin?.passwordCipher).toBe(ADMIN_PASSWORD_CIPHER);
    expect(db.users.every((u, i) => u.phone === `1850000000${i}`)).toBe(true);
    expect(db.users.slice(1).every((u) => u.passwordHash === DEMO_PASSWORD_HASH)).toBe(true);
    expect(db.users.slice(1).every((u) => u.passwordCipher === DEMO_PASSWORD_CIPHER)).toBe(true);
    expect(db.users.every((u) => !u.deleted)).toBe(true);
  });

  it("角色：9 个，层级矩阵与数据范围符合 D37；超管通配全部", () => {
    expect(db.roles).toHaveLength(9);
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
    expect(db.seq).toEqual({ po: 0, so: 0, mo: 0, wo: 0, eco: 0, mv: 0, log: 0, nt: 0, u: 9, role: 0 });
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

  it("ESS 全员（S3）：8 个非超管角色各持 menu:portal 子树（工作台/消息通知，用户裁决同 DTWIN/GIS 先例）", () => {
    for (const r of staff) {
      for (const p of ["menu:portal", "menu:portal-workbench", "workbench:view", "menu:portal-notif", "notif:view"]) {
        expect(perms(r.id)).toContain(p);
      }
    }
  });

  it("管理类权限点只出现在层级 ≥ 2 的角色上；管理层都持有全部管理类权限点与权限目录查询（I17）", () => {
    const management = PERMISSION_CATALOG.filter((p) => p.management).map((p) => p.code);
    for (const r of staff) {
      const held = management.filter((p) => perms(r.id).includes(p));
      if (r.level < 2) expect(held).toEqual([]);
    }
    for (const id of ["role-ops-manager", "role-erp-admin", "role-mes-admin", "role-plm-admin"]) {
      for (const p of management) expect(perms(id)).toContain(p);
      expect(perms(id)).toContain("permission:list"); // 角色管理菜单的依赖
    }
  });

  it("权限集合对依赖关系封闭（I18）", () => {
    for (const r of staff) {
      for (const code of perms(r.id)) {
        for (const dep of PERMISSION_MAP.get(code)?.dependsOn ?? []) expect(perms(r.id)).toContain(dep);
      }
    }
  });

  it("全覆盖：业务经理覆盖其余全部角色；系统管理员只覆盖本系统的下级，跨系统的角色管不了", () => {
    for (const r of staff) if (r.id !== "role-ops-manager") expect(covers("role-ops-manager", r.id)).toBe(true);
    expect(covers("role-erp-admin", "role-erp-clerk")).toBe(true);
    expect(covers("role-mes-admin", "role-mes-operator")).toBe(true);
    expect(covers("role-plm-admin", "role-plm-engineer")).toBe(true);
    // 不越权：ERP 管理员管不了 PLM 工程师；跨系统的车间主管只有业务经理和超管能管
    expect(covers("role-erp-admin", "role-plm-engineer")).toBe(false);
    expect(covers("role-erp-admin", "role-workshop-supervisor")).toBe(false);
    expect(covers("role-mes-admin", "role-workshop-supervisor")).toBe(false);
  });
});
