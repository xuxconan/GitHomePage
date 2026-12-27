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
import type { FactoryDb, SessionUser } from "../domain/types";
import type { createAuthController } from "../controllers/auth.controller";
import type { createAuditService } from "./audit.service";
import type { createEngineService } from "./engine.service";
import type { createNotificationService } from "./notification.service";
import type { createQueryService } from "./query.service";
import type { createSmsService } from "./sms.service";
import { syncLeaveWorkStatuses } from "./leave.service"; // D11：leave.sync 在岗状态同步（免权限点写方法，不进审计面）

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
  /** 操作日志审计（S1）：route 后置勾点落账，记录即落盘语义见 send 内注释 */
  audit: ReturnType<typeof createAuditService>;
  /** 站内通知（S3）：写命令成功后规则表派生 fanOut（同锁同盘）；notif.* 自助命令路由 */
  notifications: ReturnType<typeof createNotificationService>;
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
   *  会话用户与原始 token 均由 send 前置解析后传入（S1：审计勾点同样需要操作者，避免二次 verify）；
   *  无效/过期 → 业务码 1001（会话失效） */
  async function route(method: TransportMethod, args: unknown, user: SessionUser | undefined, token: string | undefined): Promise<BusinessResult<unknown>> {
    const unauthenticated = (UNAUTHENTICATED_METHODS as readonly string[]).includes(method);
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
      case "notif.markRead":
        return deps.notifications.markRead(deps.getDb(), user!, args); // 标已读（S3）：self-scope，他人通知视同不存在
      case "notif.markAllRead":
        return deps.notifications.markAllRead(deps.getDb(), user!); // 全部已读（S3）：只触自己收件的
      case "leave.sync":
        // D11：按当前时间同步员工在岗状态（on_duty↔leave），免权限点需登录态；返回 nextBoundaryAt 供客户端排定时器
        return ok(syncLeaveWorkStatuses(deps.getDb(), deps.now()));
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
      // 写命令判定（与 persistDb 条件严格一致）：业务命令全集 + auth.changePassword + notif.*（免权限点但改写 notifications）
      const isWrite =
        request.method in COMMAND_PERMISSION ||
        request.method === "auth.changePassword" ||
        request.method === "notif.markRead" ||
        request.method === "notif.markAllRead" ||
        request.method === "leave.sync"; // D11：写方法（W1 锁内落盘）
      // 会话用户统一前置解析（S1）：审计勾点需要操作者，route 不再二次 verify；无效/过期由 route 内守卫拒（1001）
      const unauthenticated = (UNAUTHENTICATED_METHODS as readonly string[]).includes(request.method);
      const user = unauthenticated ? undefined : deps.auth.verifyToken(request.token) ?? undefined;
      let result: BusinessResult<unknown>;
      try {
        // 业务失败转结果下沉到分支内（S1）：route 内业务失败以 DomainError 抛出（fail()），勾点必须拿到
        // 转换后的结果才能"失败也记"（驳回/越权/校验失败/登录失败正是审计价值）；基础设施级意外仍上抛 500
        const runRoute = async (): Promise<BusinessResult<unknown>> => {
          try {
            return await route(request.method, request.args, user, request.token);
          } catch (e) {
            if (isDomainError(e)) return { code: e.code, data: e.data }; // 补充数据（v2.8/D42，如 9001 冷却剩余秒）随响应出边界
            throw e;
          }
        };
        if (isWrite) {
          // 跨标签页写事务（W1）：全程持独占锁执行"取最新 → 执行 → 落盘"——
          // 锁内仅在他页改写过盘上数据时重载（无条件 reload 会冲掉本页内存领先态：ticker 节流的运货单进度）；
          // 锁由浏览器保证跨标签页互斥，本页其他写命令与他页写命令在此串行。
          result = await deps.locks.write(TRANSACTION_LOCK, async () => {
            deps.reloadIfExternalChange();
            const r = await runRoute();
            // S1 审计后置勾点：写命令与审计追加同锁同落盘（原子，零副作用失败命令落盘只多日志行）；
            // 记录即落盘——落盘条件由"成功"放宽为"成功或已落账"
            const logged = deps.audit.record(deps.getDb(), { method: request.method, args: request.args, user, result: r });
            // S3 通知派生：仅成功命令（驳回类通知由规则读落账状态产生——audit(pass=false) 本身是成功命令）；
            // 与审计/命令同锁同盘（原子）。result 一并传入（D10 emp.audit 起：裁决后审批行已删，
            // op/提交人经命令结果 data 转出）
            if (r.code === ERROR_CODE.OK && user) {
              deps.notifications.fanOut(deps.getDb(), { method: request.method, args: request.args, user, result: r });
            }
            if (r.code === ERROR_CODE.OK || logged) deps.persistDb();
            return r;
          });
        } else {
          result = await runRoute(); // 查询不锁：读到的是最近一致快照
          // S1 身份事件审计（登录/登出）：非写路径但改库（追加日志）——记录即落盘；
          // 查询/短信不命中审计清单不落账不落盘。登录成功的 demo 落盘仍由 route 内 persist 承担（C1）。
          if (deps.audit.record(deps.getDb(), { method: request.method, args: request.args, user, result })) {
            deps.persistDb();
          }
        }
      } catch (e) {
        if (isDomainError(e)) {
          result = { code: e.code, data: e.data }; // 兜底（业务失败已在 runRoute 内转换；防御未来未包裹的路径）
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
