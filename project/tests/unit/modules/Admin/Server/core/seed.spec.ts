// 种子数据烟测（领域文档 §6）：结构逐项断言，admin 散列与默认散列算法一致性（C13 强耦合把守）。
import { describe, expect, it } from "vitest";

import { ADMIN_PASSWORD_HASH, buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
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

  it("库存：5 项全 0 开局，openingBalance 全 0", () => {
    expect(db.inventoryItems).toHaveLength(5);
    expect(db.inventoryItems.every((i) => i.qty === 0 && i.openingBalance === 0)).toBe(true);
    expect(db.movements).toEqual([]);
  });

  it("设备：3 台全 idle 且无占用工单", () => {
    expect(db.equipments.map((e) => e.id)).toEqual(["EQ-001", "EQ-002", "EQ-003"]);
    expect(db.equipments.every((e) => e.status === "idle" && e.workOrderId === null)).toBe(true);
  });

  it("用户与角色：admin 绑定 superadmin，手机号为演示默认号", () => {
    expect(db.users).toHaveLength(1);
    const admin = db.users[0];
    expect(admin?.username).toBe("admin");
    expect(admin?.phone).toBe("18500000000");
    expect(admin?.roleIds).toEqual(["role-superadmin"]);
    expect(admin?.passwordHash).toBe(ADMIN_PASSWORD_HASH);
    expect(db.roles.find((r) => r.id === "role-superadmin")).toMatchObject({
      permissions: ["*"],
      dataScope: "all",
    });
  });

  it("admin 密码 88888888 的散列与默认散列算法一致（种子↔算法强耦合把守）", async () => {
    await expect(sha256Hash.digest("88888888")).resolves.toBe(ADMIN_PASSWORD_HASH);
  });

  it("序列与单据：从零起步，首单号 -0001 起", () => {
    expect(db.seq).toEqual({ po: 0, so: 0, mo: 0, wo: 0, eco: 0, mv: 0, u: 1 });
    expect(db.purchaseOrders).toEqual([]);
    expect(db.salesOrders).toEqual([]);
    expect(db.productionOrders).toEqual([]);
    expect(db.workOrders).toEqual([]);
    expect(db.ecos).toEqual([]);
  });
});
