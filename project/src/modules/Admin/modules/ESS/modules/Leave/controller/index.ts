// 请假域 Controller（MVC，D11）：上下文（剩余年假+直属领导）与本人/下级请假单编排 + 申请/审批命令收口。
// 命令统一"成功后整体重查"（pull 同步，对齐 Notif/Emp 惯例）。单级直属领导审批：
// 仅 status=pending 且当前员工 === 单据 leaderId 时可裁决（CanApprove 与服务端 8031 同口径）。
import AdminController from "../../../../../controller";

import { LEAVE_TYPES, type BusinessResult, type LeaveProfile, type LeaveRequest, type LeaveStatus } from "../../../../Server/core";

import { ApplyLeave, AuditLeave, QueryLeaveProfile, QueryLeaveRequests } from "../apis";
import { startLeaveSync, stopLeaveSync } from "../sync";

import Model from "./model";

/** 请假状态 → 徽标映射（受控 StatusBadge 约定：映射由使用方传入） */
export const LEAVE_STATUS_META: Readonly<Record<LeaveStatus, { label: string; type: "warning" | "success" | "danger" | "info" }>> = {
  pending: { label: "待审批", type: "warning" },
  approved: { label: "已通过", type: "success" },
  rejected: { label: "已驳回", type: "danger" },
  invalidated: { label: "已失效", type: "info" }, // D12 修订：直属领导变更/领导离职时 pending 单失效
};

/** 半天时段文案（与服务端 LEAVE_HALF_TEXT 同口径） */
export const LEAVE_HALF_TEXT: Readonly<Record<string, string>> = { am: "上午", pm: "下午" };

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Profile = Model.Inst.Profile;
  Requests = Model.Inst.Requests;
  LeaveType = Model.Inst.LeaveType;
  StartDate = Model.Inst.StartDate;
  StartHalf = Model.Inst.StartHalf;
  Days = Model.Inst.Days;
  Reason = Model.Inst.Reason;
  UseAnnualFirst = Model.Inst.UseAnnualFirst;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;

  /** 请求序号（A5）：刷新交错时旧响应晚到不得覆盖 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => {
        return model[key];
      };
      descriptor.set = (val) => {
        model[key] = val;
      };
      Object.defineProperty(self, key, descriptor);
    });
  }

  /** 会话清理（r26 清理链）：Model 数据态归零——登出/会话失效时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Profile = null;
    this.Requests = [];
    this.LeaveType = "";
    this.StartDate = "";
    this.StartHalf = "am";
    this.Days = "1";
    this.Reason = "";
    this.UseAnnualFirst = false;
    this.Loading = false;
    this.Acting = false;
    this.Error = "";
    this.reqSeq = 0;
    stopLeaveSync(); // D11：登出/会话失效/切换账号时清在岗状态同步定时器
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

  /** 聚合装载：上下文 + 本人及下级请假单并发拉取，任一失败整体报错（宁缺毋错） */
  async LoadOverview(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const [profile, requests] = await Promise.all([QueryLeaveProfile(), QueryLeaveRequests()]);
      if (seq !== this.reqSeq) return;
      const failed = [profile, requests].find((r) => r.code !== 0);
      if (failed) {
        this.Error = this.MessageOf(failed);
        return;
      }
      const profiles = profile.data as LeaveProfile[];
      this.Profile = profiles.length > 0 ? profiles[0]! : null;
      this.Requests = requests.data as LeaveRequest[];
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 当前会话员工 id（未关联员工为空串） */
  MyEmployeeId(): string {
    return this.Profile?.employeeId ?? "";
  }

  /** 是否可审批该请假单（D11 单级直属领导）：待审批 且 本人 === 单据直属领导 */
  CanApprove(row: LeaveRequest): boolean {
    return row.status === "pending" && this.MyEmployeeId() !== "" && row.leaderId === this.MyEmployeeId();
  }

  /** 申请表单复位 */
  ResetForm(): void {
    this.LeaveType = "";
    this.StartDate = "";
    this.StartHalf = "am";
    this.Days = "1";
    this.Reason = "";
    this.UseAnnualFirst = false;
  }

  /** 提交请假申请（客户端预检 → leave.apply → 成功清空表单；失败返回文案） */
  async Apply(): Promise<string> {
    if (!(LEAVE_TYPES as readonly string[]).includes(this.LeaveType)) return "请选择请假类型";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.StartDate)) return "请选择开始日期";
    const start = new Date(`${this.StartDate}T00:00:00`);
    if (Number.isNaN(start.getTime())) return "开始日期不合法";
    if (start.getDay() === 0 || start.getDay() === 6) return "开始日期不能是周末（双休）";
    if (this.StartHalf !== "am" && this.StartHalf !== "pm") return "请选择开始时段";
    const days = Number(this.Days);
    if (!Number.isFinite(days) || days <= 0 || days > 365 || Math.abs(days * 2 - Math.round(days * 2)) > 1e-9) {
      return "请假时长须为 0.5 的整数倍且大于 0";
    }
    const reason = this.Reason.trim();
    if (reason === "" || reason.length > 200) return "请填写请假事由（1~200 字）";
    if (this.Profile && this.Profile.leaderId === "") return "未配置直属领导，无法提交请假申请（请联系人事在员工档案补设）";
    this.Acting = true;
    this.Error = "";
    try {
      const result = await ApplyLeave({
        type: this.LeaveType as (typeof LEAVE_TYPES)[number],
        startDate: this.StartDate,
        startHalf: this.StartHalf as "am" | "pm",
        days,
        reason,
        useAnnualFirst: this.UseAnnualFirst,
      });
      const msg = this.MessageOf(result);
      if (msg) return msg;
      this.ResetForm();
      await this.reload();
      void startLeaveSync(); // 申请成功后重排边界（新通过的请假单可能即将开始）
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 直属领导审批裁决（leave.audit）：通过即应用（年假扣减），驳回即终态；成功后整体重查 */
  async Audit(id: string, pass: boolean): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await AuditLeave(id, pass);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.reload();
      void startLeaveSync(); // 审批通过后立即同步在岗状态（当前时段内的请假立即置"请假"）并重排边界
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 命令成功后静默重查（上下文 + 列表；年假余额随审批扣减刷新） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Error = "";
    try {
      const [profile, requests] = await Promise.all([QueryLeaveProfile(), QueryLeaveRequests()]);
      if (seq !== this.reqSeq) return;
      if (profile.code === 0) {
        const profiles = profile.data as LeaveProfile[];
        this.Profile = profiles.length > 0 ? profiles[0]! : null;
      }
      if (requests.code === 0) this.Requests = requests.data as LeaveRequest[];
    } finally {
      void seq;
    }
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    },
  },
});

export default Controller;
