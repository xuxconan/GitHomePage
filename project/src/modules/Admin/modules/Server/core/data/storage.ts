// 存储适配（依赖注入六项之一，架构文档 §4.4）：默认 localStorage，测试注入内存实现。
// 双 key：业务数据 / 登录会话（领域文档 §2.11）；数据自带 version 字段预留迁移。

export interface StorageAdapter {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export const STORAGE_KEYS = {
  data: "factory-sim:data:v1",
  session: "factory-sim:session:v1",
} as const;

/** 版本号（领域文档 §2.3 FactoryDb.version），当前仅预留、无迁移逻辑 */
export const DB_VERSION = 1;

export const localStorageAdapter: StorageAdapter = {
  get: (key) => window.localStorage.getItem(key),
  set: (key, value) => window.localStorage.setItem(key, value),
  remove: (key) => window.localStorage.removeItem(key),
};

/** 测试/演示用内存实现（不触 DOM，jsdom 之外也可跑） */
export function createMemoryStorage(): StorageAdapter {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => {
      map.set(key, value);
    },
    remove: (key) => {
      map.delete(key);
    },
  };
}
