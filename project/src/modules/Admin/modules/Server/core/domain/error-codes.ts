// 业务错误码与提示词——单一文件（C14），前后端共用：
// 服务端只回错误码（提示词自动取自本文件），前端读本文件的提示词显示。
// 0 = 业务成功；错误码四位分段制（v1.6，领域文档 §3.8）：
//   千位 = 业务域（1 通用引擎 / 2 采购 / 3 销售 / 4 生产 / 5 工单 / 6 变更 / 7 设备 / 8 认证与权限 / 9 短信），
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
  // ── 2xxx 采购 ──
  PO_SUPPLIER_REQUIRED: 2001, // 供应商必填
  PO_LINES_EMPTY: 2002, // 采购单至少一行明细
  PO_LINE_INVALID: 2003, // 采购行必须包含物料编码与正数量
  PO_MATERIAL_NOT_FOUND: 2004, // 采购物料不存在
  PO_MATERIAL_NOT_RAW: 2005, // 采购单仅支持原材料
  PO_LINE_NOT_FOUND: 2006, // 收货物料不在采购单行内
  PO_RECEIVE_EXCEEDS: 2007, // 收货数量超出该行剩余量
  PO_NOT_DELETABLE: 2008, // 仅待审核/未通过的采购单可删除（已审核只能归档，D22）
  PO_SUPPLIER_NOT_FOUND: 2009, // 供应商不在字典内（供应商改为字典化下拉，2026-12-22：杜绝自由文本与地址快照漂移）
  // ── 3xxx 销售 ──
  SO_PRODUCT_NOT_FOUND: 3001, // 销售物料不存在
  SO_PRODUCT_NOT_FINISHED: 3002, // 销售单仅售成品
  SO_QTY_INVALID: 3003, // 销售行数量必须为正
  SO_SHIP_EXCEEDS: 3004, // 发货数量超出该行剩余量
  SO_SHIP_STOCK_SHORT: 3005, // 发货时成品库存不足
  SO_LINE_NOT_FOUND: 3006, // 发货物料不在销售单行内
  SO_SHIP_QTY_INVALID: 3007, // 发货数量必须为正
  SO_NOT_DELETABLE: 3008, // 仅待审核/未通过的销售单可删除（D22）
  // ── 4xxx 生产 ──
  MO_PRODUCT_NOT_FOUND: 4001, // 生产物料不存在
  MO_PRODUCT_NOT_FINISHED: 4002, // 生产订单仅产成品
  MO_QTY_INVALID: 4003, // 生产数量必须为正
  MO_NO_ACTIVE_BOM: 4004, // 该产品无生效 BOM，不可下达
  MO_HAS_ACTIVE_WO: 4005, // 存在未了结工单，须先逐一取消
  MO_NOT_DELETABLE: 4006, // 仅待审核/未通过的生产订单可删除（D22）
  // ── 5xxx 工单 ──
  WO_QTY_INVALID: 5001, // 工单批量必须为正
  WO_MO_NOT_RELEASED: 5002, // 生产订单未下达（或已完工/取消），不可开工单
  WO_QUOTA_EXCEEDED: 5003, // 超出补产配额（Σ有效工单.qty + Σ取消工单.申报和 ≤ MO.qty + MO.scrappedQty，D29）
  WO_NO_IDLE_EQUIPMENT: 5004, // 无空闲设备可分配
  WO_REPORT_MISMATCH: 5005, // 合格数 + 报废数必须等于工单批量
  WO_PICK_STOCK_SHORT: 5006, // 领料时原料库存不足
  WO_MO_NOT_FOUND: 5007, // 所属生产订单不存在
  WO_NO_ACTIVE_BOM: 5008, // 该产品无生效 BOM，不可开工单
  WO_CANCEL_REPORT_INVALID: 5009, // 取消结清申报不合法（须非负整数；未投产工单申报恒为 0，D26）
  WO_CANCEL_REPORT_OVERFLOW: 5010, // 取消结清申报产出超过工单批量（qualified + defective > qty，D28）
  // ── 6xxx 变更 ──
  ECO_PRODUCT_INVALID: 6001, // 被变更产品必须是已存在的成品
  ECO_LINE_INVALID: 6002, // 变更明细行物料必须存在且数量为正
  ECO_NO_CHANGE: 6003, // 与当前生效 BOM 相同，无实质变更（create 即拦 D31；submit 为基线漂移后巧合相同的兜底）
  ECO_BASELINE_DRIFT: 6004, // 变更基线已漂移（生效版本已变化），须重新提交（approve 校验；release 防御性复用，D30 后结构性不可达）
  // ── 7xxx 设备（预留：维护/恢复的占用互斥由转移表 1002 把关，暂无专用码）──
  // ── 8xxx 认证·权限·人事·考勤·组织（v2.4 起段名由"认证会话"扩为"认证与权限"，D32~D37；D10 再扩"人事" 8025~8027；D11 再扩"考勤" 8028~8032；D12 再扩"组织" 8033~8045）──
  AUTH_FAILED: 8001, // 登录信息不匹配（账号/密码/手机号，统一文案防枚举）
  LOGIN_FIELDS_INCOMPLETE: 8002, // 登录四要素字段不完整（服务端兜底）
  PHONE_FORMAT_INVALID: 8003, // 手机号格式不正确（服务端兜底）
  NO_SESSION: 8004, // 【已退役】v1.2-r8 起无会话统一 1001 FORBIDDEN；码位保留防复用（禁止复用他码纪律）
  UNKNOWN_RESOURCE: 8005, // query.list 未知资源名
  USER_FIELDS_INVALID: 8006, // 账户字段不合法（账号 3~20 位字母/数字/下划线、姓名必填，D33）
  USER_USERNAME_TAKEN: 8007, // 账号已被未删除账户占用
  USER_PHONE_TAKEN: 8008, // 手机号已被未删除账户占用
  USER_OUT_OF_SCOPE: 8009, // 目标账户不在操作者的管理范围内（D32 全覆盖规则）
  USER_ROLE_NOT_ASSIGNABLE: 8010, // 配给账户的角色不存在或不是操作者可管理的角色
  PASSWORD_POLICY: 8011, // 密码不符合策略（6~32 位、不含空白字符，D36）
  ROLE_FIELDS_INVALID: 8012, // 角色字段不合法（名称必填）
  ROLE_NAME_TAKEN: 8013, // 角色名称已被未删除角色占用
  ROLE_LEVEL_INVALID: 8014, // 角色层级不合法（须为正整数且低于操作者层级，D32）
  ROLE_OUT_OF_SCOPE: 8015, // 目标角色不在操作者的管理范围内（D32 全覆盖规则）
  ROLE_PERMISSION_DENIED: 8016, // 授予了操作者自己没有的权限（授权上限）
  ROLE_MANAGEMENT_LEVEL_REQUIRED: 8017, // 管理类权限点只能授予层级 ≥ 2 的角色（授予守卫）
  ROLE_SUPERADMIN_ONLY: 8018, // 通配 ["*"] 与超管专属权限点不可授予
  ROLE_IN_USE: 8019, // 角色被未删除账户引用，不可删除
  ROLE_CLONE_FORBIDDEN: 8020, // 不能创建或改成与操作者自己权限完全相同的角色（克隆规则）
  PERMISSION_UNKNOWN: 8021, // 权限点不在权限目录内（D34）
  ROLE_PERMISSION_DEPENDENCY: 8022, // 权限依赖不满足：缺少所依赖的权限（目录 dependsOn 列）
  PASSWORD_CIPHER_UNREADABLE: 8023, // 查看密码时密码密文无法解读（密钥或密文损坏，D39）
  PASSWORD_WRONG: 8024, // 自助修改密码时原密码不正确（D41；只作用于本人，无枚举面，文案明确）
  // ── D10 人事（2026-12-27）：8xxx 段名扩为"认证·权限·人事"（段名扩段有 v2.4 先例，四位分段制不动）──
  EMP_PENDING_EXISTS: 8025, // 该员工已有待审批的人事变动（一员工同时至多一件，先处理再发起新变动）
  EMP_NOT_PENDING: 8026, // 目标员工没有待审批事项（审批裁决时）
  EMP_RESIGNED: 8027, // 已离职员工档案只读（归档态）：不可编辑、不可重复辞退
  // ── D11 请假（2026-12-27）──
  LEAVE_FIELDS_INVALID: 8028, // 请假单字段不合法（类型/开始日期非工作日/时段/时长非 0.5 倍数或越界/事由为空或超长）
  LEAVE_OVERLAP: 8029, // 请假时间段与本人已有待审批或已通过的请假单重叠
  LEAVE_LEADER_INVALID: 8030, // 未配置直属领导或直属领导无效（不存在/本人/已离职/未关联账户）；申请人已离职亦用此码
  LEAVE_APPROVAL_FORBIDDEN: 8031, // 当前请假单不可审批（须为待审批状态且操作者为其直属领导）
  LEAVE_EMPLOYEE_MISSING: 8032, // 当前登录账户未关联员工档案，无法申请请假
  // ── D12 组织（部门/职位/角色关联/账号联动，2026-12-28）──
  DEPT_FIELDS_INVALID: 8033, // 部门字段不合法（名称 1~30 字 / 上级部门非法）
  DEPT_NAME_TAKEN: 8034, // 部门名称已存在
  ORG_SCOPE_FORBIDDEN: 8035, // 范围越权：账号角色未关联职位（只读），或目标部门/职位超出可操作范围
  DEPT_IN_USE: 8036, // 部门下存在子部门/职位/员工，不可删除
  POS_FIELDS_INVALID: 8037, // 职位字段不合法（名称 1~30 字 / 部门 / 档位 1~4）
  POS_NAME_TAKEN: 8038, // 职位名称在同部门内已存在
  POS_IN_USE: 8039, // 职位下存在员工，不可删除
  POSITION_ROLE_TAKEN: 8040, // 职位或角色已被其他对象关联（1:1 关联，需先解除）
  SUPERADMIN_LINK_PROTECTED: 8041, // 超管关联受保护：不能取消超管关联 / 不能删除超管关联职位 / 非超管不可操作超管关联职位或角色
  ACCOUNT_LINK_INVALID: 8042, // 待关联员工无效（不存在/已有账户/已离职/无待办或非本人待办）
  SUPERADMIN_POLICY_VIOLATION: 8043, // 超管规则：超管角色只能关联超管档（厂长）职位 / 超管档职位只能关联超管角色 / 不可新建或转授超管账号
  ORG_MOVE_FORBIDDEN: 8044, // 不支持移动部门/职位（要调整上级或所属部门请删除后重建）
  ACCOUNT_PROFILE_MASTERED: 8045, // 已关联员工的账户：姓名/手机号以员工档案为准，不能在账户页修改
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
  [ERROR_CODE.PO_SUPPLIER_REQUIRED]: "请填写供应商",
  [ERROR_CODE.PO_LINES_EMPTY]: "采购单至少一行明细",
  [ERROR_CODE.PO_LINE_INVALID]: "采购行数量不合法",
  [ERROR_CODE.PO_MATERIAL_NOT_FOUND]: "采购物料不存在",
  [ERROR_CODE.PO_MATERIAL_NOT_RAW]: "采购单仅支持原材料",
  [ERROR_CODE.PO_LINE_NOT_FOUND]: "收货物料不在采购单行内",
  [ERROR_CODE.PO_RECEIVE_EXCEEDS]: "收货数量超出该行剩余量",
  [ERROR_CODE.PO_NOT_DELETABLE]: "仅待审核或未通过的采购单可删除，已审核单据请使用归档",
  [ERROR_CODE.PO_SUPPLIER_NOT_FOUND]: "供应商不存在，请从列表中选择",
  [ERROR_CODE.SO_PRODUCT_NOT_FOUND]: "销售物料不存在",
  [ERROR_CODE.SO_PRODUCT_NOT_FINISHED]: "销售单仅售成品",
  [ERROR_CODE.SO_QTY_INVALID]: "销售行数量必须为正",
  [ERROR_CODE.SO_SHIP_EXCEEDS]: "发货数量超出该行剩余量",
  [ERROR_CODE.SO_SHIP_STOCK_SHORT]: "成品库存不足，无法发货",
  [ERROR_CODE.SO_LINE_NOT_FOUND]: "发货物料不在销售单行内",
  [ERROR_CODE.SO_SHIP_QTY_INVALID]: "发货数量必须为正",
  [ERROR_CODE.SO_NOT_DELETABLE]: "仅待审核或未通过的销售单可删除，已审核单据请使用归档",
  [ERROR_CODE.MO_PRODUCT_NOT_FOUND]: "生产物料不存在",
  [ERROR_CODE.MO_PRODUCT_NOT_FINISHED]: "生产订单仅产成品",
  [ERROR_CODE.MO_QTY_INVALID]: "生产数量必须为正",
  [ERROR_CODE.MO_NO_ACTIVE_BOM]: "该产品无生效 BOM，不可下达",
  [ERROR_CODE.MO_HAS_ACTIVE_WO]: "存在未了结工单，须先逐一取消",
  [ERROR_CODE.MO_NOT_DELETABLE]: "仅待审核或未通过的生产订单可删除，已审核单据请使用归档",
  [ERROR_CODE.WO_QTY_INVALID]: "工单批量必须为正",
  [ERROR_CODE.WO_MO_NOT_RELEASED]: "生产订单未下达，不可开工单",
  [ERROR_CODE.WO_QUOTA_EXCEEDED]: "超出补产配额",
  [ERROR_CODE.WO_NO_IDLE_EQUIPMENT]: "无空闲设备可分配",
  [ERROR_CODE.WO_REPORT_MISMATCH]: "合格数与报废数之和必须等于工单批量",
  [ERROR_CODE.WO_PICK_STOCK_SHORT]: "原料库存不足，无法领料",
  [ERROR_CODE.WO_MO_NOT_FOUND]: "所属生产订单不存在",
  [ERROR_CODE.WO_NO_ACTIVE_BOM]: "该产品无生效 BOM，不可开工单",
  [ERROR_CODE.WO_CANCEL_REPORT_INVALID]: "取消申报数量不合法（须为非负整数，未投产工单申报恒为 0）",
  [ERROR_CODE.WO_CANCEL_REPORT_OVERFLOW]: "取消申报产出超过工单批量",
  [ERROR_CODE.ECO_PRODUCT_INVALID]: "被变更产品必须是已存在的成品",
  [ERROR_CODE.ECO_LINE_INVALID]: "变更明细行物料必须存在且数量为正",
  [ERROR_CODE.ECO_NO_CHANGE]: "与当前生效 BOM 相同，无实质变更",
  [ERROR_CODE.ECO_BASELINE_DRIFT]: "变更基线已漂移，须重新提交",
  [ERROR_CODE.AUTH_FAILED]: "账号、密码或手机号不匹配",
  [ERROR_CODE.LOGIN_FIELDS_INCOMPLETE]: "请完整输入账号、密码、手机号和验证码",
  [ERROR_CODE.PHONE_FORMAT_INVALID]: "手机号格式不正确",
  [ERROR_CODE.EMP_PENDING_EXISTS]: "该员工已有待审批的人事变动，请先完成审批",
  [ERROR_CODE.EMP_NOT_PENDING]: "该员工没有待审批的人事变动",
  [ERROR_CODE.EMP_RESIGNED]: "已离职员工档案只读，不可编辑或重复辞退",
  [ERROR_CODE.LEAVE_FIELDS_INVALID]: "请假单填写有误，请检查类型、日期、时长与事由",
  [ERROR_CODE.LEAVE_OVERLAP]: "该时间段与已有请假单重叠，无法提交",
  [ERROR_CODE.LEAVE_LEADER_INVALID]: "未配置直属领导或直属领导无效（须为在职且已开通账户的员工）",
  [ERROR_CODE.LEAVE_APPROVAL_FORBIDDEN]: "当前请假单不可审批（需为待审批状态且您是其直属领导）",
  [ERROR_CODE.LEAVE_EMPLOYEE_MISSING]: "当前账户未关联员工档案，无法申请请假",
  [ERROR_CODE.DEPT_FIELDS_INVALID]: "部门名称或上级部门不合法",
  [ERROR_CODE.DEPT_NAME_TAKEN]: "部门名称已存在",
  [ERROR_CODE.ORG_SCOPE_FORBIDDEN]: "当前账号角色未关联职位或目标超出可操作范围",
  [ERROR_CODE.DEPT_IN_USE]: "该部门下存在子部门、职位或员工，不可删除",
  [ERROR_CODE.POS_FIELDS_INVALID]: "职位名称、所属部门或档位不合法",
  [ERROR_CODE.POS_NAME_TAKEN]: "该部门下已存在同名职位",
  [ERROR_CODE.POS_IN_USE]: "该职位下存在员工，不可删除",
  [ERROR_CODE.POSITION_ROLE_TAKEN]: "该职位或角色已被其他对象关联，请先解除原关联",
  [ERROR_CODE.SUPERADMIN_LINK_PROTECTED]: "超管关联受保护：不可取消超管关联，其他管理员不可操作超管关联的职位或角色",
  [ERROR_CODE.ACCOUNT_LINK_INVALID]: "待关联员工无效（不存在、已有账户、已离职或不在您的待办中）",
  [ERROR_CODE.SUPERADMIN_POLICY_VIOLATION]: "超管规则限制：超管角色只能关联超管档（厂长）职位，不可新建或转授超管账号",
  [ERROR_CODE.ORG_MOVE_FORBIDDEN]: "不支持移动部门或职位，请删除后重建",
  [ERROR_CODE.ACCOUNT_PROFILE_MASTERED]: "该账户已关联员工，姓名与手机号以员工档案为准，请到员工档案中修改",
  [ERROR_CODE.NO_SESSION]: "请先登录",
  [ERROR_CODE.UNKNOWN_RESOURCE]: "不支持的查询类型",
  [ERROR_CODE.USER_FIELDS_INVALID]: "账户信息不合法：账号须为 3~20 位字母、数字或下划线，姓名必填",
  [ERROR_CODE.USER_USERNAME_TAKEN]: "该账号已被使用",
  [ERROR_CODE.USER_PHONE_TAKEN]: "该手机号已被使用",
  [ERROR_CODE.USER_OUT_OF_SCOPE]: "该账户不在你的管理范围内",
  [ERROR_CODE.USER_ROLE_NOT_ASSIGNABLE]: "所选角色不存在或不在你的管理范围内",
  [ERROR_CODE.PASSWORD_POLICY]: "密码须为 6~32 位且不含空白字符",
  [ERROR_CODE.ROLE_FIELDS_INVALID]: "角色信息不合法：名称必填",
  [ERROR_CODE.ROLE_NAME_TAKEN]: "该角色名称已被使用",
  [ERROR_CODE.ROLE_LEVEL_INVALID]: "角色层级不合法",
  [ERROR_CODE.ROLE_OUT_OF_SCOPE]: "该角色不在你的管理范围内",
  [ERROR_CODE.ROLE_PERMISSION_DENIED]: "不能授予自己没有的权限",
  [ERROR_CODE.ROLE_MANAGEMENT_LEVEL_REQUIRED]: "账户与角色管理权限只能授予层级不低于 2 的角色",
  [ERROR_CODE.ROLE_SUPERADMIN_ONLY]: "超管专属权限不可授予",
  [ERROR_CODE.ROLE_IN_USE]: "该角色已被账户引用，不能删除",
  [ERROR_CODE.ROLE_CLONE_FORBIDDEN]: "不能创建与自己权限完全相同的角色",
  [ERROR_CODE.PERMISSION_UNKNOWN]: "包含不存在的权限点",
  [ERROR_CODE.ROLE_PERMISSION_DEPENDENCY]: "权限依赖不满足，缺少所依赖的权限",
  [ERROR_CODE.PASSWORD_CIPHER_UNREADABLE]: "该账户的密码无法查看，可重置密码后再试",
  [ERROR_CODE.PASSWORD_WRONG]: "原密码不正确",
  [ERROR_CODE.SMS_COOLDOWN]: "验证码发送过于频繁，请稍后再试",
  [ERROR_CODE.SMS_INVALID]: "验证码错误或已失效",
  [ERROR_CODE.PHONE_NOT_BOUND]: "手机号未绑定账户",
  [ERROR_CODE.PHONE_REQUIRED]: "请输入手机号",
};

/** 网络状态层提示词（基础设施级，正常不可见；语义见架构文档 §4.7） */
export const STATUS_MESSAGES: Readonly<Record<number, string>> = {
  401: "安全连接已失效，正在重新建立……",
  500: "模拟服务端未知错误，请刷新页面重试", // 不引导"重置演示数据"：UI 暂无重置入口（sys.reset 预留服务端 GUI，见 engine.service）
};

/**
 * 领域错误：core 内部用异常做短路控制流，总线统一捕获转 BusinessResult（C1 的内部实现）。
 * 用户提示词自动取自 ERROR_MESSAGES[code]（C14 v1.2-r5：服务端禁止提示词字符串字面量）；
 * `detail` 是动态调试上下文（英文，日志/单测用），不出服务端边界；
 * `data` 是业务失败的补充数据（v2.8/D42，如 9001 冷却失败的剩余秒数），随响应 data 出服务端边界给客户端使用。
 */
export class DomainError extends Error {
  readonly code: BusinessErrorCode;
  readonly detail: string | undefined;
  readonly refId: string | undefined;
  readonly data: unknown;

  constructor(code: BusinessErrorCode, detail?: string, refId?: string, data?: unknown) {
    super(ERROR_MESSAGES[code]);
    this.name = "DomainError";
    this.code = code;
    this.detail = detail;
    this.refId = refId;
    this.data = data;
  }
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}

/** 便捷短路：抛领域错误（永不返回）——提示词由错误码决定，成功走 ok() 构造器；
 *  `data` 为业务失败的补充数据（v2.8/D42，随响应 data 出服务端边界） */
export function fail(code: BusinessErrorCode, detail?: string, refId?: string, data?: unknown): never {
  throw new DomainError(code, detail, refId, data);
}
