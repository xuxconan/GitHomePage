// 传输层（架构文档 §4.5/§4.7）：动态密钥握手 + 信封加解密路由 + 网络状态映射。
// 401：密钥不识别/过期/解密失败（密文篡改）→ 明文信封，客户端桩重握手并重放一次（重放安全：
// 失败发生在 dispatch 之前，服务端零副作用；重放仍 401 则原样返回错误防死循环）。
// 500：基础设施级未知错误 → 回滚到最近持久化态（丢弃可能的半变更）。
import { ERROR_CODE, fail, isDomainError } from "../domain/error-codes";
import { COMMAND_PERMISSION } from "../domain/permissions";
import { ok, type BusinessResult, type Envelope, type ExchangeResponse, type TransportMethod } from "../dtos";
import { STORAGE_KEYS, type StorageAdapter } from "../data/storage";
import type { CryptoAlgorithm } from "../security/algorithm";
import type { FactoryDb, SessionUser } from "../domain/types";
import type { createAuthController } from "../controllers/auth.controller";
import type { createEngineService } from "./engine.service";
import type { createQueryService } from "./query.service";
import type { createSmsService } from "./sms.service";

const KEY_TTL_MS = 30 * 60_000;

export function createTransportService(deps: {
  getDb: () => FactoryDb;
  persistDb: () => void;
  reloadDb: () => void;
  storage: StorageAdapter;
  algorithm: CryptoAlgorithm;
  random: () => number;
  now: () => number;
  engine: ReturnType<typeof createEngineService>;
  auth: ReturnType<typeof createAuthController>;
  sms: ReturnType<typeof createSmsService>;
  query: ReturnType<typeof createQueryService>;
}) {
  const keys = new Map<string, { material: string; expiresAt: number }>();
  let keySeq = 0;

  /** 唯一明文端点（类比 TLS 握手）：动态密钥发放，服务端内存持有 TTL 30 分钟、不落盘 */
  async function handshake(): Promise<{ keyId: string; material: string }> {
    keySeq += 1;
    const keyId = `TK-${String(keySeq).padStart(4, "0")}`;
    const key = await deps.algorithm.generateKey(deps.random);
    keys.set(keyId, { material: key.material, expiresAt: deps.now() + KEY_TTL_MS });
    return { keyId, material: key.material };
  }

  function readSession(): SessionUser | undefined {
    const raw = deps.storage.get(STORAGE_KEYS.session);
    if (raw === null) return undefined;
    try {
      return JSON.parse(raw) as SessionUser;
    } catch {
      return undefined; // 会话损坏视为未登录
    }
  }

  /** 按方法路由（三级清单 §4.7）：①免登录 ②免权限点需登录态 ③业务命令全查 */
  async function route(method: TransportMethod, args: unknown): Promise<BusinessResult<unknown>> {
    switch (method) {
      case "auth.login": {
        const result = await deps.auth.login(args as {
          username?: unknown;
          password?: unknown;
          phone?: unknown;
          smsCode?: unknown;
          uuid?: unknown;
        });
        // 登录成功即持久化：demo ensure（C1）可能已改写数据，须随登录落盘
        if (result.code === ERROR_CODE.OK) deps.persistDb();
        return result;
      }
      case "auth.logout":
        return deps.auth.logout();
      case "auth.currentUser":
        return deps.auth.currentUser();
      case "sms.send": {
        const phone = (args as { phone?: unknown } | undefined)?.phone;
        if (typeof phone !== "string" || phone === "") fail(ERROR_CODE.PHONE_REQUIRED);
        return ok(deps.sms.send(deps.getDb(), phone));
      }
      case "query.list": {
        const user = readSession();
        if (!user) fail(ERROR_CODE.NO_SESSION); // 免权限点但需登录态
        return deps.query.list(deps.getDb(), user, args as { resource?: unknown });
      }
      default: {
        const user = readSession();
        return deps.engine.dispatch(deps.getDb(), user ? { user } : undefined, method, args);
      }
    }
  }

  async function send(envelope: Envelope): Promise<ExchangeResponse> {
    try {
      const key = keys.get(envelope.keyId);
      if (!key || key.expiresAt <= deps.now()) return { status: 401 }; // 密钥不识别/过期
      let plain: string;
      try {
        plain = await deps.algorithm.decrypt(envelope.payload, { material: key.material });
      } catch {
        return { status: 401 }; // 解密失败（密文篡改）与密钥失效同路：明文 401
      }
      let request: { method: TransportMethod; args?: unknown };
      try {
        request = JSON.parse(plain) as { method: TransportMethod; args?: unknown };
      } catch {
        return { status: 401 }; // 报文结构损坏视同传输失败
      }
      let result: BusinessResult<unknown>;
      try {
        result = await route(request.method, request.args);
      } catch (e) {
        if (isDomainError(e)) {
          result = { code: e.code, data: undefined };
        } else {
          throw e; // 基础设施级意外 → 500
        }
      }
      // 业务命令成功才持久化（查询/会话工具不触发写库）
      if (result.code === ERROR_CODE.OK && request.method in COMMAND_PERMISSION) {
        deps.persistDb();
      }
      return {
        status: 200,
        payload: await deps.algorithm.encrypt(JSON.stringify(result), { material: key.material }),
      };
    } catch (e) {
      console.error("[模拟服务端] 未知错误", e);
      deps.reloadDb(); // 丢弃可能的半变更，回到最近持久化态（数据完整性优先）
      return { status: 500 };
    }
  }

  return { handshake, send };
}
