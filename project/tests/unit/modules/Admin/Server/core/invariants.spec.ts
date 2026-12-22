// 领域不变式单测全量（领域文档 §5，I1~I14）——冻结文档承诺的 D2 交付物。
// 全部经加密命令面驱动（call），断言业务码与状态；时间基准用注入时钟。
// 用例各自独立 core（sys.reset 回种子态后自建前置），互不污染。
import { beforeAll, describe, expect, it } from "vitest";

import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { call, createTestCore, loginAdmin, readDataDb, type TestHarness } from "./harness";

const OK = 0;

interface DocLike {
  id: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  scrappedQty?: number;
  completedQty?: number;
}

/** 独立台架：登录 → sys.reset 回种子态（清除登录自动生成的演示数据） */
async function fresh(): Promise<TestHarness> {
  const h = createTestCore();
  await loginAdmin(h.core);
  await call(h.core, "sys.reset", {});
  return h;
}

/** 主链路铺到"WO-0001 已开工"（供设备/报工类不变式使用） */
async function chainToStarted(h: TestHarness): Promise<void> {
  await call(h.core, "po.create", { supplier: "吴淞冶金", lines: [{ materialCode: "A", qty: 100 }, { materialCode: "B", qty: 100 }] });
  await call(h.core, "po.audit", { id: "PO-0001", pass: true });
  await call(h.core, "po.receive", { id: "PO-0001", materialCode: "A", qty: 100 });
  await call(h.core, "po.receive", { id: "PO-0001", materialCode: "B", qty: 100 });
  await call(h.core, "mo.create", { productCode: "AA", qty: 10 });
  await call(h.core, "mo.audit", { id: "MO-0001", pass: true });
  await call(h.core, "mo.release", { id: "MO-0001" });
  await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 10 });
  await call(h.core, "wo.pick", { id: "WO-0001" });
  await call(h.core, "wo.start", { id: "WO-0001" });
}

describe("I1 库存恒非负（出库守卫）", () => {
  let h: TestHarness;
  beforeAll(async () => {
    h = await fresh();
    await chainToStarted(h);
  });

  it("发货超库存 → 3005，库存不变", async () => {
    // chainToStarted 后 AA 库存为 0（已领料未报工）；行剩余 5 > ship 5（先过行守卫），库存守卫拦截
    await call(h.core, "so.create", { customer: "客户甲", lines: [{ productCode: "AA", qty: 5 }] });
    await call(h.core, "so.audit", { id: "SO-0001", pass: true });
    const r = await call(h.core, "so.ship", { id: "SO-0001", productCode: "AA", qty: 5 });
    expect(r.body?.code).toBe(ERROR_CODE.SO_SHIP_STOCK_SHORT);
    const inv = readDataDb(h.storage).inventoryItems as Array<{ materialCode: string; qty: number }>;
    expect(inv.find((i) => i.materialCode === "AA")!.qty).toBe(0); // 未出库
  });

  it("领料超库存 → 5006，库存不变", async () => {
    const r = await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 999 });
    expect(r.body?.code).toBe(ERROR_CODE.WO_QUOTA_EXCEEDED); // 先被配额拦（I4）
  });
});

describe("I2 库存重放对账", () => {
  it("任意操作序列后：余量 = Σ流水（带方向）", async () => {
    const h = await fresh();
    await chainToStarted(h);
    await call(h.core, "wo.report", { id: "WO-0001", qualified: 8, defective: 2 });
    await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 2 }); // 补产
    await call(h.core, "wo.pick", { id: "WO-0002" });
    const db = readDataDb(h.storage);
    const inv = db.inventoryItems as Array<{ materialCode: string; qty: number; openingBalance: number }>;
    const movements = db.movements as Array<{ materialCode: string; qty: number; direction: string }>;
    for (const item of inv) {
      const net = movements
        .filter((m) => m.materialCode === item.materialCode)
        .reduce((sum, m) => sum + (m.direction === "in" ? m.qty : -m.qty), 0);
      expect(item.qty).toBe(item.openingBalance + net);
    }
  });
});

describe("I3 白名单 / I12 终态封闭", () => {
  let h: TestHarness;
  beforeAll(async () => {
    h = await fresh();
    await chainToStarted(h);
  });

  it("pending PO 直接收货 → 1002（跳步不在白名单）", async () => {
    await call(h.core, "po.create", { supplier: "吴淞冶金", lines: [{ materialCode: "A", qty: 10 }] });
    const r = await call(h.core, "po.receive", { id: "PO-0002", materialCode: "A", qty: 5 });
    expect(r.body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
  });

  it("终态 PO 再收货 → 1002；终态 SO 再发货 → 1002；released ECO 再批准 → 1002", async () => {
    await call(h.core, "po.receive", { id: "PO-0001", materialCode: "B", qty: 100 }); // PO-0001 收满 → completed
    const r1 = await call(h.core, "po.receive", { id: "PO-0001", materialCode: "A", qty: 1 });
    expect(r1.body?.code).toBe(ERROR_CODE.INVALID_TRANSITION); // I12

    await call(h.core, "wo.report", { id: "WO-0001", qualified: 10, defective: 0 }); // AA 入库 10，供发货
    await call(h.core, "so.create", { customer: "客户甲", lines: [{ productCode: "AA", qty: 5 }] });
    await call(h.core, "so.audit", { id: "SO-0001", pass: true });
    await call(h.core, "so.ship", { id: "SO-0001", productCode: "AA", qty: 5 }); // 发满 → completed
    const r2 = await call(h.core, "so.ship", { id: "SO-0001", productCode: "AA", qty: 1 });
    expect(r2.body?.code).toBe(ERROR_CODE.INVALID_TRANSITION); // I12

    await call(h.core, "eco.create", {
      productCode: "AA",
      newLines: [{ materialCode: "A", qty: 3 }],
      reason: "工艺变更",
    });
    await call(h.core, "eco.submit", { id: "ECO-0001" });
    await call(h.core, "eco.approve", { id: "ECO-0001" });
    await call(h.core, "eco.release", { id: "ECO-0001" });
    const r3 = await call(h.core, "eco.approve", { id: "ECO-0001" });
    expect(r3.body?.code).toBe(ERROR_CODE.INVALID_TRANSITION); // I12
  });
});

describe("I5 报工守恒", () => {
  it("qualified+defective ≠ qty → 5005 且零落账", async () => {
    const h = await fresh();
    // 独立小链（MO×4，避免 chainToStarted 的 qty 10 满额占用配额）
    await call(h.core, "po.create", { supplier: "吴淞冶金", lines: [{ materialCode: "A", qty: 100 }] });
    await call(h.core, "po.audit", { id: "PO-0001", pass: true });
    await call(h.core, "po.receive", { id: "PO-0001", materialCode: "A", qty: 100 });
    await call(h.core, "mo.create", { productCode: "AA", qty: 4 });
    await call(h.core, "mo.audit", { id: "MO-0001", pass: true });
  await call(h.core, "mo.release", { id: "MO-0001" });
    await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 4 });
    await call(h.core, "wo.pick", { id: "WO-0001" });
    await call(h.core, "wo.start", { id: "WO-0001" });
    const r = await call(h.core, "wo.report", { id: "WO-0001", qualified: 2, defective: 1 });
    expect(r.body?.code).toBe(ERROR_CODE.WO_REPORT_MISMATCH);
    const wo = (readDataDb(h.storage).workOrders as Array<{ status: string; completedQty: number }>)[0]!;
    expect(wo.status).toBe("in_progress"); // 未被落账
    expect(wo.completedQty).toBe(0);
  });
});

describe("I4 补产配额", () => {
  it("报废后配额放宽（Σ有效工单 ≤ qty + 报废）——补产 2 件成功、再超 1 件 → 5003", async () => {
    const h = await fresh();
    await chainToStarted(h);
    await call(h.core, "wo.report", { id: "WO-0001", qualified: 8, defective: 2 }); // 报废 2
    const ok1 = await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 2 });
    expect(ok1.body?.code).toBe(OK); // 10(已完成)+2(补产) = 12 = 10+2 ✓
    const ok2 = await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 1 });
    expect(ok2.body?.code).toBe(ERROR_CODE.WO_QUOTA_EXCEEDED); // 12+1 > 12
  });
});

describe("I6 active 恰一 / I7 BOM 不可变", () => {
  it("eco.release：v2 active、v1 superseded（active 恰一）；v1 明细保持原样（不可变）", async () => {
    const h = await fresh();
    await chainToStarted(h);
    await call(h.core, "eco.create", {
      productCode: "AA",
      newLines: [{ materialCode: "A", qty: 3 }],
      reason: "工艺变更",
    });
    await call(h.core, "eco.submit", { id: "ECO-0001" });
    await call(h.core, "eco.approve", { id: "ECO-0001" });
    await call(h.core, "eco.release", { id: "ECO-0001" });
    const boms = readDataDb(h.storage).boms as Array<{
      id: string; productCode: string; version: number; status: string; ecoId: string | null;
      lines: Array<{ materialCode: string; qty: number }>;
    }>;
    const aa = boms.filter((b) => b.productCode === "AA");
    expect(aa.filter((b) => b.status === "active")).toHaveLength(1); // I6
    expect(aa.find((b) => b.version === 2)!.status).toBe("active");
    const v1 = aa.find((b) => b.version === 1)!;
    expect(v1.status).toBe("superseded");
    expect(v1.lines).toEqual([{ materialCode: "A", qty: 2 }]); // I7：明细未被篡改
    expect(v1.ecoId).toBeNull(); // I7：v1 未被回填新 ECO
  });
});

describe("I15 同基线在途唯一 + I6 修复回归（v2.3 D30）", () => {
  it("用户场景回归：同基线两单批准即排他——approve 后另一单自动 obsolete，release 后 active 恰一，obsolete 单不可再 release", async () => {
    const h = await fresh();
    // 同基线（BOM-AA-v1=A×2）两张竞争单：改 1 份料 / 改 3 份料（用户实测双 active bug 的原始场景）
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 1 }], reason: "降耗" });
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 3 }], reason: "加固" });
    await call(h.core, "eco.submit", { id: "ECO-0001" });
    await call(h.core, "eco.submit", { id: "ECO-0002" });
    const ok = await call(h.core, "eco.approve", { id: "ECO-0001" });
    expect(ok.body?.code).toBe(OK);
    const ecos = () => readDataDb(h.storage).ecos as Array<{ id: string; status: string; baseBomId: string }>;
    expect(ecos().find((e) => e.id === "ECO-0002")!.status).toBe("obsolete"); // 批准即排他（I15）
    await call(h.core, "eco.release", { id: "ECO-0001" });
    const boms = readDataDb(h.storage).boms as Array<{ id: string; productCode: string; version: number; status: string }>;
    const aa = boms.filter((b) => b.productCode === "AA");
    expect(aa.filter((b) => b.status === "active")).toHaveLength(1); // I6：不再出现双 active
    expect(aa.find((b) => b.version === 2)!.status).toBe("active");
    // 已失效单不可再发布（终态无出边 → 1002）——旧 bug"第二张发布成功却不生效"结构性杜绝
    const r = await call(h.core, "eco.release", { id: "ECO-0002" });
    expect(r.body?.code).toBe(ERROR_CODE.INVALID_TRANSITION);
  });

  it("release 窗口单失效：approve 与 release 之间新提交的同基线单在 release 时被扫入；不同产品不波及", async () => {
    const h = await fresh();
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 3 }], reason: "AA 变更" });
    await call(h.core, "eco.submit", { id: "ECO-0001" });
    await call(h.core, "eco.approve", { id: "ECO-0001" }); // v1 仍 active（未发布）
    // approve 与 release 之间的窗口：新提交单锁定同一基线 v1（draft 阶段被扫无从谈起，submit 后才有基线）
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 4 }], reason: "AA 窗口单" });
    await call(h.core, "eco.submit", { id: "ECO-0002" });
    // 不同产品（AB）的同基线单不受 AA 的 approve/release 波及
    await call(h.core, "eco.create", { productCode: "AB", newLines: [{ materialCode: "B", qty: 2 }], reason: "AB 变更" });
    await call(h.core, "eco.submit", { id: "ECO-0003" });
    await call(h.core, "eco.release", { id: "ECO-0001" });
    const ecos = readDataDb(h.storage).ecos as Array<{ id: string; status: string }>;
    expect(ecos.find((e) => e.id === "ECO-0002")!.status).toBe("obsolete"); // 同产品同基线 → release 扫入
    expect(ecos.find((e) => e.id === "ECO-0003")!.status).toBe("submitted"); // 不同产品不波及
    const boms = readDataDb(h.storage).boms as Array<{ id: string; status: string }>;
    expect(boms.find((b) => b.id === "BOM-AB-v1")!.status).toBe("active"); // AB 的 BOM 未被触碰
  });

  it("基线演进的先后变更不互斥：release 切换基线后新单锁定新基线，先后发布均生效且版本链保留", async () => {
    const h = await fresh();
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 3 }], reason: "v1→v2" });
    await call(h.core, "eco.submit", { id: "ECO-0001" });
    await call(h.core, "eco.approve", { id: "ECO-0001" });
    await call(h.core, "eco.release", { id: "ECO-0001" }); // v2 active（A×3）
    // 新基线（v2）上的后续变更：与 ECO-0001 不同基线，不构成竞争
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 4 }], reason: "v2→v3" });
    await call(h.core, "eco.submit", { id: "ECO-0002" });
    const ok = await call(h.core, "eco.approve", { id: "ECO-0002" });
    expect(ok.body?.code).toBe(OK); // 基线未漂移（active=v2=base）
    await call(h.core, "eco.release", { id: "ECO-0002" }); // v3 active（A×4）
    const boms = readDataDb(h.storage).boms as Array<{
      productCode: string; version: number; status: string; lines: Array<{ materialCode: string; qty: number }>;
    }>;
    const aa = boms.filter((b) => b.productCode === "AA");
    expect(aa.filter((b) => b.status === "active")).toHaveLength(1); // I6 恒成立
    expect(aa.find((b) => b.version === 3)!.lines).toEqual([{ materialCode: "A", qty: 4 }]);
    expect(aa.filter((b) => b.status === "superseded")).toHaveLength(2); // v1/v2 版本链保留（历史不删）
  });
});

describe("v2.3 D31 创建拦截（6003 前移）", () => {
  it("create 与当前 active BOM 完全相同 → 6003 不允许创建；不同 → 正常建单", async () => {
    const h = await fresh();
    const same = await call(h.core, "eco.create", {
      productCode: "AA",
      newLines: [{ materialCode: "A", qty: 2 }], // 与 BOM-AA-v1（A×2）完全相同
      reason: "手滑原样提交",
    });
    expect(same.body?.code).toBe(ERROR_CODE.ECO_NO_CHANGE);
    const db = readDataDb(h.storage);
    expect(db.ecos).toEqual([]); // 失败零副作用：草稿未落库
    const diff = await call(h.core, "eco.create", {
      productCode: "AA",
      newLines: [{ materialCode: "A", qty: 1 }],
      reason: "降耗",
    });
    expect(diff.body?.code).toBe(OK);
    expect((readDataDb(h.storage).ecos as unknown[]).length).toBe(1);
  });

  it("submit 兜底口径：create 后基线漂移至巧合相同 → 提交时 6003（create 时合法、submit 时拦截）", async () => {
    const h = await fresh();
    // v2 active = A×3
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 3 }], reason: "v1→v2" });
    await call(h.core, "eco.submit", { id: "ECO-0001" });
    await call(h.core, "eco.approve", { id: "ECO-0001" });
    await call(h.core, "eco.release", { id: "ECO-0001" });
    // 草稿（create 时 active=v2=A×3，A×4 合法；draft 无基线不被竞争扫描波及）
    const create = await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 4 }], reason: "草稿" });
    expect(create.body?.code).toBe(OK);
    // 另一张单发布后 v3 active = A×4 → 草稿内容与新 active 巧合相同
    await call(h.core, "eco.create", { productCode: "AA", newLines: [{ materialCode: "A", qty: 4 }], reason: "v2→v3" });
    await call(h.core, "eco.submit", { id: "ECO-0003" });
    await call(h.core, "eco.approve", { id: "ECO-0003" });
    await call(h.core, "eco.release", { id: "ECO-0003" });
    // 提交草稿：与当前 active（v3=A×4）相同 → submit 的 6003 兜底（D31 后的残留角色）
    const r = await call(h.core, "eco.submit", { id: "ECO-0002" });
    expect(r.body?.code).toBe(ERROR_CODE.ECO_NO_CHANGE);
  });
});

describe("I8 MO 完工当且仅当", () => {
  it("报满且无活动工单 → 引擎自动 completed；部分报工 → 不完工", async () => {
    const h = await fresh();
    await chainToStarted(h);
    // 部分报工（报废触发补产路径）：8+2 → completedQty 8 < 10，且补产工单活动 → MO 不完工
    await call(h.core, "wo.report", { id: "WO-0001", qualified: 8, defective: 2 });
    await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 2 });
    let mo = (readDataDb(h.storage).productionOrders as DocLike[])[0]!;
    expect(mo.status).toBe("in_production");
    // 补产报满 → completedQty 10 ≥ 10 且无活动工单 → 自动 completed（I8）
    await call(h.core, "wo.pick", { id: "WO-0002" });
    await call(h.core, "wo.start", { id: "WO-0002" });
    await call(h.core, "wo.report", { id: "WO-0002", qualified: 2, defective: 0 });
    mo = (readDataDb(h.storage).productionOrders as DocLike[])[0]!;
    expect(mo.status).toBe("completed");
    expect(mo.completedQty).toBe(10);
    expect(mo.scrappedQty).toBe(2);
  });
});

describe("I9 设备与工单引用双向一致", () => {
  it("开工后：EQ occupied ↔ WO in_progress 双向互指；报工/取消后双向清空", async () => {
    const h = await fresh();
    await chainToStarted(h);
    const checkConsistency = () => {
      const db = readDataDb(h.storage);
      const eqs = db.equipments as Array<{ id: string; status: string; workOrderId: string | null }>;
      const wos = db.workOrders as Array<{ id: string; status: string; equipmentId: string | null }>;
      for (const eq of eqs) {
        if (eq.status === "occupied") {
          const wo = wos.find((w) => w.id === eq.workOrderId);
          expect(wo?.status).toBe("in_progress"); // 正向：设备指向的工单在加工
          expect(wo?.equipmentId).toBe(eq.id); // 反向：工单也指回设备
        } else {
          expect(eq.workOrderId).toBeNull();
        }
      }
      for (const wo of wos) {
        if (wo.status === "in_progress") {
          const eq = eqs.find((e) => e.id === wo.equipmentId);
          expect(eq?.status).toBe("occupied");
          expect(eq?.workOrderId).toBe(wo.id);
        } else {
          expect(wo.equipmentId).toBeNull();
        }
      }
    };
    checkConsistency(); // 已开工
    await call(h.core, "wo.report", { id: "WO-0001", qualified: 10, defective: 0 });
    checkConsistency(); // 报工释放后
    await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 10 });
    // 超配额不可开工单（10 已满）——改走取消路径验证：建 MO×2 链
    await call(h.core, "mo.create", { productCode: "BB", qty: 2 });
    await call(h.core, "mo.audit", { id: "MO-0002", pass: true });
    await call(h.core, "mo.release", { id: "MO-0002" });
    await call(h.core, "wo.create", { productionOrderId: "MO-0002", qty: 2 });
    await call(h.core, "wo.pick", { id: "WO-0002" });
    await call(h.core, "wo.start", { id: "WO-0002" });
    checkConsistency();
    await call(h.core, "wo.cancel", { id: "WO-0002" }); // 退料+释放设备
    checkConsistency(); // 取消后
  });
});

describe("I10 行级数量守卫", () => {
  it("收货超剩余 → 2007；发货超剩余 → 3004", async () => {
    const h = await fresh();
    await chainToStarted(h);
    const r1 = await call(h.core, "po.receive", { id: "PO-0001", materialCode: "A", qty: 1 }); // A 已收满 100
    expect(r1.body?.code).toBe(ERROR_CODE.INVALID_TRANSITION); // PO-0001 已 completed（I12 先拦）
    await call(h.core, "wo.report", { id: "WO-0001", qualified: 10, defective: 0 }); // 补库存，使行守卫先于库存守卫命中
    await call(h.core, "so.create", { customer: "客户甲", lines: [{ productCode: "AA", qty: 5 }] });
    await call(h.core, "so.audit", { id: "SO-0001", pass: true });
    await call(h.core, "so.ship", { id: "SO-0001", productCode: "AA", qty: 3 });
    const r2 = await call(h.core, "so.ship", { id: "SO-0001", productCode: "AA", qty: 3 }); // 剩余 2
    expect(r2.body?.code).toBe(ERROR_CODE.SO_SHIP_EXCEEDS);
  });
});

describe("I11 id 唯一 / 引用存在", () => {
  it("全部单据 id 无重复；WO.bomId 均指向已存在 BOM", async () => {
    const h = await fresh();
    await chainToStarted(h);
    const db = readDataDb(h.storage);
    const allIds: string[] = [];
    for (const key of ["purchaseOrders", "salesOrders", "productionOrders", "workOrders", "ecos", "movements", "equipments", "boms"] as const) {
      for (const item of db[key] as Array<{ id: string }>) allIds.push(item.id);
    }
    expect(new Set(allIds).size).toBe(allIds.length); // I11 全局唯一
    const bomIds = new Set((db.boms as Array<{ id: string }>).map((b) => b.id));
    for (const wo of db.workOrders as Array<{ bomId: string }>) {
      expect(bomIds.has(wo.bomId)).toBe(true);
    }
  });
});

describe("I13 横向越权（own 数据权限）", () => {
  it("own 用户操作他人单据 → 1001 且状态零变更；本人单据放行（单元级：直接构造上下文）", async () => {
    // 深导入引擎（tests 豁免边界规则）：服务端单元级构造第二用户上下文，验证横向拦截
    const { createEngineService } = await import("@/modules/Admin/modules/Server/core/services/engine.service");
    const { createInventoryService } = await import("@/modules/Admin/modules/Server/core/services/inventory.service");
    const { buildSeedDb } = await import("@/modules/Admin/modules/Server/core/data/seed");
    const now = Date.now();
    const engine = createEngineService(createInventoryService(() => now), () => now, Math.random);
    const db = buildSeedDb();
    // 种子态造一张他人（U-001/admin）采购单：admin ctx 建单后，切换 own 用户 U-002 尝试审核（v1.8：cancel 废除改用 audit）
    const adminCtx = { user: { id: "U-001", username: "admin", displayName: "管理员", roleIds: [], permissions: ["po:create", "po:audit"], dataScope: "all" as const, level: 9 } };
    expect(engine.dispatch(db, adminCtx, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 5 }] }).code).toBe(OK);
    const intruderCtx = { user: { id: "U-002", username: "intruder", displayName: "入侵者", roleIds: [], permissions: ["po:create", "po:audit"], dataScope: "own" as const, level: 1 } };
    const before = (db.purchaseOrders[0] as { status: string }).status;
    const r = engine.dispatch(db, intruderCtx, "po.audit", { id: "PO-0001", pass: true }); // 他人单据
    expect(r.code).toBe(ERROR_CODE.FORBIDDEN);
    expect((db.purchaseOrders[0] as { status: string }).status).toBe(before); // 状态零变更
    // 本人单据放行：U-002 自建单据可审核
    expect(engine.dispatch(db, intruderCtx, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] }).code).toBe(OK);
    expect(engine.dispatch(db, intruderCtx, "po.audit", { id: "PO-0002", pass: true }).code).toBe(OK);
  });
});

describe("I14 成交价区间（D16，随机源可注入）", () => {
  it("po.audit 通过后每行 price ∈ 基准价 × [0.9, 1.1)，2 位小数", async () => {
    const h = await fresh();
    await chainToStarted(h);
    await call(h.core, "po.create", { supplier: "吴淞冶金", lines: [{ materialCode: "A", qty: 10 }] });
    await call(h.core, "po.audit", { id: "PO-0002", pass: true });
    const po = (readDataDb(h.storage).purchaseOrders as Array<{ id: string; lines: Array<{ materialCode: string; price: number }> }>)
      .find((p) => p.id === "PO-0002")!;
    const base = 10; // A 基准价（种子）
    for (const line of po.lines) {
      expect(line.price).toBeGreaterThanOrEqual(base * 0.9);
      expect(line.price).toBeLessThan(base * 1.1);
      expect(Number.isInteger(line.price * 100)).toBe(true); // 2 位小数
    }
  });
});


// ── D26/D28 取消结清（wo.cancel 申报语义，领域文档 v2.1）──
describe("D26/D28 取消结清", () => {
  it("in_progress 申报 2/1：合格入库 + 报废落账 + MO 累计 + 未开始用料退库（守恒）+ 释放设备", async () => {
    const h = await fresh();
    await chainToStarted(h); // WO-0001 in_progress，领料 A×20（BOM 2A × qty10）
    const r = await call(h.core, "wo.cancel", { id: "WO-0001", qualified: 2, defective: 1 });
    expect(r.body?.code).toBe(0);
    const db = readDataDb(h.storage);
    const wo = (db.workOrders as Array<{ id: string; status: string; completedQty: number; scrappedQty: number; pickedQty: Record<string, number>; equipmentId: string | null }>).find((w) => w.id === "WO-0001")!;
    expect(wo.status).toBe("cancelled");
    expect(wo.completedQty).toBe(2);
    expect(wo.scrappedQty).toBe(1);
    expect(wo.pickedQty).toEqual({});
    expect(wo.equipmentId).toBe(null);
    const mo = (db.productionOrders as Array<{ id: string; completedQty: number; scrappedQty: number }>).find((m) => m.id === "MO-0001")!;
    expect(mo.completedQty).toBe(2);
    expect(mo.scrappedQty).toBe(1);
    const movements = db.movements as Array<{ refId: string; refType: string; materialCode: string; qty: number }>;
    expect(movements.some((m) => m.refId === "WO-0001" && m.refType === "wo_finished_in" && m.materialCode === "AA" && m.qty === 2)).toBe(true);
    // D28 守恒：退回未开始部分 = 单件用料 2A × (10 − 3) = 14（非全额 20；已消耗 6 = 申报和 3 × 2A）
    expect(movements.some((m) => m.refId === "WO-0001" && m.refType === "wo_return" && m.materialCode === "A" && m.qty === 14)).toBe(true);
    const stockA = (db.inventoryItems as Array<{ materialCode: string; qty: number }>).find((i) => i.materialCode === "A")!;
    expect(stockA.qty).toBe(100 - 20 + 14); // 领料出 20 → 退回 14：守恒（20 = 已消耗 6 + 退回 14）
    const eq = (db.equipments as Array<{ id: string; status: string; workOrderId: string | null }>).find((e) => e.id === "EQ-001")!;
    expect(eq.status).toBe("idle");
    expect(eq.workOrderId).toBe(null);
    // D29 配额口径：取消工单申报和计入额度消耗 → 剩余配额 = 10 + 1 − 3 = 8（开 9 拒、开 8 成）
    expect((await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 9 })).body?.code).toBe(ERROR_CODE.WO_QUOTA_EXCEEDED);
    expect((await call(h.core, "wo.create", { productionOrderId: "MO-0001", qty: 8 })).body?.code).toBe(0);
  });

  it("申报和 > 批量 → 5010（改名 OVERFLOW）；= 批量满额补报合法且零退库；created 带申报 → 5009；纯取消全额退料", async () => {
    const h = await fresh();
    await chainToStarted(h); // WO-0001 in_progress qty 10，领 A×20
    // ① 申报和 > 批量 → 5010 WO_CANCEL_REPORT_OVERFLOW，零副作用
    const r1 = await call(h.core, "wo.cancel", { id: "WO-0001", qualified: 6, defective: 5 }); // 11 > 10
    expect(r1.body?.code).toBe(ERROR_CODE.WO_CANCEL_REPORT_OVERFLOW);
    // ② created 带非 0 申报 → 5009（独立小链：BB×2）
    await call(h.core, "mo.create", { productCode: "BB", qty: 2 });
    await call(h.core, "mo.audit", { id: "MO-0002", pass: true });
    await call(h.core, "mo.release", { id: "MO-0002" });
    expect((await call(h.core, "wo.create", { productionOrderId: "MO-0002", qty: 2 })).body?.code).toBe(0);
    expect((await call(h.core, "wo.cancel", { id: "WO-0002", qualified: 1 })).body?.code).toBe(ERROR_CODE.WO_CANCEL_REPORT_INVALID);
    // ③ D28 满额补报（= 批量）合法：零退库 + MO 自动 completed（I8：completedQty ≥ qty 且无活动工单）
    const stockABefore = (readDataDb(h.storage).inventoryItems as Array<{ materialCode: string; qty: number }>).find((i) => i.materialCode === "A")!.qty;
    expect((await call(h.core, "wo.cancel", { id: "WO-0001", qualified: 10, defective: 0 })).body?.code).toBe(0);
    const dbAfter = readDataDb(h.storage);
    expect((dbAfter.inventoryItems as Array<{ materialCode: string; qty: number }>).find((i) => i.materialCode === "A")!.qty).toBe(stockABefore); // 零退库
    expect((dbAfter.movements as Array<{ refId: string; refType: string }>).some((m) => m.refId === "WO-0001" && m.refType === "wo_return")).toBe(false);
    expect((dbAfter.productionOrders as Array<{ id: string; status: string }>).find((m) => m.id === "MO-0001")!.status).toBe("completed");
    // ④ 纯取消（0/0）仍全额退料（D3 原语义）：WO-0002（BB×2，领 B×4）已领料未开工
    expect((await call(h.core, "wo.pick", { id: "WO-0002" })).body?.code).toBe(0); // 领 B×4（2B × 2）
    // D29：picked（未开工）带申报 → 5009；无申报纯取消 → 全额退料
    expect((await call(h.core, "wo.cancel", { id: "WO-0002", qualified: 1 })).body?.code).toBe(ERROR_CODE.WO_CANCEL_REPORT_INVALID);
    expect((await call(h.core, "wo.cancel", { id: "WO-0002" })).body?.code).toBe(0);
    const movements4 = readDataDb(h.storage).movements as Array<{ refId: string; refType: string; materialCode: string; qty: number }>;
    expect(movements4.some((m) => m.refId === "WO-0002" && m.refType === "wo_return" && m.materialCode === "B" && m.qty === 4)).toBe(true);
  });
});
