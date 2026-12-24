// 运货单模拟时钟接线端到端（B5.8）：harness 手动 ticker 推进模拟时钟 → advanceShipments 补偿推进；
// 超程 arrived 跃迁立即落盘（不受节流窗口限制）；未跃迁推进按 SHIPMENT_TICK_PERSIST_EVERY=10 节流落盘。
// persistDb 为 core 内部闭包，无法直接 spy——以 storage data 键写入计数代替（persistDb 的唯一出口），
// 故台架在 createCore 前包一层计数 storage（harness.createTestCore 不支持前置包装，此处就地组装同构台架）。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { createMemoryStorage, STORAGE_KEYS, type StorageAdapter } from "@/modules/Admin/modules/Server/core/data/storage";
import { SHIPMENT_TICK_PERSIST_EVERY } from "@/modules/Admin/modules/Server/core/services/shipment.service";
import { call, createClock, loginAdmin, readDataDb, seqRandom } from "./harness";

interface TickerHarness {
  core: ReturnType<typeof createCore>;
  clock: ReturnType<typeof createClock>;
  tick: () => void;
  /** 自上次 resetWrites 以来 data 键的落盘次数（= persistDb 调用数） */
  writes(): number;
  resetWrites(): void;
  storage: StorageAdapter;
}

function createTickerHarness(): TickerHarness {
  const storage = createMemoryStorage();
  const clock = createClock();
  let dataWrites = 0;
  const counting: StorageAdapter = {
    get: (key) => storage.get(key),
    set: (key, value) => {
      if (key === STORAGE_KEYS.data) dataWrites += 1;
      storage.set(key, value);
    },
    remove: (key) => storage.remove(key),
  };
  const ticks: Array<() => void> = [];
  const core = createCore({
    storage: counting,
    random: seqRandom(),
    now: clock.now,
    ticker: { set: (cb) => { ticks.push(cb); return () => {}; } },
  });
  return {
    core,
    clock,
    storage,
    tick: () => ticks[0]!(),
    writes: () => dataWrites,
    resetWrites: () => { dataWrites = 0; },
  };
}

/** 种子态下建一张在途运货单（华东原料 → 庐州工厂，graph=null 直线兜底 ≈ 5.2km） */
async function seedShipmentInTransit(h: TickerHarness): Promise<void> {
  await loginAdmin(h.core); // 首登触发演示数据生成
  expect((await call(h.core, "sys.reset", {})).body?.code).toBe(0); // 回纯种子，消除演示单据干扰
  const created = await call(h.core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] });
  const id = (created.body!.data as { id: string }).id;
  const audited = await call(h.core, "po.audit", { id, pass: true }); // 审批通过即发运，progressKm=0
  expect(audited.body?.code).toBe(0);
  h.resetWrites(); // 此前的登录/建单/审批落盘不计入后续断言
}

const shipmentRow = (h: TickerHarness) =>
  (readDataDb(h.storage).shipments as { poId: string; status: string; progressKm: number; updatedAt: number; route: { totalKm: number } }[])[0]!;

describe("运货单模拟时钟接线 ticker → advanceShipments（B5.8）", () => {
  it("手动 ticker 推进模拟时钟：按真实时差×10 倍率补偿推进 in_transit 进度（未跃迁，节流窗口内不落盘）", async () => {
    const h = createTickerHarness();
    await seedShipmentInTransit(h);
    const before = shipmentRow(h);
    expect(before.status).toBe("in_transit");
    expect(before.progressKm).toBe(0);

    // 真实时差 5s × 10 倍速 = 50 模拟秒 ÷ 60s/km ≈ 0.833km（1km/分钟，远小于总里程）
    h.clock.advance(5_000);
    h.tick();
    expect(h.writes()).toBe(0); // 未跃迁 + 第 1 拍（非 10 的倍数）：纯进度推进不落盘（进度只在内存）

    // 触发一次带落盘的命令（po.create）把内存 db 同步到持久层，方可从存储侧断言补偿推进结果
    const extra = await call(h.core, "po.create", { supplier: "吴淞冶金", lines: [{ materialCode: "A", qty: 1 }] });
    expect(extra.body?.code).toBe(0);
    expect(h.writes()).toBe(1); // tick 未落盘、命令落盘恰一次
    const after = shipmentRow(h);
    expect(after.status).toBe("in_transit");
    expect(after.progressKm).toBeCloseTo(50 / 60, 6);
    expect(after.updatedAt).toBe(h.clock.now()); // 推进后 updatedAt 对齐当前模拟时钟（补偿幂等的基准）
  });

  it("运货单超程 → arrived 跃迁立即落盘（第 1 拍即落盘，不受 10 拍节流窗口限制）", async () => {
    const h = createTickerHarness();
    await seedShipmentInTransit(h);
    const totalKm = shipmentRow(h).route.totalKm;

    // 一跳跨越总模拟时长（≈5.2km×60s÷10 倍速 ≈ 31s 真实时间 < 60s）→ 超程截断转 arrived
    h.clock.advance(60_000);
    h.tick();
    const row = shipmentRow(h);
    expect(row.status).toBe("arrived");
    expect(row.progressKm).toBe(totalKm); // 超程截断至总里程
    expect(h.writes()).toBe(1); // arrivedCount>0 → 立即 persistDb（此刻 tickCount=1，节流分支不满足）
  });

  it("未跃迁推进按 SHIPMENT_TICK_PERSIST_EVERY=10 节流：前 9 拍零落盘，第 10 拍落盘一次且进度随盘", async () => {
    expect(SHIPMENT_TICK_PERSIST_EVERY).toBe(10); // 节流窗口契约（与 core 接线 % 判断强耦合）
    const h = createTickerHarness();
    await seedShipmentInTransit(h);

    for (let i = 1; i <= 9; i += 1) {
      h.clock.advance(1_000); // 每拍推进 10 模拟秒 = 1/6 km，恒不满足跃迁
      h.tick();
    }
    expect(h.writes()).toBe(0);
    expect(shipmentRow(h).progressKm).toBe(0); // 节流期内持久层进度停在发运时刻

    h.clock.advance(1_000);
    h.tick(); // 第 10 拍：changed 且 tickCount % 10 === 0 → 落盘
    expect(h.writes()).toBe(1);
    const row = shipmentRow(h);
    expect(row.status).toBe("in_transit"); // 累计 ≈1.667km 仍未达终点（总里程 ≈5.2km），落盘仅因节流窗口
    expect(row.progressKm).toBeCloseTo(10 / 6, 3);
  });
});
