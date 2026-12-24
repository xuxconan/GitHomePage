// 传输层 500 回滚端到端（B5.10）：注入在持久化管线中抛非 DomainError 的依赖（eviction 可注入面——
// persistDb 序列化后先问 shouldEvict 再写盘）→ send 返回 500 且 reloadDb 被调，内存 db 回到最近持久化态
// （半变更丢弃），服务随后可用。DomainError 不会走到这里（总线内转业务码），只有基础设施级异常触发 500。
import { describe, expect, it, vi } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { createOldestHistoryPolicy, type EvictionPolicy } from "@/modules/Admin/modules/Server/core/data/eviction";
import { createMemoryStorage } from "@/modules/Admin/modules/Server/core/data/storage";
import { call, createClock, loginAdmin, readDataDb, seqRandom } from "./harness";

describe("transport 500 基础设施级异常回滚（B5.10）", () => {
  it("po.audit 持久化时注入依赖抛非 DomainError → send 返回 500；reloadDb 回到最近持久化态（审核半变更丢弃）；服务随后可用", async () => {
    const storage = createMemoryStorage();
    const clock = createClock();
    const ticks: Array<() => void> = [];
    // 毒化策略：默认策略前置一枚"一次性"故障——armed 后首次 shouldEvict 抛普通 Error（非 DomainError）
    const defaultPolicy = createOldestHistoryPolicy();
    let armed = false;
    const poison: EvictionPolicy = {
      name: "poison-persist",
      shouldEvict: (db, approxBytes) => {
        if (armed) {
          armed = false;
          throw new Error("infrastructure failure: persistence pipeline broken"); // 非 DomainError
        }
        return defaultPolicy.shouldEvict(db, approxBytes);
      },
      evict: (db) => defaultPolicy.evict(db),
    };
    const core = createCore({
      storage,
      random: seqRandom(),
      now: clock.now,
      eviction: poison,
      ticker: { set: (cb) => { ticks.push(cb); return () => {}; } },
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {}); // 500 路径的告警不污染测试输出
    try {
      await loginAdmin(core);
      expect((await call(core, "sys.reset", {})).body?.code).toBe(0);
      const created = await call(core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 10 }] });
      const poId = (created.body!.data as { id: string }).id; // 创建成功且已持久化（pending 为最近持久化态）
      expect(created.body?.code).toBe(0);

      // 武装后审核：handler 全部落账（状态/成交价/运货单）→ persistDb 在 shouldEvict 处爆非 DomainError
      // → send 外层 catch：reloadDb 丢弃半变更 + 返回 500
      armed = true;
      const r = await call(core, "po.audit", { id: poId, pass: true });
      expect(r.status).toBe(500);

      const db = readDataDb(storage) as {
        purchaseOrders: { id: string; status: string; reviewedBy: string | null; approvedAt: number | null; lines: { price: number }[] }[];
        shipments: unknown[];
      };
      const po = db.purchaseOrders.find((p) => p.id === poId)!;
      expect(po.status).toBe("pending"); // 回到最近持久化态：审核状态未落
      expect(po.reviewedBy).toBeNull();
      expect(po.approvedAt).toBeNull();
      expect(po.lines[0]!.price).toBe(0); // 成交价随机落账同样被回滚
      expect(db.shipments).toEqual([]); // 随审批生成的运货单一并回滚

      // 自愈可用：解除武装后同一命令重试 → 200/0，恢复正常落盘
      const retry = await call(core, "po.audit", { id: poId, pass: true });
      expect(retry.status).toBe(200);
      expect(retry.body?.code).toBe(0);
      expect((readDataDb(storage).purchaseOrders as { id: string; status: string }[]).find((p) => p.id === poId)!.status)
        .toBe("approved");
    } finally {
      errSpy.mockRestore();
    }
  });
});
