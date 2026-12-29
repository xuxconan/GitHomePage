// 请假域服务（D11，2026-12-27 用户裁决）：leave.apply / leave.audit 命令实现 + sync 在岗状态同步。
// 单级审批：提交 → pending（通知直属领导）→ 直属领导通过 approved / 驳回 rejected；
// 完全通过时若 type === "年假" || useAnnualFirst 扣减年假（max(0, …) 不为负）。
import { ERROR_CODE, fail } from "../domain/error-codes";
import { isLeaveWorkday, isLeaveActiveAt, leaveNextBoundary, leaveOccupiedKeys, leaveRangeOf, leaveSlots } from "../domain/leave";
import { leaderCandidateProblem } from "../domain/leader";
import type { CommandContext } from "../dtos";
import type { Employee, FactoryDb, LeaveHalf, LeaveRequest, LeaveStatus, LeaveType } from "../domain/types";
import { LEAVE_TYPES } from "../domain/types";

/** 会话用户 → 关联员工档案（Employee.userId 关联） */
export function actorEmployeeOf(db: FactoryDb, ctx: CommandContext): Employee | undefined {
  return db.employees.find((e) => e.userId === ctx.user.id);
}

/** leave.apply：字段校验 → 员工/领导校验 → 重叠校验 → 落单（pending，快照 leader/startAt/endAt） */
export function applyLeave(db: FactoryDb, ctx: CommandContext, args: unknown, nowMs: number): { id: string } {
  const a = (args ?? {}) as {
    type?: unknown; startDate?: unknown; startHalf?: unknown; days?: unknown; reason?: unknown; useAnnualFirst?: unknown;
  };
  if (typeof a.type !== "string" || !(LEAVE_TYPES as readonly string[]).includes(a.type)) {
    fail(ERROR_CODE.LEAVE_FIELDS_INVALID, `invalid leave type: ${String(a.type)}`);
  }
  const type = a.type as LeaveType;
  const startDate = typeof a.startDate === "string" ? a.startDate : "";
  if (!isLeaveWorkday(startDate)) fail(ERROR_CODE.LEAVE_FIELDS_INVALID, `startDate must be workday yyyy-MM-dd: ${startDate}`);
  const startHalf = a.startHalf;
  if (startHalf !== "am" && startHalf !== "pm") fail(ERROR_CODE.LEAVE_FIELDS_INVALID, `invalid startHalf: ${String(startHalf)}`);
  const days = a.days;
  if (
    typeof days !== "number" || !Number.isFinite(days) || days <= 0 || days > 365 ||
    Math.abs(days * 2 - Math.round(days * 2)) > 1e-9 // 0.5 的整数倍
  ) {
    fail(ERROR_CODE.LEAVE_FIELDS_INVALID, `days must be multiple of 0.5 in (0, 365]: ${String(days)}`);
  }
  const reason = typeof a.reason === "string" ? a.reason.trim() : "";
  if (reason === "" || reason.length > 200) fail(ERROR_CODE.LEAVE_FIELDS_INVALID, "reason required (1~200 chars)");
  const useAnnualFirst = a.useAnnualFirst === true;

  const me = actorEmployeeOf(db, ctx);
  if (!me) fail(ERROR_CODE.LEAVE_EMPLOYEE_MISSING, "account not linked to employee");
  if (me.workStatus === "resigned") fail(ERROR_CODE.LEAVE_LEADER_INVALID, `resigned employee: ${me.id}`, me.id);
  if (me.leaderId === null) fail(ERROR_CODE.LEAVE_LEADER_INVALID, "leader not configured", me.id);
  const leader = db.employees.find((e) => e.id === me.leaderId);
  if (!leader) fail(ERROR_CODE.LEAVE_LEADER_INVALID, `leader not found: ${String(me.leaderId)}`, me.id);
  const leaderProblem = leaderCandidateProblem(db, leader, me.deptId, me.id);
  if (leaderProblem) fail(ERROR_CODE.LEAVE_LEADER_INVALID, leaderProblem, me.id);

  // 重叠判定（D11）：本人 pending/approved 请假单的半天格集合有交集即拒绝（rejected 不参与）
  const occupied = new Set<string>();
  for (const r of db.leaveRequests) {
    if (r.employeeId !== me.id) continue;
    if (r.status !== "pending" && r.status !== "approved") continue;
    for (const k of leaveOccupiedKeys(r.startDate, r.startHalf, r.days)) occupied.add(k);
  }
  const slots = leaveSlots(startDate, startHalf, days);
  if (slots.some((s) => occupied.has(`${s.date}:${s.half}`))) {
    fail(ERROR_CODE.LEAVE_OVERLAP, `leave overlaps existing request for ${me.id}`);
  }

  const range = leaveRangeOf(startDate, startHalf, days)!;
  db.seq.lv += 1;
  const id = `LV-${String(db.seq.lv).padStart(4, "0")}`;
  const row: LeaveRequest = {
    id,
    employeeId: me.id,
    employeeNo: me.employeeNo,
    employeeName: me.name,
    type,
    startDate,
    startHalf: startHalf as LeaveHalf,
    days,
    reason,
    useAnnualFirst,
    leaderId: leader.id,
    leaderName: leader.name,
    status: "pending",
    reviewedAt: null,
    submittedAt: nowMs,
    updatedAt: nowMs,
    startAt: range.startAt,
    endAt: range.endAt,
  };
  db.leaveRequests.push(row);
  return { id };
}

/** leave.audit：仅待审批且操作者为该单直属领导可裁决；通过→approved（年假/优先年假扣减，max 0）；驳回→rejected */
export function auditLeave(db: FactoryDb, ctx: CommandContext, args: unknown, nowMs: number): { id: string; status: LeaveStatus } {
  const a = (args ?? {}) as { id?: unknown; pass?: unknown };
  if (typeof a.pass !== "boolean") fail(ERROR_CODE.VALIDATION, "pass must be boolean");
  const id = typeof a.id === "string" ? a.id : "";
  const row = db.leaveRequests.find((r) => r.id === id);
  if (!row) fail(ERROR_CODE.NOT_FOUND, `leave not found: ${id}`, id);
  if (row.status !== "pending") fail(ERROR_CODE.LEAVE_APPROVAL_FORBIDDEN, `leave not pending: ${row.id}`, row.id);
  const me = actorEmployeeOf(db, ctx);
  if (!me || me.id !== row.leaderId || me.workStatus === "resigned") {
    fail(ERROR_CODE.LEAVE_APPROVAL_FORBIDDEN, "not the request's direct leader", row.id);
  }

  row.status = a.pass ? "approved" : "rejected";
  row.reviewedAt = nowMs;
  row.updatedAt = nowMs;
  if (a.pass && (row.type === "年假" || row.useAnnualFirst)) {
    const emp = db.employees.find((e) => e.id === row.employeeId);
    if (emp) emp.annualLeaveDays = Math.max(0, emp.annualLeaveDays - row.days); // 不会低于 0（用户裁决）
  }
  return { id: row.id, status: row.status };
}

/** leave.sync（D11）：按当前时间把员工在岗状态在 on_duty ↔ leave 间自动切换（resigned 不动；幂等）。
 *  返回 { changed, nextBoundaryAt }——后者给客户端排下一次切换定时器（"有请假单但还没到时间就写定时器"）。 */
export function syncLeaveWorkStatuses(db: FactoryDb, nowMs: number): { changed: number; nextBoundaryAt: number | null } {
  const activeIds = new Set<string>();
  for (const r of db.leaveRequests) {
    if (r.status === "approved" && isLeaveActiveAt(r, nowMs)) activeIds.add(r.employeeId);
  }
  let changed = 0;
  for (const e of db.employees) {
    if (e.workStatus === "resigned") continue; // 归档态不触碰
    const target: "leave" | "on_duty" = activeIds.has(e.id) ? "leave" : "on_duty";
    if (e.workStatus !== target) {
      e.workStatus = target;
      e.updatedAt = nowMs;
      changed += 1;
    }
  }
  return { changed, nextBoundaryAt: leaveNextBoundary(db.leaveRequests, nowMs) };
}

/** 直属领导变更/离职：把某员工作为申请人的全部 pending 请假单置为 invalidated，返回失效单号 */
export function invalidatePendingLeavesOfEmployee(db: FactoryDb, employeeId: string, nowMs: number): string[] {
  const ids: string[] = [];
  for (const row of db.leaveRequests) {
    if (row.employeeId !== employeeId || row.status !== "pending") continue;
    row.status = "invalidated";
    row.updatedAt = nowMs;
    ids.push(row.id);
  }
  return ids;
}

/** 领导离职/账户停用：把「等待该领导审批」的 pending 请假单置为 invalidated，按申请人分组返回单号 */
export function invalidatePendingLeavesAwaitingLeader(
  db: FactoryDb,
  leaderEmployeeId: string,
  nowMs: number,
): Array<{ employeeId: string; leaveIds: string[] }> {
  const groups = new Map<string, string[]>();
  for (const row of db.leaveRequests) {
    if (row.leaderId !== leaderEmployeeId || row.status !== "pending") continue;
    row.status = "invalidated";
    row.updatedAt = nowMs;
    const arr = groups.get(row.employeeId) ?? [];
    arr.push(row.id);
    groups.set(row.employeeId, arr);
  }
  return [...groups.entries()].map(([employeeId, leaveIds]) => ({ employeeId, leaveIds }));
}
