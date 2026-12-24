// 多标签页跟随与跨标签页写事务（C2 2a + W1）：他页写 localStorage → storage 事件 reloadDb（C2 兜底）；
// 写命令持锁执行"检测他页改写 → 取最新 → 执行 → 落盘"事务（W1，锁为 Web Locks 适配器，jsdom 降级直通但事务逻辑照跑）。
// 修复前：每标签页各自持有独立内存 db 且写后盲写全量回盘——A 页刚落盘的数据会被 B 页的陈旧内存覆盖（静默丢失）。
// jsdom 不自动派发跨页 storage 事件，用例手动 dispatchEvent 模拟他页写入后的本页感知。
import { describe, expect, it } from "vitest";

import { createCore, type LockAdapter } from "@/modules/Admin/modules/Server/core";
import { createMemoryStorage, STORAGE_KEYS, type StorageAdapter } from "@/modules/Admin/modules/Server/core/data/storage";

import { call, createTestCore, loginAdmin, readDataDb } from "./harness";

/** 手织最小 PO 形状（query.list 直接返回整行不校验形状，仅 id/supplier 用于断言） */
function plantForeignPo(h: ReturnType<typeof createTestCore>): void {
  const db = readDataDb(h.storage); // Record<string, unknown>：只改写不重建，形状由 storage 现状保证
  const orders = db.purchaseOrders as Array<Record<string, unknown>>;
  orders.push({ id: "PO-9999", supplier: "他页写入", status: "pending" });
  h.storage.set(STORAGE_KEYS.data, JSON.stringify(db));
}

describe("多标签页跟随（C2 2a：storage 事件 → reloadDb）", () => {
  it("他页写入数据键并派发 storage 事件 → 本页内存重载，查询可见他页数据（修复前盲写会覆盖）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core); // 登录 + 命令落盘，本页内存与 storage 一致

    plantForeignPo(h); // 模拟他页建单落盘（绕过本页 core 直接改 storage）
    const before = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect((before.body!.data as { id: string }[]).some((r) => r.id === "PO-9999")).toBe(false); // 未感知前不可见

    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.data })); // 他页写入触发本页事件

    const after = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect(after.body?.code).toBe(0);
    expect((after.body!.data as { id: string }[]).some((r) => r.id === "PO-9999")).toBe(true); // 重载后可见
  });

  it("无关 key 的事件不触发重载（key 过滤）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);

    plantForeignPo(h); // 他页已写入，但事件 key 无关
    window.dispatchEvent(new StorageEvent("storage", { key: "unrelated-key" }));

    const list = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect((list.body!.data as { id: string }[]).some((r) => r.id === "PO-9999")).toBe(false); // 内存未重载
  });

  it("他页清除数据键（newValue=null）→ 事件后本页内存回种子（与启动自愈同语义）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    plantForeignPo(h);

    h.storage.remove(STORAGE_KEYS.data); // 模拟他页清空（如清 localStorage）
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.data, newValue: null }));

    const list = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect(list.body?.code).toBe(0);
    expect((list.body!.data as { id: string }[]).some((r) => r.id === "PO-9999")).toBe(false); // 回到种子态
  });

  it("真实双 core 同 storage：他页命令落盘 → 本页收事件后重查可见（端到端盲写覆盖复现场景回归）", async () => {
    const storage: StorageAdapter = createMemoryStorage();
    const manualTicker = { set: () => () => {} };
    const pageA = createCore({ storage, random: () => 0.5, now: () => 1_700_000_000_000, ticker: manualTicker });
    const pageB = createCore({ storage, random: () => 0.5, now: () => 1_700_000_000_000, ticker: manualTicker });
    const { loginAs, SEED_ACCOUNTS } = await import("./harness");
    await loginAs(pageA, SEED_ACCOUNTS.admin);
    await loginAs(pageB, SEED_ACCOUNTS.admin);

    // A 页建采购单落盘（修复前：B 页后续任一成功命令会把 A 的单静默删除）
    const created = await call(pageA, "po.create", {
      supplier: "华东原料",
      lines: [{ materialCode: "A", qty: 1 }],
    });
    expect(created.body?.code).toBe(0);

    // B 页（陈旧内存）收到 storage 事件后重载，再执行查询可见 A 的单
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.data }));
    const listB = await call(pageB, "query.list", { resource: "purchaseOrders" });
    expect((listB.body!.data as { id: string }[]).some((r) => r.id === "PO-0001")).toBe(true);
  });

  it("写事务锁内取最新（W1 核心）：他页建单后本页写命令发号续接，不再覆盖他页数据", async () => {
    const storage: StorageAdapter = createMemoryStorage();
    const manualTicker = { set: () => () => {} };
    const base = { random: () => 0.5, now: () => 1_700_000_000_000, ticker: manualTicker };
    const pageA = createCore({ storage, ...base });
    const pageB = createCore({ storage, ...base });
    const { loginAs, SEED_ACCOUNTS } = await import("./harness");
    await loginAs(pageA, SEED_ACCOUNTS.admin); // A 登录：demo 生成并立即落盘（W1 连带）
    await loginAs(pageB, SEED_ACCOUNTS.admin); // B 登录：月内有单据 → ③跳过，内存 = loadDb 的 demo 态

    // A 页建单落盘（demo 两张 → 此单 PO-0003）；B 页内存仍停在登录快照（jsdom 无自动 storage 事件）
    const a = await call(pageA, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] });
    expect(a.body?.code).toBe(0);
    expect((a.body!.data as { id: string }).id).toBe("PO-0003");

    // B 页写命令：锁内检测到他页改写（盘上 ≠ B 最近落盘）→ reload 取最新 → 发号续接 PO-0004
    // （修复前：B 陈旧 seq 再发 PO-0001 落盘，A 的 PO-0003 与 demo 单据被整体覆盖删除）
    const b = await call(pageB, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] });
    expect(b.body?.code).toBe(0);
    expect((b.body!.data as { id: string }).id).toBe("PO-0004");

    // 全库恰四张（demo 两张 + 双页各一张）：他页数据零丢失——从 storage 断言（A 页内存尚未感知 B 的写入）
    const final = readDataDb(storage);
    expect((final.purchaseOrders as { id: string }[]).map((x) => x.id)).toEqual(["PO-0001", "PO-0002", "PO-0003", "PO-0004"]);
  });

  it("fake 锁串行化（W1）：并发写命令经 LockAdapter 排队互斥执行，不交错、发号不重复", async () => {
    // 模拟 Web Locks 排队语义：同锁请求串行进入（真实实现由浏览器保证，fake 用 promise 链复刻）
    const order: string[] = [];
    let tail: Promise<unknown> = Promise.resolve();
    const locks: LockAdapter = {
      write<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
        const run = tail.then(async () => {
          order.push(`enter:${name}`);
          try {
            return await fn();
          } finally {
            order.push(`exit:${name}`);
          }
        });
        tail = run.then(() => undefined, () => undefined);
        return run;
      },
    };
    const storage: StorageAdapter = createMemoryStorage();
    const core = createCore({
      storage,
      random: () => 0.5,
      now: () => 1_700_000_000_000,
      ticker: { set: () => () => {} },
      locks,
    });
    const { loginAs, SEED_ACCOUNTS } = await import("./harness");
    await loginAs(core, SEED_ACCOUNTS.admin);

    // 两笔写命令并发发出：锁内 enter/exit 必须成对串行（并发交错会是 enter/enter/exit/exit）
    const [r1, r2] = await Promise.all([
      call(core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] }),
      call(core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] }),
    ]);
    expect(r1.body?.code).toBe(0);
    expect(r2.body?.code).toBe(0);
    expect(order).toEqual(["enter:factory-sim:data", "exit:factory-sim:data", "enter:factory-sim:data", "exit:factory-sim:data"]);

    // 串行执行下发号唯一且连续（demo 两张 + 并发两笔 = -0001~-0004；发号重复 = 事务交错）
    const list = await call(core, "query.list", { resource: "purchaseOrders" });
    expect((list.body!.data as { id: string }[]).map((x) => x.id)).toEqual(["PO-0001", "PO-0002", "PO-0003", "PO-0004"]);
  });
});
