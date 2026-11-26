// 内存 KV：TTL + 惰性过期（架构文档 §4.6，Redis 语义模拟）。
// 承载验证码 / 传输密钥 / 冷却与尝试计数——短命敏感态不入 localStorage，
// 进程重启即失效（与 Redis 重启丢数据同语义）。无时钟系统下"读时判过期"是正统做法。

export interface MemoryKv {
  set(key: string, value: unknown, ttlMs?: number): void;
  /** 惰性过期：命中已过期条目时删除并返回 undefined */
  get(key: string): unknown | undefined;
  delete(key: string): void;
}

interface KvEntry {
  value: unknown;
  expiresAt: number | undefined; // undefined = 不过期
}

export function createMemoryKv(now: () => number): MemoryKv {
  const map = new Map<string, KvEntry>();
  return {
    set(key, value, ttlMs) {
      map.set(key, { value, expiresAt: ttlMs === undefined ? undefined : now() + ttlMs });
    },
    get(key) {
      const entry = map.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt !== undefined && entry.expiresAt <= now()) {
        map.delete(key); // 惰性清理
        return undefined;
      }
      return entry.value;
    },
    delete(key) {
      map.delete(key);
    },
  };
}
