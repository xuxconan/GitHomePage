// 请假域业务 API（MVC apis 层，D11）：query.list（leaveProfiles 当前员工上下文 / leaveRequests 本人及下级）
// + leave.apply（申请）/ leave.audit（直属领导单级审批）/ leave.sync（在岗状态同步，调度器用）。
import type { LeaveApplyArgs, LeaveProfile, LeaveRequest, LeaveStatus } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 当前登录员工的请假上下文（剩余年假 + 直属领导姓名；未关联员工返回 []） */
export function QueryLeaveProfile() {
  return transportStub.request<LeaveProfile[]>("query.list", { resource: "leaveProfiles" });
}

/** 本人及下级（leaderId 链递归）请假单列表（提交时间倒序；服务端 self-scope 过滤） */
export function QueryLeaveRequests() {
  return transportStub.request<LeaveRequest[]>("query.list", {
    resource: "leaveRequests",
    sort: { field: "submittedAt", order: "desc" },
  });
}

/** 请假申请（字段/重叠/领导校验在服务端，失败返回业务码） */
export function ApplyLeave(args: LeaveApplyArgs) {
  return transportStub.request<{ id: string }>("leave.apply", args);
}

/** 直属领导审批（仅该单 leaderId 且待审批时可裁决；通过时扣减年假） */
export function AuditLeave(id: string, pass: boolean) {
  return transportStub.request<{ id: string; status: LeaveStatus }>("leave.audit", { id, pass });
}

/** 在岗状态同步（免权限点写方法；返回 { changed, nextBoundaryAt } 供调度器排定时器） */
export function SyncLeaveStatus() {
  return transportStub.request<{ changed: number; nextBoundaryAt: number | null }>("leave.sync");
}
