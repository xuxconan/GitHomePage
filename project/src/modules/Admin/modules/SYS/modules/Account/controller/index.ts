// 账户域 Controller（MVC，D7）：列表/新建（兼编辑）两页共享编排——命令统一"成功后整体重查"
//（pull 同步，本地不手改行数据）。管理范围全部在服务端（D32 全覆盖规则：query.list 只返回可管理对象），
// 客户端只做表单预检；重置密码的随机明文只随本次响应返回一次，由列表页弹窗展示（不走 Toast）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Role, UserRevealPasswordData, UserResetPasswordData } from "../../../../Server/core";

import { CurrentUser } from "../../../../Login/apis";

import Model from "./model";

import {
  CreateUser,
  DeleteUser,
  QueryAccountLinkRequests,
  QueryAccounts,
  QueryRoles,
  ResetUserPassword,
  RevealUserPassword,
  UpdateUser,
  type AccountLinkRow,
  type AccountRow,
} from "../apis";

/** 管理层门槛（D32）：账户层级 = 所挂角色最高 level，≥ 2 为管理层 */
export const MANAGEMENT_LEVEL = 2;

/** 查看密码的权限点（D39，仅演示环境）：超管专属，由权限目录数据标出——账户列表"密码"列的渲染条件 */
const REVEAL_PERMISSION = "user:reveal";

/** 层级分组（列表"层级"筛选键 + 徽标状态）：management 管理层 / non-management 非管理层 */
export type LevelGroup = "management" | "non-management";

// 客户端预检与服务端同一格式（账号 3~20 位字母/数字/下划线 D33、手机号 D17、密码策略 D36）
const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
const PHONE_PATTERN = /^1[3-9]\d{9}$/;
const PASSWORD_PATTERN = /^\S{6,32}$/;

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Accounts = Model.Inst.Accounts;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Revealing = Model.Inst.Revealing;
  Error = Model.Inst.Error;
  Roles = Model.Inst.Roles;
  PendingLinks = Model.Inst.PendingLinks;
  LinkedEmployeeId = Model.Inst.LinkedEmployeeId;
  LinkedProfile = Model.Inst.LinkedProfile;
  Username = Model.Inst.Username;
  DisplayName = Model.Inst.DisplayName;
  Phone = Model.Inst.Phone;
  Password = Model.Inst.Password;
  RoleIds = Model.Inst.RoleIds;
  Submitting = Model.Inst.Submitting;
  CreateError = Model.Inst.CreateError;

  /** 最近一次服务端排序（v1.2-r20）：命令后重查保持排序；私有记账不入 Model（defineProperty 转发循环跳过） */
  private lastSort?: { field: "createdAt"; order: "asc" | "desc" };
  /** 请求序号（A5）：stub 波动下快速连点排序，旧响应晚到不得覆盖新排序 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "lastSort" || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return model[key]; };
      descriptor.set = (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }

  /** 会话清理（r26 清理链，决议 22）：Model 数据态归零——登出/会话失效/切换账号时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Accounts = [];;
    this.Loading = false;;
    this.Acting = false;;
    this.Revealing = false;;
    this.Error = "";;
    this.Roles = [];;
    this.PendingLinks = [];;
    this.LinkedEmployeeId = "";;
    this.LinkedProfile = false;;
    this.Username = "";;
    this.DisplayName = "";;
    this.Phone = "";;
    this.Password = "";;
    this.RoleIds = [];;
    this.Submitting = false;;
    this.CreateError = "";;
    this.lastSort = undefined;
  }

  /** 业务结果 → 用户文案（0 = 无错误） */
  MessageOf(result: BusinessResult<unknown>): string {
    if (result.code === 0) return "";
    return (
      AdminController.Inst.ERROR_MESSAGES[result.code]
      ?? AdminController.Inst.STATUS_MESSAGES[500]
      ?? "操作失败"
    );
  }

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序，取消排序场景）；命令后内部重查走 reload 保持排序 */
  async LoadAccounts(sort?: { field: "createdAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 内部重查（命令成功后）：带最近排序（v1.2-r20 修复模式）；过期响应丢弃（A5） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryAccounts(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Accounts = result.data as AccountRow[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 可选角色字典：账户行角色名关联（列表页）+ 角色复选框选项（新建/编辑页）；服务端只返回操作者可管理的角色 */
  async LoadRoles(): Promise<void> {
    const result = await QueryRoles();
    if (result.code === 0) this.Roles = result.data as Role[];
  }

  /** 角色 id → 名称（未装载/未命中回退 id） */
  RoleNameOf(id: string): string {
    return this.Roles.find((r) => r.id === id)?.name ?? id;
  }

  /** 账户的角色列文案：角色名顿号分隔；无角色显示 — */
  RoleNamesOf(roleIds: readonly string[]): string {
    return roleIds.length === 0 ? "—" : roleIds.map((id) => this.RoleNameOf(id)).join("、");
  }

  /** 层级分组（按派生的账户层级 level） */
  LevelGroupOf(level: number): LevelGroup {
    return level >= MANAGEMENT_LEVEL ? "management" : "non-management";
  }

  /** 层级文案：管理层 / 非管理层 + 数值（如"管理层 · 3 级"） */
  LevelTextOf(level: number): string {
    return `${this.LevelGroupOf(level) === "management" ? "管理层" : "非管理层"} · ${level} 级`;
  }

  // ── 新建/编辑表单 ──
  /** 进入新建/编辑页时清空表单态 */
  ResetForm(): void {
    this.Username = "";
    this.DisplayName = "";
    this.Phone = "";
    this.Password = "";
    this.RoleIds = [];
    this.PendingLinks = [];
    this.LinkedEmployeeId = "";
    this.LinkedProfile = false;
    this.CreateError = "";
  }

  /** 装载当前领导的待关联员工待办（D12，self-scope；新建页"关联员工"下拉） */
  async LoadPendingLinks(): Promise<void> {
    const result = await QueryAccountLinkRequests();
    if (result.code === 0) this.PendingLinks = result.data as AccountLinkRow[];
  }

  /** 选择待关联员工（D12）：自动回填姓名与手机号（可继续手改） */
  SelectPendingEmployee(employeeId: string): void {
    this.LinkedEmployeeId = employeeId;
    if (employeeId === "") return;
    const row = this.PendingLinks.find((p) => p.employeeId === employeeId);
    if (!row) return;
    this.DisplayName = row.employeeName;
    this.Phone = row.phone;
  }

  /** 编辑模式装载：按 id 回填表单（Create 页 query.id，同 ERP D21）；账号只读不改；找不到返回 false */
  FillFrom(id: string): boolean {
    const account = this.Accounts.find((a) => a.id === id);
    if (!account) return false;
    this.Username = account.username;
    this.DisplayName = account.displayName;
    this.Phone = account.phone;
    this.RoleIds = [...account.roleIds];
    this.LinkedProfile = !!account.linkedEmployeeId;
    return true;
  }

  /** 角色复选框勾选/取消（可多选；选项 = 操作者可管理的角色） */
  ToggleRole(id: string, checked: boolean): void {
    this.RoleIds = checked ? [...this.RoleIds, id] : this.RoleIds.filter((r) => r !== id);
  }

  /** 提交前客户端预检（服务端校验为最终防线：8006/8011/8003）；返回错误文案，"" = 通过。
   *  账号与手机号的唯一性（8007/8008）只在服务端判——账户列表只有可管理对象，客户端不预检 */
  ValidateForm(editId: string | null): string {
    if (!editId) {
      // 编辑模式账号只读、不改密：这两项只在新建时校验
      if (!USERNAME_PATTERN.test(this.Username.trim())) return "账号须为 3~20 位字母、数字或下划线";
      if (!PASSWORD_PATTERN.test(this.Password)) return "密码须为 6~32 位且不含空白字符";
    }
    if (this.DisplayName.trim() === "") return "请输入姓名";
    if (this.Phone.trim() === "") return "请输入手机号";
    if (!PHONE_PATTERN.test(this.Phone.trim())) return "手机号格式不正确";
    return "";
  }

  /** 提交（新建/编辑二合一）：有 editId 走 user.update（账号只读、不改密），无则 user.create；成功返回 { id } */
  async Submit(editId: string | null): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm(editId);
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const displayName = this.DisplayName.trim();
      const phone = this.Phone.trim();
      const roleIds = [...this.RoleIds];
      const linkedEmployeeId = this.LinkedEmployeeId;
      const result = editId
        ? await UpdateUser({ id: editId, displayName, phone, roleIds })
        : await CreateUser({
          username: this.Username.trim(), password: this.Password, displayName, phone, roleIds,
          ...(linkedEmployeeId !== "" ? { employeeId: linkedEmployeeId } : {}),
        });
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表抽屉操作（成功后整体重查） ──
  /** 重置密码（D36）：服务端生成随机 6 位数字密码并落散列，明文只随本次响应返回一次；
   *  成功返回 { password } 供结果弹窗展示（不走 Toast），失败返回 { error } 就地显示 */
  async ResetPassword(id: string): Promise<{ password: string } | { error: string }> {
    this.Acting = true;
    try {
      const result = await ResetUserPassword(id);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      await this.reload();
      return { password: (result.data as UserResetPasswordData).password };
    } finally {
      this.Acting = false;
    }
  }

  /** 删除账户（软删除，D33）：不可登录，名下单据保留；返回错误文案供确认弹窗就地显示 */
  async Delete(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await DeleteUser(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  // ── 查看密码（D39，仅演示环境） ──
  /** 会话是否持有查看密码权限（超管专属权限点 user:reveal，超管经通配持有）——账户列表"密码"列的渲染条件 */
  CanRevealPassword(): boolean {
    const user = CurrentUser();
    return !!user && (user.permissions.includes("*") || user.permissions.includes(REVEAL_PERMISSION));
  }

  /** 查看密码：返回 { password } 供列表行内显示；失败返回 { error } 供视图 Toast（保持掩码）。
   *  请求进行中 Revealing 置位，眼睛按钮统一禁点防重复请求 */
  async RevealPassword(id: string): Promise<{ password: string } | { error: string }> {
    this.Revealing = true;
    try {
      const result = await RevealUserPassword(id);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return { password: (result.data as UserRevealPasswordData).password };
    } finally {
      this.Revealing = false;
    }
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    }
  }
});

export default Controller;
