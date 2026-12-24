// Admin/stub —— 客户端桩，纯连接层（架构文档 §2 规则⑤ / C15）。
// 定位 = 真实项目的传输层（HTTP client + 加密通道）：只提供
//   ① 通用加密请求 request(method, args)——动态密钥握手、信封加解密、401 透明重握手重放一次；
//   ② 会话存储透传 session.read()/clear()——会话凭证由服务端签发落盘，客户端经此通道读取
//     （core 实例仅在 stub，此透传是客户端读会话的唯一合法路径）。
// 业务语义封装（login/smsSend/queryList 等）归客户端各模块 apis 层；客户端状态（uuid/会话判定/表单态）
// 归模块 controller/model（MVC）——真实项目中 stub 相当于不存在，故此处不得出现任何业务逻辑。
// 算法引用遵循 §2 规则③：直接 import core/security 单文件——加密文件只维护一份。
// re-export ERROR_MESSAGES/STATUS_MESSAGES：模拟"前后端共用的错误码对照文件"（controller/error-codes 经此桥接）。

import {
  createCore,
  type BusinessResult,
  type Core,
  type RoadNetPayload,
  type SessionPayload,
  type TransportMethod,
} from "../modules/Server/core";
import { aesGcmAlgorithm } from "../modules/Server/core/security/algorithm";
import {
  ERROR_CODE,
  ERROR_MESSAGES,
  STATUS_MESSAGES,
  type BusinessErrorCode,
} from "../modules/Server/core/domain/error-codes";

export { ERROR_MESSAGES, STATUS_MESSAGES, type BusinessErrorCode };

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
  /** 通用加密请求（含 401 透明重握手重放一次；仍失败抛 StubTransportError 防死循环） */
  request<T>(method: TransportMethod, args?: unknown): Promise<BusinessResult<T>>;
  /** 会话存储透传：read = 登录凭证 { token, user }（无/损坏返回 null）；clear = 登出清理 */
  session: {
    read(): SessionPayload | null;
    clear(): void;
  };
  /** 路网数据注入透传（d9 G4b）：Admin 顶层加载 public/gis/roads.json 后调用一次，
   *  此后 po.audit 生成的运货单路线走公路网最短路（未注入 = 直线×1.2 兜底）。 */
  setRoadNet(payload: RoadNetPayload): void;
}

export interface StubTransportDeps {
  /** 波动随机源（默认 Math.random；测试注入确定性序列） */
  random?: () => number;
  /** 延迟执行（默认 setTimeout；测试注入即时 resolve 实现零延迟） */
  delay?: (ms: number) => Promise<void>;
}

/** 网络波动参数（v1.2-r7）：基础延迟 200~500ms；5% 概率叠加 800~1000ms 高延迟尖峰 */
const JITTER_MIN_MS = 200;
const JITTER_RANGE_MS = 300;
const SPIKE_CHANCE = 0.05;
const SPIKE_MIN_MS = 800;
const SPIKE_RANGE_MS = 200;

export function createTransportStub(core: Core = createCore(), deps: StubTransportDeps = {}): TransportStub {
  const random = deps.random ?? Math.random;
  const delay = deps.delay ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  let current: HandshakeKey | null = null;

  async function request<T>(method: TransportMethod, args?: unknown): Promise<BusinessResult<T>> {
    // 网络波动模拟（连接层职责，C15）：先等基础抖动，5% 概率叠加高延迟尖峰
    let wait = JITTER_MIN_MS + random() * JITTER_RANGE_MS;
    if (random() < SPIKE_CHANCE) wait += SPIKE_MIN_MS + random() * SPIKE_RANGE_MS;
    await delay(Math.round(wait));

    let lastError: StubTransportError | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!current) current = await core.exchange.handshake();
      const token = core.session.read()?.token; // 会话凭证注入（无登录态则为 undefined）
      const payload = await aesGcmAlgorithm.encrypt(JSON.stringify({ method, args, token }), {
        material: current.material,
      });
      const response = await core.exchange.send({ keyId: current.keyId, payload });
      if (response.status === 200) {
        const result = JSON.parse(await aesGcmAlgorithm.decrypt(response.payload, {
          material: current.material,
        })) as BusinessResult<T>;
        // 会话失效出口拦截（A10）：服务端判定 1001（token 吊销/过期/无登录态）→ 清本地凭证并广播 stub:unauthorized，
        // 装配层（main.ts）监听后统一回登录页。此前 controller 只写错误文案不跳转——会话被吊销（如超管改密）后
        // 用户停留业务页无任何反馈（守卫只在导航时检查 HasSession，凭证仍在则判为已登录）。
        // 1001 不区分"无登录态/越权"（码合一）：UI 的 v-perm 已按权限隐藏按钮，越权在正常操作流不可达，一律按会话失效处理。
        if (result.code === ERROR_CODE.FORBIDDEN) {
          core.session.clear();
          if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("stub:unauthorized"));
        }
        return result;
      }
      current = null; // 密钥失效/服务端异常：重建密钥后重放一次（重放安全：失败发生在 dispatch 前）
      lastError = new StubTransportError(response.status);
    }
    throw lastError!;
  }

  return {
    request,
    session: {
      read: () => core.session.read(),
      clear: () => core.session.clear(),
    },
    setRoadNet: (payload) => core.setRoadNet(payload),
  };
}

/** 全应用单例：客户端唯一的"网络出口"（ESLint 边界规则的豁免锚点） */
export const transportStub = createTransportStub();
