// 容量压缩烟测（D18/架构文档 §4.7）：强关联闭包同删、openingBalance 折算保 I2 重放对账、
// 进行中单据永不删、无候选时放弃压缩照常返回（边界①）、主数据不删。
import { describe, expect, it } from "vitest";

import {
  createOldestHistoryPolicy,
  type EvictionPolicy,
} from "@/modules/Admin/modules/Server/core/data/eviction";
import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import type { FactoryDb } from "@/modules/Admin/modules/Server/core/domain/types";

const policy: EvictionPolicy = createOldestHistoryPolicy(64); // 注入小阈值强制触发

/** 两张终态采购单（各带一条入库流水）+ 一张进行中 MO（含 created 工单） */
function dbWithHistory(): FactoryDb {
  const db = buildSeedDb();
  db.seq = { ...db.seq, po: 2, mo: 1, wo: 1, mv: 2 };
  db.purchaseOrders.push(
    {
      id: "PO-0001", supplier: "吴淞冶金", shipFrom: db.suppliers[1]!.address,
      lines: [{ materialCode: "A", qty: 100, receivedQty: 100, price: 10 }],
      status: "completed", reviewedBy: null, approvedAt: null, deleted: false, createdAt: 1, createdBy: "U-001", updatedAt: 1,
    },
    {
      id: "PO-0002", supplier: "通州建材", shipFrom: db.suppliers[7]!.address,
      lines: [{ materialCode: "B", qty: 40, receivedQty: 40, price: 25 }],
      status: "rejected", reviewedBy: "U-001", approvedAt: null, deleted: false, createdAt: 2, createdBy: "U-001", updatedAt: 2,
    },
  );
  db.productionOrders.push({
    id: "MO-0001", productCode: "AA", qty: 10, completedQty: 0, scrappedQty: 0,
    status: "released", reviewedBy: null, approvedAt: null, deleted: false, createdAt: 3, createdBy: "U-001", updatedAt: 3,
  });
  db.workOrders.push({
    id: "WO-0001", productionOrderId: "MO-0001", productCode: "AA", qty: 10, bomId: "BOM-AA-v1",
    pickedQty: {}, completedQty: 0, scrappedQty: 0, equipmentId: null,
    status: "created", createdAt: 3, createdBy: "U-001", updatedAt: 3,
  });
  db.inventoryItems = db.inventoryItems.map((i) =>
    i.materialCode === "A" ? { ...i, qty: 100 } : i.materialCode === "B" ? { ...i, qty: 40 } : i,
  );
  db.movements.push(
    { id: "MV-0001", at: 1, materialCode: "A", qty: 100, direction: "in", refType: "po_receiving", refId: "PO-0001" },
    { id: "MV-0002", at: 2, materialCode: "B", qty: 40, direction: "in", refType: "po_receiving", refId: "PO-0002" },
  );
  return db;
}

/** I2 重放对账：余量 === openingBalance + Σ现存流水（带方向） */
function assertI2(db: FactoryDb): void {
  for (const item of db.inventoryItems) {
    const net = db.movements
      .filter((m) => m.materialCode === item.materialCode)
      .reduce((sum, m) => sum + (m.direction === "in" ? m.qty : -m.qty), 0);
    expect(item.qty).toBe(item.openingBalance + net);
  }
}

describe("eviction 容量越界压缩（OldestHistoryPolicy）", () => {
  it("淘汰最旧终态单据及其强关联流水，净额折入 openingBalance，I2 重放仍对账", () => {
    const out = policy.evict(dbWithHistory());
    expect(out.purchaseOrders).toHaveLength(0); // 两张终态 PO 全被淘汰
    expect(out.movements).toHaveLength(0); // 强关联流水同删
    const a = out.inventoryItems.find((i) => i.materialCode === "A");
    const b = out.inventoryItems.find((i) => i.materialCode === "B");
    expect(a).toMatchObject({ qty: 100, openingBalance: 100 }); // 净额 +100 折入
    expect(b).toMatchObject({ qty: 40, openingBalance: 40 });
    assertI2(out); // I2 压缩后仍成立
  });

  it("运货单随单淘汰（A15）：被淘汰单据的运货单一并清出，不悬空滞留压不下去量", () => {
    const db = dbWithHistory();
    db.shipments.push({
      id: "SH-20991231-PO-0001", poId: "PO-0001", createdBy: "U-001", supplier: "华东原料",
      shipFrom: { text: "庐州", lng: 117.25, lat: 31.89 },
      route: { points: [[31.89, 117.25], [31.86, 117.28]], totalKm: 4 },
      status: "completed", departedAt: 1, progressKm: 4, createdAt: 1, updatedAt: 2,
    });
    const out = policy.evict(db);
    expect(out.shipments).toHaveLength(0); // PO-0001 淘汰 → 其运货单随单清出（修复前永久滞留）
  });

  it("进行中单据永不删：只剩 MO（released）+created 工单时无可淘汰，原样返回（边界①）", () => {
    const db = dbWithHistory();
    db.purchaseOrders = [];
    db.movements = [];
    db.inventoryItems = db.inventoryItems.map((i) => ({ ...i, qty: 0 }));
    const out = policy.evict(db);
    expect(out).toBe(db); // 引用相等：放弃压缩照常返回
    expect(out.productionOrders).toHaveLength(1);
    expect(out.workOrders).toHaveLength(1);
  });

  it("强关联闭包：MO 完成后连其工单、成品入库流水一并淘汰", () => {
    const db = dbWithHistory();
    const mo = db.productionOrders[0];
    mo.status = "completed";
    mo.completedQty = 10;
    db.workOrders[0].status = "completed";
    db.workOrders[0].completedQty = 10;
    db.movements.push({
      id: "MV-0003", at: 4, materialCode: "AA", qty: 10, direction: "in", refType: "wo_finished_in", refId: "WO-0001",
    });
    const aa = db.inventoryItems.find((i) => i.materialCode === "AA");
    aa!.qty = 10;
    const out = policy.evict(db);
    expect(out.productionOrders).toHaveLength(0);
    expect(out.workOrders).toHaveLength(0); // 强关联闭包：工单随 MO 同删
    const aaAfter = out.inventoryItems.find((i) => i.materialCode === "AA");
    expect(aaAfter).toMatchObject({ qty: 10, openingBalance: 10 }); // 成品入库净额折入
    assertI2(out);
  });

  it("主数据永不删：物料/BOM/设备/用户/角色/ECO 全保留，seq 不回退", () => {
    const before = dbWithHistory();
    const out = policy.evict(before);
    expect(out.materials).toHaveLength(5);
    expect(out.boms).toHaveLength(3);
    expect(out.equipments).toHaveLength(3);
    expect(out.users).toHaveLength(11);
    expect(out.roles).toHaveLength(11);
    expect(out.seq.po).toBe(before.seq.po); // 发号器不回退（无 id 复用）
  });

  it("策略可替换：threshold 注入生效（写死默认 4MB，测试注入小阈值）", () => {
    const strict = createOldestHistoryPolicy(1);
    const lenient = createOldestHistoryPolicy(1024 * 1024 * 1024);
    const db = dbWithHistory();
    expect(strict.shouldEvict(db, JSON.stringify(db).length)).toBe(true);
    expect(lenient.shouldEvict(db, JSON.stringify(db).length)).toBe(false);
  });
});
