// 审计服务（S1，架构文档 §4.8）：操作日志统一落账——transport 后置勾点的唯一实现处。
// 审计面（三级清单的审计边界）：业务命令全集（COMMAND_PERMISSION 键，含 user.create/resetPassword/
// revealPassword 等经认证控制器前置处理的命令）+ 登录态身份事件（auth.login/logout/changePassword）。
// 不记：query.list 与 sms.send（噪音）；demo 生成不记——demo.service 直调 engine、不经过 transport
// 勾点，月度重建不会灌入合成日志（设计意图，勿"修复"）。
// 记录即落盘：返回值告知 transport 是否落账——失败命令（驳回/越权/校验失败/登录失败）入账后
// 同样持久化，否则日志会随"失败不落盘"语义丢失（transport 落盘条件由"成功"放宽为"成功或已落账"）。
import type { BusinessResult } from "../dtos";
import { COMMAND_PERMISSION } from "../domain/permissions";
import type { FactoryDb, OperationLog, SessionUser } from "../domain/types";

/** 免权限命令中的身份事件（登录/登出/自助改密）——与命令全集共同构成审计面 */
const AUTH_AUDITED = ["auth.login", "auth.logout", "auth.changePassword"] as const;

export function createAuditService(deps: { now: () => number }) {
  /** 目标 id：args.id 优先（目标型命令），缺省取成功结果的 { id }（create 类命令）；无目标空串 */
  function targetIdOf(method: string, args: unknown, result: BusinessResult<unknown>): string {
    const a = (args ?? {}) as { id?: unknown };
    if (typeof a.id === "string" && a.id !== "") return a.id;
    if (result.code !== 0 || method === "auth.login") return ""; // 登录目标=会话本身，不取 data.id（data 是 {token,user}）
    const data = (result as { data?: unknown }).data as { id?: unknown } | undefined;
    return typeof data?.id === "string" ? data.id : "";
  }

  /** 操作者：会话用户优先；登录成功取结果内会话快照（{token,user}）；登录失败/无效 token = 匿名（空串） */
  function operatorOf(method: string, user: SessionUser | undefined, result: BusinessResult<unknown>): SessionUser | undefined {
    if (user) return user;
    if (method === "auth.login" && result.code === 0) {
      return (result.data as { user?: SessionUser }).user;
    }
    return undefined;
  }

  /** transport 后置勾点：命中审计清单才落账；返回是否落账（调用方据此决定是否落盘） */
  function record(
    db: FactoryDb,
    input: { method: string; args: unknown; user: SessionUser | undefined; result: BusinessResult<unknown> },
  ): boolean {
    const audited =
      input.method in COMMAND_PERMISSION || (AUTH_AUDITED as readonly string[]).includes(input.method);
    if (!audited) return false;
    db.seq.log += 1;
    const operator = operatorOf(input.method, input.user, input.result);
    const entry: OperationLog = {
      id: `LOG-${String(db.seq.log).padStart(4, "0")}`,
      at: deps.now(),
      userId: operator?.id ?? "",
      displayName: operator?.displayName ?? "",
      method: input.method,
      targetId: targetIdOf(input.method, input.args, input.result),
      code: input.result.code,
    };
    db.operationLogs.push(entry);
    return true;
  }

  return { record };
}
