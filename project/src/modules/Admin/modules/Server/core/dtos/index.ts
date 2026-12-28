// 对外 DTO 全集（架构文档 §3）：core 唯一出口 index.ts 会转出口需要的类型。
// 只含类型与两个极简构造器——业务逻辑一律不落在本层。
import type { BusinessErrorCode } from "../domain/error-codes";
import type { DataScope, EmployeeEducation, EmployeeGender, PositionRank, SessionUser,
  LeaveHalf,
  LeaveType,
  WorkStatus,
} from "../domain/types";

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
  | "sys.reset"
  | "user.create" | "user.update" | "user.resetPassword" | "user.delete" | "user.revealPassword"
  | "role.create" | "role.update" | "role.delete"
  | "emp.create" | "emp.update" | "emp.dismiss" | "emp.audit" // D10：编辑/辞退走待审批，audit 为审批裁决
  | "leave.apply" | "leave.audit" // D11：请假申请 / 直属领导单级审批
  | "dept.create" | "dept.update" | "dept.delete" // D12：部门动态 CRUD
  | "pos.create" | "pos.update" | "pos.delete" // D12：职位动态 CRUD
  | "pos.bindRole" | "role.bindPosition"; // D12：职位↔角色 1:1 关联（双向命令）

/** 传输层方法：业务命令 + 免权限命令（三级清单见架构文档 §4.7）；
 *  notif.*（S3）：self-scope 免权限点、需登录态（沿 auth.changePassword 先例） */
export type TransportMethod =
  | CommandType
  | "auth.login"
  | "auth.logout"
  | "auth.menus"
  | "auth.currentUser"
  | "auth.changePassword"
  | "leave.sync" // D11：在岗状态同步（免权限点、需登录态、写方法——进入 Admin/定时器/请假操作后触发）
  | "sms.send"
  | "query.list"
  | "notif.markRead"
  | "notif.markAllRead";

/** 统一业务返回（C1）：不用异常做控制流。0 = 成功 data 为结果；业务失败 data 可选携带补充数据
 *  （v2.8/D42 契约放宽：如 9001 冷却失败的 { cooldownSeconds: 剩余秒 }），提示词仍只按 code 取 */
export interface BusinessOk<T> {
  code: 0;
  data: T;
}
export interface BusinessErr {
  code: BusinessErrorCode;
  data?: unknown;
}
export type BusinessResult<T = unknown> = BusinessOk<T> | BusinessErr;

export const ok = <T>(data: T): BusinessOk<T> => ({ code: 0, data });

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

// ── 账户与角色管理（领域文档 §3.9）——客户端提交的入参形状与返回数据 ──
// 散列前置（D36）：总线同步而散列异步，user.create / user.resetPassword 的密码经认证控制器散列后才进入命令总线，
// 客户端只提交明文 password（或不带密码），不接触 passwordHash。

export interface UserCreateArgs {
  username: string;
  password: string; // 初始密码：6~32 位、不含空白字符（D36）
  displayName: string;
  phone: string;
  roleIds: string[];
  employeeId?: string; // D12：关联待办员工（领导在建号时选择；关联成功移除待办且不再生成待分配雇员行）
}

export interface UserUpdateArgs {
  id: string;
  displayName: string;
  phone: string;
  roleIds: string[];
}

/** user.resetPassword 成功数据：随机新密码的明文只随本次响应返回一次（供上级转告，服务端不留存） */
export interface UserResetPasswordData {
  id: string;
  password: string;
}

/** user.revealPassword 成功数据（D39，仅演示环境）：密码密文解密后的明文——只经这条超管专属命令返回，任何查询资源都不携带密码 */
export interface UserRevealPasswordData {
  id: string;
  password: string;
}

/** role.create / role.update 入参（update 须带 id） */
export interface RoleSaveArgs {
  id?: string;
  name: string;
  /** 正整数且严格低于操作者层级；1 = 非管理层，≥ 2 = 管理层（管理类权限点只授管理层） */
  level: number;
  dataScope: DataScope;
  /** 只能从权限目录里选；全集不能超出操作者自己拥有的，且对目录的依赖关系封闭（D32/D34） */
  permissions: string[];
}

/** auth.changePassword 入参（D41，v2.7）：免权限点、需登录态——改密者与目标恒为同一人（会话即身份） */
export interface ChangePasswordArgs {
  oldPassword: string;
  newPassword: string;
}

/** emp.create 入参（H1，用户裁决修订）：全部字段业务人工填写——随机生成仅属于种子初始数据
 *  （地址为住址文本；雇员不参与地图动线，GeoAddress 坐标由服务端置 0） */
export interface EmpCreateArgs {
  name: string;
  pinyin: string; // D12：姓名拼音（小写字母 3~16；自动建号取作用户名）
  phone: string;
  deptId: string;
  positionId: string;
  address: string;
  age: number;
  gender: EmployeeGender;
  salary: number;
  certificates: string[];
  education: EmployeeEducation;
  leaderId: string | null; // D11：直属领导 employee id（null = 未配置）
}

/** emp.update 入参（D10；D11 修订）：档案字段提案（含直属领导）；在岗状态不再由员工编辑控制（改由请假系统驱动） */
export interface EmpUpdateArgs extends EmpCreateArgs {
  id: string;
}

/** D12 组织管理入参：部门保存 / 职位保存 / 双向关联 */
export interface DeptCreateArgs {
  name: string;
  parentId: string;
}
export interface DeptUpdateArgs {
  id: string;
  name: string;
  parentId: string | null; // 根部门可保持 null（仅改名）
}
export interface PosCreateArgs {
  name: string;
  deptId: string;
  rank: PositionRank;
}
export interface PosUpdateArgs extends PosCreateArgs {
  id: string;
}
export interface BindRoleArgs {
  id: string; // 职位 id
  roleId: string | null;
}
export interface BindPositionArgs {
  id: string; // 角色 id
  positionId: string | null;
}

/** emp.audit 入参（D10）：审批裁决目标员工id（其 approvalId 指向的待审批事项） */
export interface EmpAuditArgs {
  id: string;
  pass: boolean;
}

/** leave.apply 入参（D11）：类型/开始日+上午下午/连续 n*0.5 天/事由/优先使用年假 */
export interface LeaveApplyArgs {
  type: LeaveType;
  startDate: string; // yyyy-MM-dd（工作日）
  startHalf: LeaveHalf;
  days: number; // 0.5 步进
  reason: string;
  useAnnualFirst: boolean;
}

/** leave.audit 入参（D11）：直属领导审批裁决 */
export interface LeaveAuditArgs {
  id: string;
  pass: boolean;
}

/** query.list 入参：资源名 ∈ QUERY_RESOURCES（见 query.service） */
export interface QueryListArgs {
  resource: string;
  /** 服务端排序（D24，v1.9）：field 白名单 createdAt/approvedAt/at/submittedAt，order asc/desc；缺省不排序 */
  sort?: { field: "createdAt" | "approvedAt" | "at" | "submittedAt"; order: "asc" | "desc" };
}
