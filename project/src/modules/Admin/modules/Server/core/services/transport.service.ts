// 传输层（架构文档 §4.5/§4.7）：动态密钥握手 + 信封加解密路由 + 网络状态映射。
// 401：密钥不识别/过期/解密失败（密文篡改）→ 明文信封，客户端桩重握手并重放一次（重放安全：
// 失败发生在 dispatch 之前，服务端零副作用；重放仍 401 则原样返回错误防死循环）。
// 500：基础设施级未知错误 → 回滚到最近持久化态（丢弃可能的半变更）。
// 跨标签页写事务（W1）：写命令全程持独占锁执行"取最新 → 执行 → 落盘"，跨标签页串行化——
// 锁的原子性由浏览器 Web Locks API 保证（deps.locks 可注入；不可用降级直通，见 core LockAdapter）。
import { ERROR_CODE, fail, isDomainError } from "../domain/error-codes";
import { COMMAND_PERMISSION, UNAUTHENTICATED_METHODS } from "../domain/permissions";
import { ok, type BusinessResult, type Envelope, type ExchangeResponse, type QueryListArgs, type TransportMethod } from "../dtos";
import { TRANSACTION_LOCK, type LockAdapter } from "../locks";
import type { StorageAdapter } from "../data/storage";
import type { CryptoAlgorithm } from "../security/algorithm";
import type { FactoryDb } from "../domain/types";
import type { createAuthController } from "../controllers/auth.controller";
import type { createEngineService } from "./engine.service";
import type { createQueryService } from "./query.service";
import type { createSmsService } from "./sms.service";

const KEY_TTL_MS = 30 * 60_000;

export function createTransportService(deps: {
  getDb: () => FactoryDb;
  persistDb: () => void;
  reloadDb: () => void;
  /** 仅当他页改写过盘上数据时重载内存（W1：锁内"取最新"的判据版，见 core reloadIfExternalChange） */
  reloadIfExternalChange: () => void;
  storage: StorageAdapter;
  algorithm: CryptoAlgorithm;
  random: () => number;
  now: () => number;
  engine: ReturnType<typeof createEngineService>;
  auth: ReturnType<typeof createAuthController>;
  sms: ReturnType<typeof createSmsService>;
  query: ReturnType<typeof createQueryService>;
  /** 跨标签页写锁（W1）：写命令持独占锁执行事务；测试注入 fake 验证串行化语义 */
  locks: LockAdapter;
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

  /** 按方法路由（三级清单 §4.7）：①免登录 ②免权限点需登录态（token） ③业务命令全查（token + 权限）。
   *  token 先验（v1.2-r8）：非免登录方法一律先校验 token → 会话用户；无效/过期 → 业务码 1001（会话失效） */
  async function route(method: TransportMethod, args: unknown, token: string | undefined): Promise<BusinessResult<unknown>> {
    const unauthenticated = (UNAUTHENTICATED_METHODS as readonly string[]).includes(method);
    const user = unauthenticated ? undefined : deps.auth.verifyToken(token);
    if (!unauthenticated && !user) {
      fail(ERROR_CODE.FORBIDDEN, "session token invalid"); // 1001：登录已失效（UI 清会话回登录页）
    }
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
        return deps.auth.logout(token); // 服务端吊销 token + 清理会话存储
      case "auth.currentUser":
        return ok(user!); // token 校验已通过（v1.2-r8：会话用户由服务端 token 权威给出）
      case "auth.changePassword":
        return deps.auth.changePassword(user!, args); // 自助修改密码（D41）：免权限点、需登录态；改密者与目标恒为本人
      case "auth.menus":
        return deps.auth.menus(token); // 菜单树按登录用户权限过滤（动态路由数据源）
      case "sms.send": {
        const phone = (args as { phone?: unknown } | undefined)?.phone;
        if (typeof phone !== "string" || phone === "") fail(ERROR_CODE.PHONE_REQUIRED);
        return ok(deps.sms.send(deps.getDb(), phone));
      }
      case "query.list":
        return deps.query.list(deps.getDb(), user!, args as QueryListArgs | undefined); // 传输边界：入参来自密文 JSON，契约类型收窄后由 query.service 运行时校验
      case "user.create":
        // 散列前置（D36）：密码经认证控制器散列后才进命令总线（权限、管理范围等校验仍在 dispatch 内）
        return deps.auth.createUser(user!, args);
      case "user.resetPassword":
        return deps.auth.resetPassword(user!, args); // 随机密码的生成、散列与加密在认证控制器，handler 只收散列与密文
      case "user.revealPassword":
        return deps.auth.revealPassword(user!, args); // 解密后置（D39）：命令总线校验并取回密文，认证控制器解密后才返回明文
      default:
        return deps.engine.dispatch(deps.getDb(), { user: user! }, method, args);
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
      let request: { method: TransportMethod; args?: unknown; token?: string };
      try {
        request = JSON.parse(plain) as { method: TransportMethod; args?: unknown; token?: string };
      } catch {
        return { status: 401 }; // 报文结构损坏视同传输失败
      }
      // 写命令判定（与 persistDb 条件严格一致）：业务命令全集 + auth.changePassword（免权限点但改写 users）
      const isWrite = request.method in COMMAND_PERMISSION || request.method === "auth.changePassword";
      let result: BusinessResult<unknown>;
      try {
        if (isWrite) {
          // 跨标签页写事务（W1）：全程持独占锁执行"取最新 → 执行 → 成功才落盘"——
          // 锁内仅在他页改写过盘上数据时重载（无条件 reload 会冲掉本页内存领先态：ticker 节流的运货单进度）；
          // 锁由浏览器保证跨标签页互斥，本页其他写命令与他页写命令在此串行。
          result = await deps.locks.write(TRANSACTION_LOCK, async () => {
            deps.reloadIfExternalChange();
            const r = await route(request.method, request.args, request.token);
            if (r.code === ERROR_CODE.OK) deps.persistDb(); // 业务命令成功才持久化（查询/会话工具不触发写库）
            return r;
          });
        } else {
          result = await route(request.method, request.args, request.token); // 查询不锁：读到的是最近一致快照
        }
      } catch (e) {
        if (isDomainError(e)) {
          result = { code: e.code, data: e.data }; // 业务失败的补充数据（v2.8/D42，如 9001 冷却剩余秒）随响应出边界
        } else {
          throw e; // 基础设施级意外 → 500（锁随异常释放，外层回滚 reloadDb）
        }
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
