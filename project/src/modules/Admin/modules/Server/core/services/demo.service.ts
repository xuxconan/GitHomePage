// 演示数据生成器（架构文档 §9 C1 定稿，v1.2-r7）：经引擎命令面（登录用户上下文）按主链路
// 串联生成演示数据集。ensure 三态语义：
//   ① 无单据 → 生成；② 有单据但最新时间早于一个月前 → 就地重建种子后重新生成；
//   ③ 有单据且月内 → 跳过。
// 时间用预算制虚拟时钟：core 内部 clockOverride（生成期间覆盖 now()，结束即恢复真时钟），
// 从"一个月前"起步，每步消耗剩余预算的 8%~15%（随机），保证——
//   后流程时间恒不早于前流程（单调递增）、全部数据落在近一个月、最后一条距离现在最近。
// 生成失败（理论上命令面下不会发生）仅 console.error，不阻断登录。
import { buildSeedDb } from "../data/seed";
import type { FactoryDb, SessionUser } from "../domain/types";
import type { CommandContext, CommandType } from "../dtos";
import type { createEngineService } from "./engine.service";

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

interface DemoDocTime {
  updatedAt?: number;
  at?: number;
}

export function createDemoService(deps: {
  getDb: () => FactoryDb;
  engine: ReturnType<typeof createEngineService>;
  now: () => number;
  /** 未被虚拟时钟覆盖的真实注入时钟（d9 G4b）：运货单 departedAt 特调基准 */
  realNow: () => number;
  random: () => number;
  /** core 内部虚拟时钟开关（生成期间覆盖 now()，结束恢复真时钟） */
  setClock: (t: number | null) => void;
}) {
  /** 全部单据/流水中最新的时间戳（无单据返回 null） */
  function latestDocTime(db: FactoryDb): number | null {
    const times: number[] = [];
    for (const list of [
      db.purchaseOrders, db.salesOrders, db.productionOrders, db.workOrders, db.ecos,
    ] as ReadonlyArray<ReadonlyArray<DemoDocTime>>) {
      for (const doc of list) if (typeof doc.updatedAt === "number") times.push(doc.updatedAt);
    }
    for (const m of db.movements) times.push(m.at);
    return times.length > 0 ? Math.max(...times) : null;
  }

  /** 主链路生成序列（领域文档 §0 演示链路 + L1~L3 全联动），每命令推进一次虚拟时钟 */
  function generate(ctx: CommandContext, random: () => number): void {
    const db = deps.getDb();
    const engine = deps.engine;
    const deadline = deps.now() - 2 * 60 * 60 * 1000; // 最新数据约 2 小时前（月内）
    let cur = deps.now() - MONTH_MS; // 从一个月前起步
    const step = () => {
      cur += (deadline - cur) * (0.08 + random() * 0.07); // 每步消耗剩余预算 8%~15%
      deps.setClock(Math.round(cur));
    };
    deps.setClock(Math.round(cur));

    const run = (method: CommandType, args: unknown): void => {
      const result = engine.dispatch(db, ctx, method, args);
      if (result.code !== 0) {
        // 理论不可达（生成序列在种子态下必然合法）；失败保留已生成部分并交由调用方记录
        throw new Error(`demo generate failed at ${method}: code ${result.code}`);
      }
      step();
    };

    run("po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 100 }, { materialCode: "B", qty: 100 }] });
    run("po.audit", { id: "PO-0001", pass: true }); // v1.8 审核流
    run("po.receive", { id: "PO-0001", materialCode: "A", qty: 50 });
    run("po.receive", { id: "PO-0001", materialCode: "A", qty: 50 });
    run("po.receive", { id: "PO-0001", materialCode: "B", qty: 100 });
    // 第二张跨城采购单（d9 GIS，2026-12-22）：吴淞冶金（上海）→ 庐州工厂 长动线。**不收货**——保持 approved
    // 在途（po.receive 会把运货单结单），GIS 地图初始即有一条真实路网在途动画（G4b）。
    run("po.create", { supplier: "吴淞冶金", lines: [{ materialCode: "A", qty: 60 }] });
    run("po.audit", { id: "PO-0002", pass: true });
    // G4b 特调：PO-0002 运货单 departedAt 改挂真实时钟（5 分钟前）——否则挂在虚拟时钟（一个月前）会被
    // 登录补偿推进瞬间送到终点。真实 -5min × 倍率 10 = 50 分钟模拟 ≈ 50km，登录即见在途中途。
    const po2Shipment = db.shipments.find((s) => s.poId === "PO-0002");
    if (po2Shipment) {
      const departed = deps.realNow() - 5 * 60 * 1000;
      po2Shipment.departedAt = departed;
      po2Shipment.updatedAt = departed;
    }
    run("mo.create", { productCode: "AA", qty: 10 });
    run("mo.audit", { id: "MO-0001", pass: true });
    run("mo.release", { id: "MO-0001" });
    run("wo.create", { productionOrderId: "MO-0001", qty: 10 });
    run("wo.pick", { id: "WO-0001" });
    run("wo.start", { id: "WO-0001" });
    run("wo.report", { id: "WO-0001", qualified: 10, defective: 0 });
    run("so.create", { customer: "南方电子", lines: [{ productCode: "AA", qty: 6 }] });
    run("so.audit", { id: "SO-0001", pass: true });
    run("so.ship", { id: "SO-0001", productCode: "AA", qty: 6 });
    run("eco.create", {
      productCode: "AB",
      newLines: [{ materialCode: "A", qty: 2 }, { materialCode: "B", qty: 1 }],
      reason: "AB 产品工艺升级，A 用量提升",
    });
    run("eco.submit", { id: "ECO-0001" });
    run("eco.approve", { id: "ECO-0001" });
    run("eco.release", { id: "ECO-0001" });
    run("mo.create", { productCode: "AB", qty: 2 });
    run("mo.audit", { id: "MO-0002", pass: true });
    run("mo.release", { id: "MO-0002" });
    run("wo.create", { productionOrderId: "MO-0002", qty: 2 });
    run("wo.pick", { id: "WO-0002" }); // 按 v2 领料（出库 4A+2B）——L3 演示
    run("wo.start", { id: "WO-0002" });
    run("wo.report", { id: "WO-0002", qualified: 2, defective: 0 });
    deps.setClock(null); // 生成结束恢复真时钟
  }

  /** 登录成功后调用：三态检查 + 按需生成（同步，生成结束才返回登录成功） */
  function ensureDemoData(user: SessionUser): void {
    try {
      const db = deps.getDb();
      const latest = latestDocTime(db);
      const nowMs = deps.now();
      if (latest !== null && latest >= nowMs - MONTH_MS) return; // ③ 月内：跳过
      if (latest !== null) Object.assign(db, buildSeedDb()); // ② 过旧：清除后重新生成
      // ① 无数据：直接生成
      generate({ user }, deps.random);
    } catch (e) {
      console.error("[demo] 演示数据生成失败（登录不受影响）", e);
      deps.setClock(null); // 确保时钟复位
    }
  }

  return { ensureDemoData };
}
