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

/** per-core token 台架（模拟客户端桩的凭证注入：登录后自动随报文携带） */
const tokens = new WeakMap<Core, string>();

/** 握手 → 加密调用（自动携带登录 token，v1.2-r8）→ 解密应答（模拟客户端桩的完整链路） */
export async function call(core: Core, method: string, args?: unknown): Promise<CallResult> {
  const { keyId, material } = await core.exchange.handshake();
  const token = tokens.get(core);
  const payload = await aesGcmAlgorithm.encrypt(JSON.stringify({ method, args, token }), { material });
  const response = await core.exchange.send({ keyId, payload });
  if (response.status !== 200) return { status: response.status };
  const body = JSON.parse(await aesGcmAlgorithm.decrypt(response.payload, { material })) as {
    code: number;
    data?: { token?: string } | unknown;
  };
  // 登录成功自动记录 token（v1.2-r8：此后 call 自动携带，模拟 stub 凭证注入）
  if (method === "auth.login" && body.code === 0) {
    const { token } = body.data as { token: string };
    tokens.set(core, token);
  }
  return { status: 200, body };
}

/** 四要素登录（领域文档 D17 v1.5）：短信通道取码+uuid → 账密+手机号+验证码登录 */
export async function loginAdmin(core: Core): Promise<void> {
  const send = await call(core, "sms.send", { phone: "18500000000" });
  if (send.status !== 200 || send.body?.code !== 0) throw new Error("发送验证码失败");
  const { smsCode, uuid } = send.body!.data as { smsCode: string; uuid: string };
  const login = await call(core, "auth.login", {
    username: "admin",
    password: "88888888",
    phone: "18500000000",
    smsCode,
    uuid,
  });
  if (login.status !== 200 || login.body?.code !== 0) throw new Error("admin 登录失败");
  // 记录 token（登录响应 v1.2-r8：{ token, user }），此后 call 自动携带
  const { token } = login.body!.data as { token: string };
  tokens.set(core, token);
}

/** 主动清除 harness 持有的 token（登出/失效场景用） */
export function forgetToken(core: Core): void {
  tokens.delete(core);
}

export function readDataDb(storage: StorageAdapter): Record<string, unknown> {
  return JSON.parse(storage.get(STORAGE_KEYS.data)!) as Record<string, unknown>;
}
