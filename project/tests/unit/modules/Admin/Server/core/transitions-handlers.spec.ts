// handler 转移边与手动守卫端到端（B1 补覆盖）：so/mo 编辑重归待审核、软删除专用码、三实体归档、
// mo.cancel 活动工单守卫、eco.reject/cancel、eq.maintain/resume、po.receive 收货守卫（B5.3）、
// ECO 基线漂移 6004 兜底（B5.6，手织脏状态）——全部经完整加密管线由真实引擎执行（页面 mock 不计覆盖）。
// 每条用例独立建台架（登录触发演示数据生成后 sys.reset 回纯种子），不依赖用例间顺序。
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

/** 手织持久化态后经 loadDb 正常通道重启 core（5008/6004 类"脏数据兜底"场景无法经命令面构造）；
 *  台架不含演示数据前置（storage 先写再建 core），登录时 ensure 因"月内有单据"跳过 */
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

/** 已审核采购单（po.audit pass 随单生成运货单；harness 未注入路网 = 直线×1.2 兜底，同 dispatch.spec 口径） */
async function createApprovedPo(
  h: TestHarness,
  supplier: string,
  lines: { materialCode: string; qty: number }[],
): Promise<string> {
  const created = await call(h.core, "po.create", { supplier, lines });
  const id = (created.body!.data as { id: string }).id;
  await call(h.core, "po.audit", { id, pass: true });
  return id;
}

/** 已审核销售单（pass=true → approved；pass=false → rejected 供编辑回归用例使用） */
async function createSo(
  h: TestHarness,
  pass: boolean,
  customer: string,
  lines: { productCode: string; qty: number }[],
): Promise<string> {
  const created = await call(h.core, "so.create", { customer, lines });
  const id = (created.body!.data as { id: string }).id;
  await call(h.core, "so.audit", { id, pass });
  return id;
}

/** 已下达生产订单（创建 → 审核通过 → 下达；种子 AA/AB/BB 均有 active BOM 可下达） */
async function createReleasedMo(h: TestHarness, productCode: string, qty: number): Promise<string> {
  const created = await call(h.core, "mo.create", { productCode, qty });
  const id = (created.body!.data as { id: string }).id;
  await call(h.core, "mo.audit", { id, pass: true });
  await call(h.core, "mo.release", { id });
  return id;
}

/** 原料补货：建采购单 → 审核通过 → 全额收货入库（库存唯一入口 inventory.receive，I2 流水必记） */
async function topUpStock(h: TestHarness, materialCode: string, qty: number): Promise<void> {
  const id = await createApprovedPo(h, "华东原料", [{ materialCode, qty }]);
  await call(h.core, "po.receive", { id, materialCode, qty });
}

// 行类型断言放交叉 Record<string, unknown>：断言只关心 id 定位，其余字段按用例需要访问（ status/lines 等）
type Row = { id: string } & Record<string, unknown>;
const poRow = (h: TestHarness, id: string) =>
  (readDataDb(h.storage).purchaseOrders as Row[]).find((r) => r.id === id)!;
const soRow = (h: TestHarness, id: string) =>
  (readDataDb(h.storage).salesOrders as Row[]).find((r) => r.id === id)!;
const moRow = (h: TestHarness, id: string) =>
  (readDataDb(h.storage).productionOrders as Row[]).find((r) => r.id === id)!;
const ecoRow = (h: TestHarness, id: string) =>
  (readDataDb(h.storage).ecos as Row[]).find((r) => r.id === id)!;
const eqRow = (h: TestHarness, id: string) =>
  (readDataDb(h.storage).equipments as Row[]).find((r) => r.id === id)!;

describe("so.update / so.delete（B1：编辑重归待审核 D21 + 软删除专用码 D22）", () => {
  it("so.update：rejected 编辑 → 重归 pending、approvedAt 清空、shippedQty 清零（v1.2-r13 handler 须自行落状态）", async () => {
    const h = await openSeedCore();
    const id = await createSo(h, false, "南方电子", [{ productCode: "AA", qty: 6 }]); // 驳回 → rejected
    expect(soRow(h, id).status).toBe("rejected");

    const upd = await call(h.core, "so.update", { id, customer: "北方电子", lines: [{ productCode: "AA", qty: 3 }] });
    expect(upd.body?.code).toBe(0);
    const row = soRow(h, id);
    expect(row.status).toBe("pending"); // 编辑后重归待审核（D21，handler 须自行落状态）
    expect(row.approvedAt).toBeNull(); // 重归待审核：审核通过时间清空（D24）
    expect(row.reviewedBy).toBeNull(); // 重归待审核：审核人一并清空（A9 字段契约——types.ts 待审核期两字段均 null）
    expect(row.customer).toBe("北方电子");
    expect(row.lines).toEqual([{ productCode: "AA", qty: 3, shippedQty: 0, price: 0 }]); // 发货量/价格清零（D21）
  });

  it("so.update 反向：approved 态编辑 → 1002 INVALID_TRANSITION（转移表白名单拦截，approved 无 update 出边）", async () => {
    const h = await openSeedCore();
    const id = await createSo(h, true, "南方电子", [{ productCode: "AA", qty: 6 }]);
    const r = await call(h.core, "so.update", { id, customer: "北方电子", lines: [{ productCode: "AA", qty: 3 }] });
    expect(r.body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(soRow(h, id).status).toBe("approved"); // 零副作用
  });

  it("so.delete（D22 修订/D25 软删除，同 dispatch.spec 的 po.delete 口径）：pending 删除成功；approved → 3008 专用码", async () => {
    const h = await openSeedCore();
    // 正向：pending 软删除 → 行保留、标记置位、查询不可见
    const id = await createSo(h, false, "南方电子", [{ productCode: "AA", qty: 6 }]);
    expect((await call(h.core, "so.delete", { id })).body?.code).toBe(0);
    expect(soRow(h, id).deleted).toBe(true);
    const listed = await call(h.core, "query.list", { resource: "salesOrders" });
    expect((listed.body!.data as { id: string }[]).some((r) => r.id === id)).toBe(false);

    // 反向：approved 删除被手动守卫拦截（不走转移表，3008 专用码）
    const id2 = await createSo(h, true, "华东整机", [{ productCode: "AB", qty: 2 }]);
    expect((await call(h.core, "so.delete", { id: id2 })).body?.code).toBe(ERROR_CODE.SO_NOT_DELETABLE);
    expect(soRow(h, id2).deleted).toBe(false);
  });
});

describe("mo.update / mo.delete（B1：与 so 同构，completedQty 清零防脏账）", () => {
  it("mo.update：rejected 编辑 → 重归 pending、approvedAt 清空、completedQty/scrappedQty 清零", async () => {
    const h = await openSeedCore();
    const created = await call(h.core, "mo.create", { productCode: "AA", qty: 6 });
    const id = (created.body!.data as { id: string }).id;
    await call(h.core, "mo.audit", { id, pass: false }); // 驳回 → rejected
    expect(moRow(h, id).status).toBe("rejected");

    const upd = await call(h.core, "mo.update", { id, productCode: "AB", qty: 20 });
    expect(upd.body?.code).toBe(0);
    const row = moRow(h, id);
    expect(row.status).toBe("pending");
    expect(row.approvedAt).toBeNull();
    expect(row.productCode).toBe("AB");
    expect(row.qty).toBe(20);
    expect(row.completedQty).toBe(0); // 全量替换清零（D21：pending/rejected 阶段防脏账）
    expect(row.scrappedQty).toBe(0);
    expect(row.reviewedBy).toBeNull(); // 重归待审核：审核人一并清空（A9 字段契约）
  });

  it("mo.update 反向：approved 态编辑 → 1002；mo.delete：pending 删除成功、approved → 4006 专用码", async () => {
    const h = await openSeedCore();
    const created = await call(h.core, "mo.create", { productCode: "AA", qty: 6 });
    const approved = (created.body!.data as { id: string }).id;
    await call(h.core, "mo.audit", { id: approved, pass: true });
    expect((await call(h.core, "mo.update", { id: approved, productCode: "AA", qty: 8 })).body?.code)
      .toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(moRow(h, approved).qty).toBe(6); // 零副作用

    const pending = await call(h.core, "mo.create", { productCode: "AB", qty: 2 });
    const id = (pending.body!.data as { id: string }).id;
    expect((await call(h.core, "mo.delete", { id })).body?.code).toBe(0); // pending 软删除成功
    expect(moRow(h, id).deleted).toBe(true);
    expect((await call(h.core, "mo.delete", { id: approved })).body?.code).toBe(ERROR_CODE.MO_NOT_DELETABLE);
    expect(moRow(h, approved).deleted).toBe(false);
  });
});

describe("三实体归档 archive（B1：approved/completed → archived 转移边 + po 归档联动运货单结单）", () => {
  it("po.archive：approved 归档 → archived，且联动 completeShipmentsForPo（该 PO 运货单 → completed）", async () => {
    const h = await openSeedCore();
    const id = await createApprovedPo(h, "华东原料", [{ materialCode: "A", qty: 5 }]);
    const shipBefore = (readDataDb(h.storage).shipments as { poId: string; status: string }[]).find((s) => s.poId === id)!;
    expect(shipBefore.status).toBe("in_transit"); // 审批通过即发运（graph=null 直线兜底，同 dispatch.spec）

    const r = await call(h.core, "po.archive", { id });
    expect(r.body?.code).toBe(0);
    const po = poRow(h, id);
    expect(po.status).toBe("archived");
    const ship = (readDataDb(h.storage).shipments as { poId: string; status: string; updatedAt: number }[]).find((s) => s.poId === id)!;
    expect(ship.status).toBe("completed"); // 归档即运货单结单（d9 G4b：GIS 停止绘制）
    expect(ship.updatedAt).toBe(po.updatedAt); // 同一命令事务内同一时刻
  });

  it("po.archive 反向：pending → 1002（归档仅 approved/completed 可达）", async () => {
    const h = await openSeedCore();
    const created = await call(h.core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 5 }] });
    const id = (created.body!.data as { id: string }).id;
    expect((await call(h.core, "po.archive", { id })).body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(poRow(h, id).status).toBe("pending"); // 零副作用
  });

  it("so.archive：approved → archived；反向 pending → 1002", async () => {
    const h = await openSeedCore();
    const id = await createSo(h, true, "南方电子", [{ productCode: "AA", qty: 6 }]);
    expect((await call(h.core, "so.archive", { id })).body?.code).toBe(0);
    expect(soRow(h, id).status).toBe("archived");

    const id2 = await createSo(h, false, "华东整机", [{ productCode: "AB", qty: 2 }]);
    expect((await call(h.core, "so.archive", { id: id2 })).body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(soRow(h, id2).status).toBe("rejected"); // rejected 同样无 archive 出边，零副作用
  });

  it("mo.archive：approved → archived；反向 pending → 1002", async () => {
    const h = await openSeedCore();
    const created = await call(h.core, "mo.create", { productCode: "AA", qty: 6 });
    const id = (created.body!.data as { id: string }).id;
    await call(h.core, "mo.audit", { id, pass: true });
    expect((await call(h.core, "mo.archive", { id })).body?.code).toBe(0);
    expect(moRow(h, id).status).toBe("archived");

    const pending = await call(h.core, "mo.create", { productCode: "AB", qty: 2 });
    const id2 = (pending.body!.data as { id: string }).id;
    expect((await call(h.core, "mo.archive", { id: id2 })).body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(moRow(h, id2).status).toBe("pending");
  });
});

describe("mo.cancel（B1：无活动工单 → cancelled；有活动工单 → 4005 手动守卫）", () => {
  it("mo.cancel：pending / released（无工单）→ cancelled；有活动工单（created 也算活动）→ 4005", async () => {
    const h = await openSeedCore();
    // from=pending 边：未审核也可取消（转移表 pending/released/in_production 三出边）
    const p1 = await call(h.core, "mo.create", { productCode: "AA", qty: 6 });
    const id1 = (p1.body!.data as { id: string }).id;
    expect((await call(h.core, "mo.cancel", { id: id1 })).body?.code).toBe(0);
    expect(moRow(h, id1).status).toBe("cancelled");

    // from=released 边：已下达但尚无工单 → 取消成功
    const id2 = await createReleasedMo(h, "AB", 2);
    expect((await call(h.core, "mo.cancel", { id: id2 })).body?.code).toBe(0);
    expect(moRow(h, id2).status).toBe("cancelled");

    // 反向：created 态工单即"未了结"（ACTIVE_WO 含 created）→ 4005，MO 状态不动
    const id3 = await createReleasedMo(h, "BB", 10);
    await call(h.core, "wo.create", { productionOrderId: id3, qty: 10 });
    expect((await call(h.core, "mo.cancel", { id: id3 })).body?.code).toBe(ERROR_CODE.MO_HAS_ACTIVE_WO);
    expect(moRow(h, id3).status).toBe("released"); // 零副作用（须先逐一取消工单）
  });
});

describe("eco.reject / eco.cancel（B1：submitted→rejected 与 draft→cancelled 转移边）", () => {
  it("eco.reject：submitted → rejected；反向 draft 直接驳回 → 1002（draft 无 reject 出边）", async () => {
    const h = await openSeedCore();
    const created = await call(h.core, "eco.create", {
      productCode: "AB",
      newLines: [{ materialCode: "A", qty: 2 }, { materialCode: "B", qty: 1 }],
      reason: "工艺升级",
    });
    const id = (created.body!.data as { id: string }).id;
    await call(h.core, "eco.submit", { id }); // draft → submitted（落账基线 BOM-AB-v1）
    expect((await call(h.core, "eco.reject", { id })).body?.code).toBe(0);
    expect(ecoRow(h, id).status).toBe("rejected");

    const created2 = await call(h.core, "eco.create", {
      productCode: "BB",
      newLines: [{ materialCode: "B", qty: 3 }],
      reason: "降本",
    });
    const id2 = (created2.body!.data as { id: string }).id;
    expect((await call(h.core, "eco.reject", { id: id2 })).body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(ecoRow(h, id2).status).toBe("draft"); // 零副作用
  });

  it("eco.cancel：draft → cancelled；反向 submitted 取消 → 1002（submitted 只能 approve/reject）", async () => {
    const h = await openSeedCore();
    const created = await call(h.core, "eco.create", {
      productCode: "BB",
      newLines: [{ materialCode: "B", qty: 1 }],
      reason: "简化工艺",
    });
    const id = (created.body!.data as { id: string }).id;
    expect((await call(h.core, "eco.cancel", { id })).body?.code).toBe(0);
    expect(ecoRow(h, id).status).toBe("cancelled");

    const created2 = await call(h.core, "eco.create", {
      productCode: "AB",
      newLines: [{ materialCode: "B", qty: 2 }, { materialCode: "A", qty: 1 }],
      reason: "换料",
    });
    const id2 = (created2.body!.data as { id: string }).id;
    await call(h.core, "eco.submit", { id: id2 });
    expect((await call(h.core, "eco.cancel", { id: id2 })).body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(ecoRow(h, id2).status).toBe("submitted");
  });
});

describe("eq.maintain / eq.resume（B1：idle↔maintenance 转移边；occupied 占用互斥由转移表 1002 把关）", () => {
  it("eq.maintain：idle → maintenance 成功；eq.resume：maintenance → idle；occupied maintain 与 idle resume 均 → 1002", async () => {
    const h = await openSeedCore();
    // 造一台占用设备：补料 → 下达 MO → 开工单 → 领料 → 开工（D8 分配 id 最小的 EQ-001）
    await topUpStock(h, "A", 20);
    const moId = await createReleasedMo(h, "AA", 10);
    const wo = await call(h.core, "wo.create", { productionOrderId: moId, qty: 10 });
    const woId = (wo.body!.data as { id: string }).id;
    await call(h.core, "wo.pick", { id: woId });
    await call(h.core, "wo.start", { id: woId });
    expect(eqRow(h, "EQ-001").status).toBe("occupied");

    // 反向①：occupied 设备维护 → 1002（occupied → maintain 不在转移表，须先了结工单）
    expect((await call(h.core, "eq.maintain", { id: "EQ-001" })).body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(eqRow(h, "EQ-001").status).toBe("occupied");

    // 正向：空闲设备维护 → maintenance → 恢复 → idle（往返转移边）
    expect((await call(h.core, "eq.maintain", { id: "EQ-003" })).body?.code).toBe(0);
    expect(eqRow(h, "EQ-003").status).toBe("maintenance");
    expect((await call(h.core, "eq.resume", { id: "EQ-003" })).body?.code).toBe(0);
    expect(eqRow(h, "EQ-003").status).toBe("idle");

    // 反向②：idle 设备直接恢复 → 1002（resume 仅 maintenance 可达）
    expect((await call(h.core, "eq.resume", { id: "EQ-002" })).body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
    expect(eqRow(h, "EQ-002").status).toBe("idle");
  });
});

describe("po.receive 收货守卫（B5.3）", () => {
  it("po.receive：行外物料 → 2006；收货量 = 剩余量+1 → 2007；两类失败均零副作用", async () => {
    const h = await openSeedCore();
    const id = await createApprovedPo(h, "华东原料", [{ materialCode: "A", qty: 10 }]);

    const unknownLine = await call(h.core, "po.receive", { id, materialCode: "ZZ", qty: 1 });
    expect(unknownLine.body?.code).toBe(ERROR_CODE.PO_LINE_NOT_FOUND); // 收货物料不在采购单行内

    const exceeds = await call(h.core, "po.receive", { id, materialCode: "A", qty: 11 }); // remaining 10 + 1
    expect(exceeds.body?.code).toBe(ERROR_CODE.PO_RECEIVE_EXCEEDS); // 收货数量超出剩余量

    const po = poRow(h, id) as unknown as { status: string; lines: { receivedQty: number }[] };
    expect(po.status).toBe("approved"); // 未收满不转 completed
    expect(po.lines[0]!.receivedQty).toBe(0); // 零副作用
    expect((readDataDb(h.storage).inventoryItems as { materialCode: string; qty: number }[]).find((i) => i.materialCode === "A")!.qty).toBe(0);
    expect(readDataDb(h.storage).movements).toEqual([]); // 无流水（I2：余量 = openingBalance + Σ流水）
  });
});

describe("收货/发货数量类型防线（A8：数值字符串此前可绕过 > 比较并在落账处损坏库存）", () => {
  it("po.receive qty='5'（字符串）→ 1005 VALIDATION 且零收货零流水", async () => {
    const h = await openSeedCore();
    const id = await createApprovedPo(h, "华东原料", [{ materialCode: "A", qty: 10 }]);

    const r = await call(h.core, "po.receive", { id, materialCode: "A", qty: "5" as unknown as number });
    expect(r.body?.code).toBe(ERROR_CODE.VALIDATION); // 类型防线（修复前 "5" > 0 为 true 可通过）

    const po = poRow(h, id) as unknown as { lines: { receivedQty: number }[] };
    expect(po.lines[0]!.receivedQty).toBe(0); // 零副作用（修复前 receivedQty += "5" 变字符串拼接）
    expect(readDataDb(h.storage).movements).toEqual([]); // 零流水
  });

  it("so.ship qty='2'（字符串）→ 3007 SO_SHIP_QTY_INVALID 且零出库", async () => {
    const h = await openSeedCore();
    const id = await createSo(h, true, "华东整机", [{ productCode: "AA", qty: 6 }]);
    topUpStock(h, "AA", 10); // 成品库存补足，隔离库存不足守卫（本用例只验证类型防线）
    const stockBefore = (readDataDb(h.storage).inventoryItems as { materialCode: string; qty: number }[]).find((i) => i.materialCode === "AA")!.qty;

    const r = await call(h.core, "so.ship", { id, productCode: "AA", qty: "2" as unknown as number });
    expect(r.body?.code).toBe(ERROR_CODE.SO_SHIP_QTY_INVALID);

    const stockAfter = (readDataDb(h.storage).inventoryItems as { materialCode: string; qty: number }[]).find((i) => i.materialCode === "AA")!.qty;
    expect(stockAfter).toBe(stockBefore); // 零出库
  });
});

describe("ECO 基线漂移兜底 6004（B5.6：命令面结构性不可达，须手织脏状态——submitted 单挂着旧 baseBomId）", () => {
  it("eco.approve：active 已换代而单据基线未更新 → 6004 ECO_BASELINE_DRIFT（approve/release 同语义漂移防御）", async () => {
    // 手织：AA 的 v1 已被替代（superseded）、v2 生效，而 ECO-0001 仍挂着 v1 基线——
    // 真实命令链下 D30 自动失效使此态不可达，这里直接构造以驱动 approve 的漂移守卫分支
    const h = openCraftedCore((db) => {
      db.boms = db.boms.map((b) => (b.id === "BOM-AA-v1" ? { ...b, status: "superseded" as const } : b));
      db.boms.push({
        id: "BOM-AA-v2", productCode: "AA", version: 2,
        lines: [{ materialCode: "A", qty: 3 }],
        status: "active", ecoId: null, createdAt: CLOCK_START,
      });
      db.ecos.push({
        id: "ECO-0001", productCode: "AA", baseBomId: "BOM-AA-v1",
        newLines: [{ materialCode: "A", qty: 4 }], reason: "手织漂移场景",
        newBomId: null, status: "submitted", createdAt: CLOCK_START, createdBy: "U-001", updatedAt: CLOCK_START,
      });
    });
    await loginAdmin(h.core);
    const r = await call(h.core, "eco.approve", { id: "ECO-0001" });
    expect(r.body?.code).toBe(ERROR_CODE.ECO_BASELINE_DRIFT);
    expect((readDataDb(h.storage).ecos as { id: string; status: string }[]).find((e) => e.id === "ECO-0001")!.status)
      .toBe("submitted"); // 零副作用（须重新提交）
  });
});
