// 存储适配烟测（架构文档 §5）：内存实现 roundtrip、双 key 隔离、空 key 自动种子、损坏自愈（非 500）。
import { afterEach, describe, expect, it, vi } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { createMemoryStorage, STORAGE_KEYS, type StorageAdapter } from "@/modules/Admin/modules/Server/core/data/storage";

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
    expect(db.version).toBe(1);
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
