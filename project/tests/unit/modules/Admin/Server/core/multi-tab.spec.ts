// 多标签页跟随（C2 2a）：他页写 localStorage 数据键 → 浏览器 storage 事件 → 本页内存 db 重载。
// 修复前：每标签页各自持有独立内存 db 且写后盲写全量回盘——A 页刚落盘的数据会被 B 页的陈旧内存覆盖（静默丢失）。
// jsdom 不自动派发跨页 storage 事件，用例手动 dispatchEvent 模拟他页写入后的本页感知。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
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
});
