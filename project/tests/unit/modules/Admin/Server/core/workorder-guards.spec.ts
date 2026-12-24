// 工单守卫分支族端到端（B5）：wo.pick 库存不足 5006（BOM 可满足但库存差 1，失败零库存变动零流水）、
// wo.create/wo.start 错误码族 5001/5002/5004/5007/5008、wo.cancel created 态纯取消（B5.4，无库存流水）。
// 错误码以 engine.service.ts 现状为准：5004 由 wo.start 抛出（wo.create 不分配设备）、
// 5007 拦 productionOrderId 非字符串（不存在的 MO id 走 findOr404 → 1004）、
// 5008 需"已下达 MO + 无 active BOM"的脏状态（mo.release 守卫使该态命令面不可达，手织 db 构造）。
import { describe, expect, it } from "vitest";

import { createCore, type FactoryDb } from "@/modules/Admin/modules/Server/core";
import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { createMemoryStorage, STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { call, createClock, createTestCore, loginAdmin, readDataDb, seqRandom, type TestHarness } from "./harness";

/** 手织态的单据时间戳：取台架时钟起点（演示数据 ensure 对"月内有单据"跳过，种子场景得以保留） */
const CLOCK_START = 1_700_000_000_000;

/** 种子台架：登录 admin（首登触发演示数据生成，Phase C/C1）→ sys.reset 回纯种子，用例内自建场景 */
async function openSeedCore(): Promise<TestHarness> {
  const h = createTestCore();
  await loginAdmin(h.core);
  const reset = await call(h.core, "sys.reset", {});
  if (reset.body?.code !== 0) throw new Error("sys.reset 失败");
  return h;
}

/** 手织持久化态后经 loadDb 正常通道重启 core（5008 场景无法经命令面构造，见文件头注释） */
function openCraftedCore(build: (db: FactoryDb) => void): TestHarness {
  const storage = createMemoryStorage();
  const clock = createClock();
  const db = buildSeedDb();
  build(db);
  storage.set(STORAGE_KEYS.data, JSON.stringify(db));
  const ticks: Array<() => void> = [];
  const core = createCore({
    storage,
    random: seqRandom(),
    now: clock.now,
    ticker: { set: (cb) => { ticks.push(cb); return () => {}; } },
  });
  return { core, storage, clock, ticks };
}

/** 已审核采购单并全额收货入库（库存唯一入口 inventory.receive，I2 流水必记） */
async function topUpStock(h: TestHarness, materialCode: string, qty: number): Promise<void> {
  const created = await call(h.core, "po.create", { supplier: "华东原料", lines: [{ materialCode, qty }] });
  const id = (created.body!.data as { id: string }).id;
  await call(h.core, "po.audit", { id, pass: true });
  await call(h.core, "po.receive", { id, materialCode, qty });
}

/** 已下达生产订单（创建 → 审核通过 → 下达） */
async function createReleasedMo(h: TestHarness, productCode: string, qty: number): Promise<string> {
  const created = await call(h.core, "mo.create", { productCode, qty });
  const id = (created.body!.data as { id: string }).id;
  await call(h.core, "mo.audit", { id, pass: true });
  await call(h.core, "mo.release", { id });
  return id;
}

const stockOf = (h: TestHarness, materialCode: string): number =>
  (readDataDb(h.storage).inventoryItems as { materialCode: string; qty: number }[]).find((i) => i.materialCode === materialCode)!.qty;
const woRow = (h: TestHarness, id: string) =>
  (readDataDb(h.storage).workOrders as Record<string, unknown>[]).find((r) => r.id === id)!;

describe("wo.pick 库存守卫（B5.1：5006，先补货至差额 1）", () => {
  it("wo.pick：BOM 用量可满足但库存差 1 → 5006 WO_PICK_STOCK_SHORT，且库存零变动、无流水、工单原地不动", async () => {
    const h = await openSeedCore();
    // BOM-AA-v1：单件耗 A×2，工单 10 件需 A×20 → 补货至 19（差 1）
    await topUpStock(h, "A", 19);
    const moId = await createReleasedMo(h, "AA", 10);
    const created = await call(h.core, "wo.create", { productionOrderId: moId, qty: 10 });
    const woId = (created.body!.data as { id: string }).id;
    const movementsBefore = (readDataDb(h.storage).movements as unknown[]).length; // 补货入库流水 1 条

    const r = await call(h.core, "wo.pick", { id: woId });
    expect(r.body?.code).toBe(ERROR_CODE.WO_PICK_STOCK_SHORT); // need 20 > have 19

    // 失败零副作用：库存不动、流水不增（I2 口径）、工单仍 created 且无领料台账
    expect(stockOf(h, "A")).toBe(19);
    expect((readDataDb(h.storage).movements as unknown[]).length).toBe(movementsBefore);
    const wo = woRow(h, woId) as { status: string; pickedQty: Record<string, number> };
    expect(wo.status).toBe("created");
    expect(wo.pickedQty).toEqual({});
  });
});

describe("wo.create / wo.start 错误码族（B5.2）", () => {
  it("wo.create：qty ≤ 0 → 5001 WO_QTY_INVALID（字段级校验先于 MO 定位）", async () => {
    const h = await openSeedCore();
    const moId = await createReleasedMo(h, "AA", 10);
    const zero = await call(h.core, "wo.create", { productionOrderId: moId, qty: 0 });
    expect(zero.body?.code).toBe(ERROR_CODE.WO_QTY_INVALID);
    const negative = await call(h.core, "wo.create", { productionOrderId: moId, qty: -1 });
    expect(negative.body?.code).toBe(ERROR_CODE.WO_QTY_INVALID);
    expect(readDataDb(h.storage).workOrders).toEqual([]); // 零副作用
  });

  it("wo.create：MO 未下达（approved）→ 5002 WO_MO_NOT_RELEASED", async () => {
    const h = await openSeedCore();
    const created = await call(h.core, "mo.create", { productCode: "AA", qty: 10 });
    const moId = (created.body!.data as { id: string }).id;
    await call(h.core, "mo.audit", { id: moId, pass: true }); // 已审核但未下达
    const r = await call(h.core, "wo.create", { productionOrderId: moId, qty: 1 });
    expect(r.body?.code).toBe(ERROR_CODE.WO_MO_NOT_RELEASED);
    expect(readDataDb(h.storage).workOrders).toEqual([]);
  });

  it("wo.start：无空闲设备 → 5004 WO_NO_IDLE_EQUIPMENT（源码归属：5004 由 wo.start 的设备分配抛出，wo.create 不占设备）", async () => {
    const h = await openSeedCore();
    await topUpStock(h, "A", 80); // 4 张工单 × 单件 A×2 × 10 件 = 80，恰好够（wo.start 仅 from=picked，第 4 张也须先领料）
    const moId = await createReleasedMo(h, "AA", 40);
    const woIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const created = await call(h.core, "wo.create", { productionOrderId: moId, qty: 10 });
      const woId = (created.body!.data as { id: string }).id;
      await call(h.core, "wo.pick", { id: woId });
      const started = await call(h.core, "wo.start", { id: woId });
      expect(started.body?.code).toBe(0);
      woIds.push(woId);
    }
    // 三台设备全部被前三张工单占用（D8：按 id 升序分配 EQ-001/002/003）
    const eqs = readDataDb(h.storage).equipments as { id: string; status: string; workOrderId: string | null }[];
    expect(eqs.map((e) => [e.status, e.workOrderId])).toEqual([
      ["occupied", woIds[0]!],
      ["occupied", woIds[1]!],
      ["occupied", woIds[2]!],
    ]);

    // 第 4 张工单（配额 30+10=40 恰好不超）创建并领料成功，开工时无空闲设备 → 5004
    const fourth = await call(h.core, "wo.create", { productionOrderId: moId, qty: 10 });
    expect(fourth.body?.code).toBe(0);
    const woId4 = (fourth.body!.data as { id: string }).id;
    expect((await call(h.core, "wo.pick", { id: woId4 })).body?.code).toBe(0);
    const r = await call(h.core, "wo.start", { id: woId4 });
    expect(r.body?.code).toBe(ERROR_CODE.WO_NO_IDLE_EQUIPMENT);
    expect((woRow(h, woId4) as { status: string; equipmentId: string | null }).status).toBe("picked");
    expect((woRow(h, woId4) as { equipmentId: string | null }).equipmentId).toBeNull();
  });

  it("wo.create：productionOrderId 缺失（非字符串）→ 5007 WO_MO_NOT_FOUND；不存在的 MO id → 1004 NOT_FOUND（findOr404）", async () => {
    const h = await openSeedCore();
    const moId = await createReleasedMo(h, "AA", 10);
    const missing = await call(h.core, "wo.create", { qty: 1 }); // productionOrderId 缺失
    expect(missing.body?.code).toBe(ERROR_CODE.WO_MO_NOT_FOUND);
    const unknownMo = await call(h.core, "wo.create", { productionOrderId: "MO-9999", qty: 1 });
    expect(unknownMo.body?.code).toBe(ERROR_CODE.NOT_FOUND); // 引用不存在走通用 NOT_FOUND，非 5007
    expect((await call(h.core, "wo.create", { productionOrderId: moId, qty: 1 })).body?.code).toBe(0); // 对照：合法创建
  });

  it("wo.create：MO 已下达但该产品无 active BOM → 5008 WO_NO_ACTIVE_BOM（手织脏状态：BOM 全部 superseded）", async () => {
    // mo.release 自身守卫 4004 保证下达时必有 active BOM，且 eco.release 恒"先替后切"保留一个 active——
    // "released + 无 active BOM"只能以手织态构造（loadDb 正常加载通道）
    const h = openCraftedCore((db) => {
      db.boms = db.boms.map((b) => (b.productCode === "AA" ? { ...b, status: "superseded" as const } : b));
      db.productionOrders.push({
        id: "MO-0001", productCode: "AA", qty: 5, completedQty: 0, scrappedQty: 0,
        status: "released", reviewedBy: "U-001", approvedAt: CLOCK_START,
        deleted: false, createdAt: CLOCK_START, createdBy: "U-001", updatedAt: CLOCK_START,
      });
    });
    await loginAdmin(h.core);
    const r = await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 5 });
    expect(r.body?.code).toBe(ERROR_CODE.WO_NO_ACTIVE_BOM);
    expect(readDataDb(h.storage).workOrders).toEqual([]); // 零副作用
  });
});

describe("wo.cancel created 态纯取消（B5.4：未投产恒 0/0，D26/D28 取消结清）", () => {
  it("wo.cancel：created 工单不带申报直接取消 → cancelled，无库存流水、无退料（pickedQty 本就为空）、MO 停留 released", async () => {
    const h = await openSeedCore();
    const moId = await createReleasedMo(h, "AA", 10);
    const created = await call(h.core, "wo.create", { productionOrderId: moId, qty: 10 });
    const woId = (created.body!.data as { id: string }).id;
    expect((readDataDb(h.storage).movements as unknown[]).length).toBe(0); // 未领料：无任何流水

    const r = await call(h.core, "wo.cancel", { id: woId }); // created 态纯取消（0/0）
    expect(r.body?.code).toBe(0);
    const wo = woRow(h, woId) as { status: string; completedQty: number; scrappedQty: number; pickedQty: Record<string, number>; equipmentId: string | null };
    expect(wo.status).toBe("cancelled");
    expect(wo.completedQty).toBe(0);
    expect(wo.scrappedQty).toBe(0);
    expect(wo.pickedQty).toEqual({});
    expect(wo.equipmentId).toBeNull(); // 未占用过设备
    expect(readDataDb(h.storage).movements).toEqual([]); // 无合格入库、无退料流水
    expect(stockOf(h, "AA")).toBe(0);
    const mo = (readDataDb(h.storage).productionOrders as { id: string; status: string; completedQty: number }[]).find((m) => m.id === moId)!;
    expect(mo.status).toBe("released"); // completedQty 0 < qty：自动转移不触发（I8）
    expect(mo.completedQty).toBe(0);
  });
});

describe("重复物料行防线（A6：wo.pick 汇总守卫 + eco.create 创建期拒绝）", () => {
  it("eco.create 明细跨行重复 → 6002 拒绝且零副作用（A6 根因：重复行 BOM 会让 wo.pick 守卫先行失效）", async () => {
    const h = await openSeedCore();
    const r = await call(h.core, "eco.create", {
      productCode: "AB",
      newLines: [{ materialCode: "A", qty: 2 }, { materialCode: "A", qty: 1 }], // 跨行重复 materialCode
      reason: "重复行",
    });
    expect(r.body?.code).toBe(ERROR_CODE.ECO_LINE_INVALID); // 6002 语义含"行合法"（含不重复）
    expect(readDataDb(h.storage).ecos).toHaveLength(0); // 零副作用：脏 BOM 不再能经 release 进入 active
  });

  it("wo.pick 重复行 BOM：单行满足合计不足 → 5006 且零扣减（修复前首行已扣库存、第二行才抛错 = 半扣脏账）", async () => {
    // 手织：active BOM 明细带重复行 [A×1, A×1]（eco.create 修复前可造出的脏数据），工单 10 件需 A×20；
    // 附一张月内占位单据（latestDocTime 非 null）→ ensure 跳过生成，手织态不被 demo 覆盖。
    // 占位 id 与 seq 对齐为 PO-0090（后续 topUpStock 发号 PO-0091，不与占位冲突）
    const h = openCraftedCore((db) => {
      db.boms = db.boms.map((b) =>
        b.id === "BOM-AA-v1" ? { ...b, lines: [{ materialCode: "A", qty: 1 }, { materialCode: "A", qty: 1 }] } : b,
      );
      db.seq.po = 90;
      db.purchaseOrders.push({
        id: "PO-0090", supplier: "华东原料",
        shipFrom: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 },
        lines: [{ materialCode: "B", qty: 1, receivedQty: 0, price: 0 }],
        status: "pending", reviewedBy: null, approvedAt: null, deleted: false,
        createdAt: CLOCK_START, createdBy: "U-001", updatedAt: CLOCK_START,
      });
    });
    await loginAdmin(h.core); // 手织单据在月内（CLOCK_START）→ ensure 跳过，脏态保留
    await topUpStock(h, "A", 15); // 单行 10 ≤ 15 < 合计 20：旧逻辑首行扣 10 成功、第二行才 5006

    const moId = await createReleasedMo(h, "AA", 10);
    const created = await call(h.core, "wo.create", { productionOrderId: moId, qty: 10 });
    const woId = (created.body!.data as { id: string }).id;
    const movementsBefore = (readDataDb(h.storage).movements as unknown[]).length; // 补货流水 1 条

    const r = await call(h.core, "wo.pick", { id: woId });
    expect(r.body?.code).toBe(ERROR_CODE.WO_PICK_STOCK_SHORT); // 汇总 need 20 > have 15

    // 零副作用：库存 15 原地不动、流水不增、工单仍 created 且无领料台账
    expect(stockOf(h, "A")).toBe(15);
    expect((readDataDb(h.storage).movements as unknown[]).length).toBe(movementsBefore);
    const wo = woRow(h, woId) as { status: string; pickedQty: Record<string, number> };
    expect(wo.status).toBe("created");
    expect(wo.pickedQty).toEqual({});
  });
});
