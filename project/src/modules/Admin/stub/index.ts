// Admin/stub —— 客户端桩（架构文档 §2 规则④）：全应用唯一持有 core 实例的模块。
// 职责：动态密钥握手与透明重握手（401 → 重握手并重放原请求一次，仍 401 则抛错防死循环）、
// 会话缓存（hasSession 供路由守卫同步判定）、类型化调用面（views/controller 只经此访问服务端）。
// 算法引用遵循 §2 规则③：客户端桩直接 import core/security 单文件——加密文件只维护一份。
import {
  createCore,
  type BusinessResult,
  type CommandType,
  type Core,
  type QueryListArgs,
  type SessionUser,
  type SmsSendData,
  type TransportMethod,
} from "../modules/Server/core";
import { aesGcmAlgorithm } from "../modules/Server/core/security/algorithm";
import { STATUS_MESSAGES } from "../modules/Server/core/domain/error-codes";

export class StubTransportError extends Error {
  readonly status: 401 | 500;

  constructor(status: 401 | 500) {
    super(STATUS_MESSAGES[status] ?? "传输失败");
    this.name = "StubTransportError";
    this.status = status;
  }
}

interface HandshakeKey {
  keyId: string;
  material: string;
}

export interface TransportStub {
  /** 同步会话判定（路由守卫用）；页面刷新后由 refreshSession 从服务端会话存储恢复 */
  hasSession(): boolean;
  refreshSession(): SessionUser | null;
  login(username: string, password: string): Promise<BusinessResult<SessionUser>>;
  loginBySms(phone: string, smsCode: string): Promise<BusinessResult<SessionUser>>;
  logout(): Promise<BusinessResult<null>>;
  currentUser(): Promise<BusinessResult<SessionUser | null>>;
  smsSend(phone: string): Promise<BusinessResult<SmsSendData>>;
  queryList<T = Record<string, unknown>>(resource: QueryListArgs["resource"]): Promise<BusinessResult<T[]>>;
  /** 业务命令统一入口（登录后调用；未登录由服务端 1001 拒绝） */
  command<T = unknown>(method: CommandType, args?: unknown): Promise<BusinessResult<T>>;
}

export function createTransportStub(core: Core = createCore()): TransportStub {
  let current: HandshakeKey | null = null;
  let cachedSession: SessionUser | null = core.session.read(); // 刷新页面后恢复登录态缓存

  /** 加密调用：401 → 清密钥重握手并重放一次（重放安全：失败发生在 dispatch 前，服务端零副作用）；
   *  仍 401/500 → 抛 StubTransportError（提示词来自 STATUS_MESSAGES，UI 直接展示） */
  async function request<T>(method: TransportMethod, args?: unknown): Promise<BusinessResult<T>> {
    let lastError: StubTransportError | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!current) current = await core.exchange.handshake();
      const payload = await aesGcmAlgorithm.encrypt(JSON.stringify({ method, args }), {
        material: current.material,
      });
      const response = await core.exchange.send({ keyId: current.keyId, payload });
      if (response.status === 200) {
        return JSON.parse(await aesGcmAlgorithm.decrypt(response.payload, {
          material: current.material,
        })) as BusinessResult<T>;
      }
      current = null;
      lastError = new StubTransportError(response.status);
    }
    throw lastError!;
  }

  function wrapSessionResult(result: BusinessResult<SessionUser>): BusinessResult<SessionUser> {
    if (result.code === 0) cachedSession = result.data; // 会话缓存随登录更新
    return result;
  }

  return {
    hasSession: () => cachedSession !== null,

    refreshSession() {
      cachedSession = core.session.read();
      return cachedSession;
    },

    async login(username, password) {
      return wrapSessionResult(await request<SessionUser>("auth.login", { username, password }));
    },

    async loginBySms(phone, smsCode) {
      return wrapSessionResult(await request<SessionUser>("auth.loginBySms", { phone, smsCode }));
    },

    /** 登出走服务端路由（auth.logout 清理会话存储），桩同步清缓存 */
    async logout() {
      const result = await request<null>("auth.logout");
      cachedSession = null;
      return result;
    },

    currentUser() {
      return request<SessionUser | null>("auth.currentUser");
    },

    async smsSend(phone) {
      return request<SmsSendData>("sms.send", { phone });
    },

    async queryList<T = Record<string, unknown>>(resource: QueryListArgs["resource"]) {
      return request<T[]>("query.list", { resource } satisfies QueryListArgs);
    },

    async command<T>(method: CommandType, args?: unknown) {
      return request<T>(method, args);
    },
  };
}

/** 全应用单例：views/controller 唯一的服务端访问面（ESLint 边界规则的豁免锚点） */
export const transportStub = createTransportStub();
