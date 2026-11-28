// 业务错误码与提示词——单一文件（C14），前后端共用：
// 服务端只回错误码，前端读本文件的提示词显示。0 = 业务成功，错误码自 1001 起算。
// 与网络状态码（200/401/500）分层，语义见架构文档 §4.7。

export const ERROR_CODE = {
  OK: 0,
  FORBIDDEN: 1001, // 纵向/横向越权、无登录态（I13）
  INVALID_TRANSITION: 1002, // 状态机白名单未命中（I3/I12）
  GUARD_FAILED: 1003, // 业务守卫不满足（库存不足、配额超限等）
  NOT_FOUND: 1004, // 目标单据/实体不存在
  VALIDATION: 1005, // 参数校验失败（含手机号未绑定、未知方法兜底）
  SMS_COOLDOWN: 1006, // 验证码发送冷却中（60s）
  SMS_INVALID: 1007, // 验证码错误/过期/已消费/尝试超限
  INVALID_KEY: 1008, // 传输密钥无效——实际以明文 401 信封返回（§4.5），不经业务码通道
  AUTH_FAILED: 1009, // 登录失败（统一文案防枚举）
} as const;

export type ErrorCodeValue = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];
/** 业务错误码（不含成功码 0） */
export type BusinessErrorCode = Exclude<ErrorCodeValue, (typeof ERROR_CODE)["OK"]>;

/** 提示词表：错误码 → 中文提示词（前端直接展示，服务端不回提示词）——提示词只在此一处（C14） */
export const ERROR_MESSAGES: Readonly<Record<ErrorCodeValue, string>> = {
  [ERROR_CODE.OK]: "操作成功",
  [ERROR_CODE.FORBIDDEN]: "登录已失效或无权限",
  [ERROR_CODE.INVALID_TRANSITION]: "当前状态不允许该操作",
  [ERROR_CODE.GUARD_FAILED]: "业务规则校验未通过",
  [ERROR_CODE.NOT_FOUND]: "目标单据或数据不存在",
  [ERROR_CODE.VALIDATION]: "输入信息有误，请检查后重试",
  [ERROR_CODE.SMS_COOLDOWN]: "验证码发送过于频繁，请稍后再试",
  [ERROR_CODE.SMS_INVALID]: "验证码错误或已失效",
  [ERROR_CODE.INVALID_KEY]: "安全连接已失效",
  [ERROR_CODE.AUTH_FAILED]: "账号、密码或手机号不匹配",
};

/** 网络状态层提示词（基础设施级，正常不可见；语义见架构文档 §4.7） */
export const STATUS_MESSAGES: Readonly<Record<number, string>> = {
  401: "安全连接已失效，正在重新建立……",
  500: "模拟服务端未知错误，请尝试重置演示数据",
};

/**
 * 领域错误：core 内部用异常做短路控制流，总线统一捕获转 BusinessResult（C1 的内部实现）。
 * 用户提示词自动取自 ERROR_MESSAGES[code]（C14 v1.2-r5：服务端禁止提示词字符串字面量）；
 * `detail` 是动态调试上下文（英文，日志/单测用），不出服务端边界。
 */
export class DomainError extends Error {
  readonly code: BusinessErrorCode;
  readonly detail: string | undefined;
  readonly refId: string | undefined;

  constructor(code: BusinessErrorCode, detail?: string, refId?: string) {
    super(ERROR_MESSAGES[code]);
    this.name = "DomainError";
    this.code = code;
    this.detail = detail;
    this.refId = refId;
  }
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}

/** 便捷短路：抛领域错误（永不返回）——提示词由错误码决定，成功走 ok() 构造器 */
export function fail(code: BusinessErrorCode, detail?: string, refId?: string): never {
  throw new DomainError(code, detail, refId);
}
