// 演示数据生成器烟测（架构文档 C1 定稿/v1.2-r7）：登录触发 ensure 三态、
// 全链路 26 步数据合法（时序单调、全部落在近一个月）、月内跳过、老化重置。d9 起含两张采购单+运货单（第二张不收货保持 in_transit，供 GIS 动画）。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { createMemoryStorage, STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";
import { createTestCore, createClock, loginAdmin, readDataDb, seqRandom, type TestHarness } from "./harness";

interface DocLike {
  id: string;
  status: string;
  createdAt: number;
  updatedAt: number;
}

describe("demo 演示数据生成器（C1）", () => {
  let h: TestHarness;
  it("登录触发生成：无数据 → 全链路 26 步，数据/库存/时间全部合法", async () => {
    h = createTestCore();
    await loginAdmin(h.core); // 登录成功即同步生成（生成结束才返回登录成功）

    const db = readDataDb(h.storage);
    expect(db.purchaseOrders).toHaveLength(2); // PO-0001 收满 + PO-0002 在途（d9 GIS 动线）
    expect(db.shipments).toHaveLength(2); // PO-0001 → completed（已收货结单）+ PO-0002 → in_transit（G4b 动画）
    expect(db.salesOrders).toHaveLength(1);
    expect(db.productionOrders).toHaveLength(2);
    expect(db.workOrders).toHaveLength(2);
    expect(db.ecos).toHaveLength(1);

    const [po, po2] = db.purchaseOrders as DocLike[];
    const so = (db.salesOrders as DocLike[])[0]!;
    const [mo1, mo2] = db.productionOrders as DocLike[];
    const [wo1, wo2] = db.workOrders as DocLike[];
    const eco = (db.ecos as DocLike[])[0]!;
    expect(po!.status).toBe("completed"); // 全部收满
    expect(po2!.status).toBe("approved"); // 未收货 = 在途（po.receive 会结单运货单，故刻意不收）
    const [sh1, sh2] = db.shipments as Array<{ poId: string; status: string; departedAt: number }>;
    expect(sh1!.status).toBe("completed"); // PO-0001 已收货结单
    expect(sh2!.status).toBe("in_transit"); // PO-0002 在途（G4b 动画）
    expect(sh2!.departedAt).toBeLessThanOrEqual(h.clock.now()); // 特调挂真实注入时钟（harness 中 realNow=clock.now）
    expect(so.status).toBe("completed"); // 全部发满
    expect(mo1!.status).toBe("completed"); // 【自动】完工
    expect(mo2!.status).toBe("completed");
    expect(wo1!.status).toBe("completed");
    expect(wo2!.status).toBe("completed");
    expect(eco!.status).toBe("released");

    // 库存对账（主链路数量守恒）：A:100-20-4=76（PO-0002 未收货不入库）；B:100-2=98；AA:+10-6=4；AB:+2
    const inv = db.inventoryItems as Array<{ materialCode: string; qty: number }>;
    const qtyOf = (code: string) => inv.find((i) => i.materialCode === code)!.qty;
    expect(qtyOf("A")).toBe(76);
    expect(qtyOf("B")).toBe(98);
    expect(qtyOf("AA")).toBe(4);
    expect(qtyOf("AB")).toBe(2);
    // I2 重放对账：余量 = openingBalance + Σ流水（带方向）
    const movements = db.movements as Array<{ materialCode: string; qty: number; direction: string }>;
    for (const item of inv) {
      const net = movements
        .filter((m) => m.materialCode === item.materialCode)
        .reduce((sum, m) => sum + (m.direction === "in" ? m.qty : -m.qty), 0);
      expect(item.qty).toBe(net); // openingBalance 全 0
    }

    // 时间合法性：全部落在近一个月（基准 = 注入时钟的当前时间，与 core now 同源）；链路时序单调
    const now = h.clock.now();
    const docs = [po!, mo1!, wo1!, so, eco!, mo2!, wo2!];
    for (const d of docs) {
      expect(d.updatedAt).toBeGreaterThanOrEqual(now - 30 * 24 * 3600 * 1000);
      expect(d.updatedAt).toBeLessThanOrEqual(now);
    }
    for (let i = 1; i < docs.length; i += 1) {
      expect(docs[i]!.createdAt).toBeGreaterThanOrEqual(docs[i - 1]!.createdAt); // 后流程不早于前流程
    }
  });

  it("月内再登录 → 跳过生成（不重复）", async () => {
    h.clock.advance(61_000); // 验证码冷却
    await loginAdmin(h.core); // 第二次登录：数据在月内 → 不生成
    const db = readDataDb(h.storage);
    expect(db.purchaseOrders).toHaveLength(2); // 未重复生成
    expect(db.shipments).toHaveLength(2); // 运货单同样未重复生成
    expect(db.seq).toMatchObject({ po: 2, so: 1, mo: 2, wo: 2, eco: 1 });
  });

  it("数据老化（最新单据超过一个月）→ 清除后重新生成", async () => {
    // 手工把数据整体改老（模拟一个月未用）
    const raw = JSON.parse(h.storage.get(STORAGE_KEYS.data)!) as { purchaseOrders: DocLike[] };
    for (const doc of raw.purchaseOrders) {
      doc.createdAt -= 40 * 24 * 3600 * 1000;
      doc.updatedAt -= 40 * 24 * 3600 * 1000;
    }
    h.storage.set(STORAGE_KEYS.data, JSON.stringify(raw));

    h.clock.advance(61_000);
    await loginAdmin(h.core);
    const db = readDataDb(h.storage);
    expect(db.purchaseOrders).toHaveLength(2); // 已清除重建（仍为 2 张，非叠加 4 张）
    expect(db.shipments).toHaveLength(2); // 运货单同口径重建
    const [po, po2] = db.purchaseOrders as DocLike[];
    expect(po!.id).toBe("PO-0001"); // 发号器重置后从 -0001 重新开始
    expect(po2!.id).toBe("PO-0002"); // d9：第二张在途采购单同样重建
    expect(po!.updatedAt).toBeGreaterThanOrEqual(h.clock.now() - 30 * 24 * 3600 * 1000); // 新数据在月内
  });

  it("高位 seq 无单据（①分支，长期淘汰后发号器不回退）→ 动态单号生成全链成功（A13：硬编码单号此前 NOT_FOUND 断链）", async () => {
    // 构造：种子基础上清空全部单据/流水/运货单 + seq 留高位——latestDocTime 为 null 走①分支（不重建种子）
    const storage = createMemoryStorage();
    const crafted = { ...buildSeedDb(), seq: { ...buildSeedDb().seq, po: 7, so: 3, mo: 5, wo: 4, eco: 2 } };
    for (const key of ["purchaseOrders", "salesOrders", "productionOrders", "workOrders", "ecos", "movements", "shipments"] as const) {
      (crafted as unknown as Record<string, unknown>)[key] = [];
    }
    storage.set(STORAGE_KEYS.data, JSON.stringify(crafted));
    const clock = createClock();
    const core = createCore({ storage, random: seqRandom(), now: clock.now, ticker: { set: () => () => {} } });

    await loginAdmin(core); // 登录即触发①分支生成——单号应从 seq 高位续（修复前 po.audit PO-0001 → NOT_FOUND 抛错断链）

    const db = readDataDb(storage);
    expect((db.purchaseOrders as DocLike[]).map((d) => d.id)).toEqual(["PO-0008", "PO-0009"]); // 续发号器
    expect(db.salesOrders).toHaveLength(1); // 全链 26 步完成（未在半截中断）
    expect(db.productionOrders).toHaveLength(2);
    expect(db.workOrders).toHaveLength(2);
    expect(db.ecos).toHaveLength(1);
  });
});
