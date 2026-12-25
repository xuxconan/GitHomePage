// 存储适配烟测（架构文档 §5）：内存实现 roundtrip、双 key 隔离、空 key 自动种子、损坏自愈（非 500）。
import { afterEach, describe, expect, it, vi } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { createMemoryStorage, DB_VERSION, STORAGE_KEYS, type StorageAdapter } from "@/modules/Admin/modules/Server/core/data/storage";

describe("storage 存储适配", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("内存实现 roundtrip 与删除", () => {
    const storage = createMemoryStorage();
    expect(storage.get("k")).toBeNull();
    storage.set("k", "v1");
    expect(storage.get("k")).toBe("v1");
    storage.set("k", "v2");
    expect(storage.get("k")).toBe("v2");
    storage.remove("k");
    expect(storage.get("k")).toBeNull();
  });

  it("双 key 隔离：数据与会话互不影响", () => {
    const storage = createMemoryStorage();
    storage.set(STORAGE_KEYS.data, '{"version":1}');
    storage.set(STORAGE_KEYS.session, '{"id":"U-001"}');
    expect(storage.get(STORAGE_KEYS.data)).toBe('{"version":1}');
    expect(storage.get(STORAGE_KEYS.session)).toBe('{"id":"U-001"}');
    storage.remove(STORAGE_KEYS.session);
    expect(storage.get(STORAGE_KEYS.data)).toBe('{"version":1}');
    expect(storage.get(STORAGE_KEYS.session)).toBeNull();
  });

  it("空数据 key：createCore 自动写入种子（领域文档 §6）", () => {
    const storage = createMemoryStorage();
    createCore({ storage });
    const raw = storage.get(STORAGE_KEYS.data);
    expect(raw).not.toBeNull();
    const db = JSON.parse(raw!) as { version: number; materials: unknown[] };
    expect(db.version).toBe(DB_VERSION); // 跟随常量（v9 = H1 部门/职位/雇员形状）
    expect(db.materials).toHaveLength(5);
    expect(storage.get(STORAGE_KEYS.session)).toBeNull(); // 会话独立，不随种子写入
  });

  it("数据损坏：告警后重建种子自愈（非 500，架构文档 §4.7 精确化②）", () => {
    const storage = createMemoryStorage();
    storage.set(STORAGE_KEYS.data, "{corrupted!!");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createCore({ storage });
    expect(warn).toHaveBeenCalled();
    const db = JSON.parse(storage.get(STORAGE_KEYS.data)!) as { materials: unknown[] };
    expect(db.materials).toHaveLength(5); // 已自愈重建
  });

  it("版本不等于当前版本：告警后重建种子（D38，不写迁移）", () => {
    const storage = createMemoryStorage();
    storage.set(STORAGE_KEYS.data, JSON.stringify({ ...buildSeedDb(), version: 1 })); // 旧版本形状
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createCore({ storage });
    expect(warn).toHaveBeenCalled();
    const db = JSON.parse(storage.get(STORAGE_KEYS.data)!) as { version: number; users: unknown[] };
    expect(db.version).toBe(DB_VERSION);
    expect(db.users).toHaveLength(11); // 已重建为当前版本的种子（H1 起 11 账户）
  });

  it("形状非法（版本合法但缺关键集合）：告警后重建种子自愈（A16 全集校验——缺 shipments 此前每秒抛错、缺 seq 单号 NaN）", () => {
    const storage = createMemoryStorage();
    storage.set(STORAGE_KEYS.data, JSON.stringify({ version: DB_VERSION })); // 版本对但只有 version 一项
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createCore({ storage });
    expect(warn).toHaveBeenCalled();
    const db = JSON.parse(storage.get(STORAGE_KEYS.data)!) as { shipments: unknown[]; seq: { po: number }; users: unknown[] };
    expect(db.shipments).toEqual([]); // shipments 为合法数组（修复前 undefined → advanceShipments 迭代抛错）
    expect(db.seq.po).toBe(0); // seq 完整（修复前 undefined → PO-NaN）
    expect(db.users).toHaveLength(11); // 已重建为完整种子（H1 起 11 账户）
  });

  it("localStorage 默认适配器可用（jsdom）", () => {
    const adapter: StorageAdapter = {
      get: (k) => window.localStorage.getItem(k),
      set: (k, v) => window.localStorage.setItem(k, v),
      remove: (k) => window.localStorage.removeItem(k),
    };
    adapter.set("k", "v");
    expect(window.localStorage.getItem("k")).toBe("v");
    adapter.remove("k");
    expect(window.localStorage.getItem("k")).toBeNull();
  });
});
