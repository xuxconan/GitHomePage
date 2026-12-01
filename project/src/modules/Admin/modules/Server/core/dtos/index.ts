// 对外 DTO 全集（架构文档 §3）：core 唯一出口 index.ts 会转出口需要的类型。
// 只含类型与两个极简构造器——业务逻辑一律不落在本层。
import type { BusinessErrorCode } from "../domain/error-codes";
import type { SessionUser } from "../domain/types";

export type { SessionUser } from "../domain/types";
export type { BusinessErrorCode } from "../domain/error-codes";

/** 操作者上下文（领域文档 §3.8）：登录后由会话快照构造，用户命令必带 */
export interface CommandContext {
  user: SessionUser;
}

/**
 * 业务命令类型：与权限点一一对应（COMMAND_PERMISSION 以 satisfies 锁定，漏配编译报错）。
 * auth.* / sms.send / query.list 免权限点，走 TransportMethod 但不入本联合（架构文档 §4.7 分级）。
 */
export type CommandType =
  | "po.create" | "po.update" | "po.audit" | "po.delete" | "po.receive" | "po.archive"
  | "so.create" | "so.update" | "so.audit" | "so.delete" | "so.ship" | "so.archive"
  | "mo.create" | "mo.update" | "mo.audit" | "mo.delete" | "mo.release" | "mo.cancel" | "mo.archive"
  | "wo.create" | "wo.pick" | "wo.start" | "wo.report" | "wo.cancel"
  | "eco.create" | "eco.submit" | "eco.approve" | "eco.reject" | "eco.release" | "eco.cancel"
  | "eq.maintain" | "eq.resume"
  | "sys.reset";

/** 传输层方法：业务命令 + 免权限命令（三级清单见架构文档 §4.7） */
export type TransportMethod =
  | CommandType
  | "auth.login"
  | "auth.logout"
  | "auth.menus"
  | "auth.currentUser"
  | "sms.send"
  | "query.list";

/** 统一业务返回（C1）：不用异常做控制流。0 = 成功；错误自 1001 起算，只回码不回提示词 */
export interface BusinessOk<T> {
  code: 0;
  data: T;
}
export interface BusinessErr {
  code: BusinessErrorCode;
  data?: undefined;
}
export type BusinessResult<T = unknown> = BusinessOk<T> | BusinessErr;

export const ok = <T>(data: T): BusinessOk<T> => ({ code: 0, data });
export const err = (code: BusinessErrorCode): BusinessErr => ({ code, data: undefined });

/** 请求信封：payload = 注入算法对 JSON 报文的加密输出（§4.5） */
export interface Envelope {
  keyId: string;
  payload: string;
}

/** 响应信封：200 携带加密业务结果；401/500 为明文、无 payload（客户端桩据 401 透明重握手） */
export type ExchangeResponse =
  | { status: 200; payload: string }
  | { status: 401 }
  | { status: 500 };

/** sms.send 成功数据：验证码与绑定 uuid 一并回显（模拟短信通道，界面须标注"模拟发送"） */
export interface SmsSendData {
  smsCode: string;
  uuid: string;
  expiresAt: number;
  cooldownSeconds: number;
  simulated: true;
}

/** query.list 入参：资源名 ∈ QUERY_RESOURCES（见 query.service） */
export interface QueryListArgs {
  resource: string;
  /** 服务端排序（D24，v1.9）：field 白名单 createdAt/approvedAt，order asc/desc；缺省不排序 */
  sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" };
}
