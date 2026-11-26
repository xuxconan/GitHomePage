// 测试台架：确定性随机 / 可控时钟 / 加密信封最小客户端（Phase B stub 的测试替身）。
import { createCore, type Core } from "@/modules/Admin/modules/Server/core";
import {
  createMemoryStorage,
  STORAGE_KEYS,
  type StorageAdapter,
} from "@/modules/Admin/modules/Server/core/data/storage";
import { aesGcmAlgorithm } from "@/modules/Admin/modules/Server/core/security/algorithm";

/** 线性同余确定性随机（可复现序列，验证码/成交价断言用） */
export function seqRandom(seed = 42): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

export interface TestClock {
  now(): number;
  advance(ms: number): void;
}

export function createClock(start = 1_700_000_000_000): TestClock {
  let t = start;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
  };
}

export interface TestHarness {
  core: Core;
  storage: StorageAdapter;
  clock: TestClock;
}

export function createTestCore(): TestHarness {
  const storage = createMemoryStorage();
  const clock = createClock();
  const core = createCore({ storage, random: seqRandom(), now: clock.now });
  return { core, storage, clock };
}

export interface CallResult {
  status: 200 | 401 | 500;
  body?: { code: number; data?: unknown };
}

/** 握手 → 加密调用 → 解密应答（模拟客户端桩的完整链路） */
export async function call(core: Core, method: string, args?: unknown): Promise<CallResult> {
  const { keyId, material } = await core.exchange.handshake();
  const payload = await aesGcmAlgorithm.encrypt(JSON.stringify({ method, args }), { material });
  const response = await core.exchange.send({ keyId, payload });
  if (response.status !== 200) return { status: response.status };
  const body = JSON.parse(await aesGcmAlgorithm.decrypt(response.payload, { material })) as {
    code: number;
    data?: unknown;
  };
  return { status: 200, body };
}

export async function loginAdmin(core: Core): Promise<void> {
  const result = await call(core, "auth.login", { username: "admin", password: "88888888" });
  if (result.status !== 200 || result.body?.code !== 0) throw new Error("admin 登录失败");
}

export function readDataDb(storage: StorageAdapter): Record<string, unknown> {
  return JSON.parse(storage.get(STORAGE_KEYS.data)!) as Record<string, unknown>;
}
