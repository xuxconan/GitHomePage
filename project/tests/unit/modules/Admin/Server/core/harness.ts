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
  /** 运货单模拟时钟手柄（d9 G4b）：注入的手动 ticker 队列——用例内逐个调用 () => void() 手动走表 */
  ticks: Array<() => void>;
}

export function createTestCore(): TestHarness {
  const storage = createMemoryStorage();
  const clock = createClock();
  const ticks: Array<() => void> = [];
  // ticker 注入手动队列（默认真实 setInterval 会在测试里异步走表破坏确定性）：用例需要时手动触发
  const core = createCore({
    storage,
    random: seqRandom(),
    now: clock.now,
    ticker: { set: (cb) => { ticks.push(cb); return () => {}; } },
  });
  return { core, storage, clock, ticks };
}

/** 种子演示账户（seed.ts，D37）：演示账户密码统一 123456，admin 为 88888888 */
export const SEED_ACCOUNTS = {
  admin: { username: "admin", password: "88888888", phone: "18500000000" }, // 超级管理员（层级 9）
  opsManager: { username: "zhaoliu", password: "123456", phone: "18500000001" }, // 业务经理（层级 3）
  erpAdmin: { username: "sunqi", password: "123456", phone: "18500000002" }, // ERP 管理员（层级 2）
  mesAdmin: { username: "zhouba", password: "123456", phone: "18500000003" }, // MES 管理员（层级 2）
  plmAdmin: { username: "wujiu", password: "123456", phone: "18500000004" }, // PLM 管理员（层级 2）
  workshopSupervisor: { username: "liuyang", password: "123456", phone: "18500000005" }, // 车间主管（层级 1，跨系统）
  erpClerk: { username: "zhangsan", password: "123456", phone: "18500000006" }, // ERP 专员（层级 1，非管理层）
  mesOperator: { username: "lisi", password: "123456", phone: "18500000007" }, // MES 操作员（层级 1）
  plmEngineer: { username: "wangwu", password: "123456", phone: "18500000008" }, // PLM 工程师（层级 1）
  hrAdmin: { username: "hemin", password: "123456", phone: "18500000009" }, // 人事管理员（H1，层级 2，持 HRM 子树）
  hrAssistant: { username: "suxiao", password: "123456", phone: "18500000010" }, // 人事专员（H1 职能基层，可接触系统）
} as const;

export interface CallResult {
  status: 200 | 401 | 500;
  body?: { code: number; data?: unknown };
}

/** per-core token 台架（模拟客户端桩的凭证注入：登录后自动随报文携带） */
const tokens = new WeakMap<Core, string>();

/** 握手 → 加密调用（自动携带登录 token，v1.2-r8）→ 解密应答（模拟客户端桩的完整链路） */
export async function call(core: Core, method: string, args?: unknown): Promise<CallResult> {
  return callAs(core, tokens.get(core), method, args);
}

/** 以指定 token 调用（同一 core 上切换账户身份的用例用）；auth.login 成功时把 token 记为该 core 的默认身份 */
export async function callAs(core: Core, token: string | undefined, method: string, args?: unknown): Promise<CallResult> {
  const { keyId, material } = await core.exchange.handshake();
  const payload = await aesGcmAlgorithm.encrypt(JSON.stringify({ method, args, token }), { material });
  const response = await core.exchange.send({ keyId, payload });
  if (response.status !== 200) return { status: response.status };
  const body = JSON.parse(await aesGcmAlgorithm.decrypt(response.payload, { material })) as {
    code: number;
    data?: { token?: string } | unknown;
  };
  // 登录成功自动记录 token（v1.2-r8：此后 call 自动携带，模拟 stub 凭证注入）
  if (method === "auth.login" && body.code === 0) {
    const { token: issued } = body.data as { token: string };
    tokens.set(core, issued);
  }
  return { status: 200, body };
}

/** 四要素登录（领域文档 D17 v1.5）：短信通道取码+uuid → 账密+手机号+验证码登录，返回 token
 *  （同一手机号 60 秒冷却内再次登录须先推进时钟） */
export async function loginAs(
  core: Core,
  account: { username: string; password: string; phone: string },
): Promise<string> {
  const send = await call(core, "sms.send", { phone: account.phone });
  if (send.status !== 200 || send.body?.code !== 0) throw new Error(`发送验证码失败: ${account.username}`);
  const { smsCode, uuid } = send.body!.data as { smsCode: string; uuid: string };
  const login = await call(core, "auth.login", { ...account, smsCode, uuid });
  if (login.status !== 200 || login.body?.code !== 0) throw new Error(`登录失败: ${account.username}`);
  // 记录 token（登录响应 v1.2-r8：{ token, user }），此后 call 自动携带
  const { token } = login.body!.data as { token: string };
  tokens.set(core, token);
  return token;
}

/** admin 登录（此后 call 自动携带 admin token） */
export async function loginAdmin(core: Core): Promise<void> {
  await loginAs(core, SEED_ACCOUNTS.admin);
}

export function readDataDb(storage: StorageAdapter): Record<string, unknown> {
  return JSON.parse(storage.get(STORAGE_KEYS.data)!) as Record<string, unknown>;
}
