// 业务错误码与提示词——单一文件（C14），前后端共用：
// 服务端只回错误码（提示词自动取自本文件），前端读本文件的提示词显示。
// 0 = 业务成功；错误码四位分段制（v1.6，领域文档 §3.8）：
//   千位 = 业务域（1 通用引擎 / 2 采购 / 3 销售 / 4 生产 / 5 工单 / 6 变更 / 7 设备 / 8 认证会话 / 9 短信），
//   段内自 001 递增，每域至多 999 个；新业务错误必须创建新码，禁止复用他码。
// 与网络状态码（200/401/500）分层，语义见架构文档 §4.7。

export const ERROR_CODE = {
  // ── 1xxx 通用引擎（横切）──
  OK: 0,
  FORBIDDEN: 1001, // 纵向/横向越权、无登录态（I13）
  INVALID_TRANSITION: 1002, // 状态机白名单未命中（I3/I12）
  GUARD_FAILED: 1003, // 业务守卫不满足（库存不足、配额超限等，细节走 detail）
  NOT_FOUND: 1004, // 目标单据/实体不存在
  VALIDATION: 1005, // 通用参数校验兜底
  UNKNOWN_COMMAND: 1006, // 未登记命令（防御性兜底，正常不可达）
  NOT_IMPLEMENTED: 1007, // 命令已登记未实现（引擎行为阶段交付前）
  INVALID_KEY: 1008, // 传输密钥无效——实际以明文 401 信封返回（§4.5），不经业务码通道
  // ── 2xxx 采购 ──
  PO_SUPPLIER_REQUIRED: 2001, // 供应商必填
  PO_LINES_EMPTY: 2002, // 采购单至少一行明细
  PO_LINE_INVALID: 2003, // 采购行必须包含物料编码与正数量
  PO_MATERIAL_NOT_FOUND: 2004, // 采购物料不存在
  PO_MATERIAL_NOT_RAW: 2005, // 采购单仅支持原材料
  // ── 3xxx 销售 / 4xxx 生产 / 5xxx 工单 / 6xxx 变更 / 7xxx 设备（预留）──
  // ── 3xxx 销售 / 4xxx 生产 / 5xxx 工单 / 6xxx 变更 / 7xxx 设备（预留）──
  // ── 8xxx 认证与会话 ──
  AUTH_FAILED: 8001, // 登录信息不匹配（账号/密码/手机号，统一文案防枚举）
  LOGIN_FIELDS_INCOMPLETE: 8002, // 登录四要素字段不完整（服务端兜底）
  PHONE_FORMAT_INVALID: 8003, // 手机号格式不正确（服务端兜底）
  NO_SESSION: 8004, // 免权限点但需登录态的方法无会话（query.list 等）
  UNKNOWN_RESOURCE: 8005, // query.list 未知资源名
  // ── 9xxx 短信 ──
  SMS_COOLDOWN: 9001, // 验证码发送冷却中（60s）
  SMS_INVALID: 9002, // 验证码错误/过期/已消费/尝试超限/uuid 不匹配
  PHONE_NOT_BOUND: 9003, // 手机号未绑定账户（真实系统应静默防枚举，demo 明确报错）
  PHONE_REQUIRED: 9004, // sms.send 缺手机号参数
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
  [ERROR_CODE.UNKNOWN_COMMAND]: "不支持的请求类型",
  [ERROR_CODE.NOT_IMPLEMENTED]: "功能暂未开放",
  [ERROR_CODE.INVALID_KEY]: "安全连接已失效",
  [ERROR_CODE.PO_SUPPLIER_REQUIRED]: "请填写供应商",
  [ERROR_CODE.PO_LINES_EMPTY]: "采购单至少一行明细",
  [ERROR_CODE.PO_LINE_INVALID]: "采购行数量不合法",
  [ERROR_CODE.PO_MATERIAL_NOT_FOUND]: "采购物料不存在",
  [ERROR_CODE.PO_MATERIAL_NOT_RAW]: "采购单仅支持原材料",
  [ERROR_CODE.AUTH_FAILED]: "账号、密码或手机号不匹配",
  [ERROR_CODE.LOGIN_FIELDS_INCOMPLETE]: "请完整输入账号、密码、手机号和验证码",
  [ERROR_CODE.PHONE_FORMAT_INVALID]: "手机号格式不正确",
  [ERROR_CODE.NO_SESSION]: "请先登录",
  [ERROR_CODE.UNKNOWN_RESOURCE]: "不支持的查询类型",
  [ERROR_CODE.SMS_COOLDOWN]: "验证码发送过于频繁，请稍后再试",
  [ERROR_CODE.SMS_INVALID]: "验证码错误或已失效",
  [ERROR_CODE.PHONE_NOT_BOUND]: "手机号未绑定账户",
  [ERROR_CODE.PHONE_REQUIRED]: "请输入手机号",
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
