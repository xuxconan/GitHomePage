// D11 请假域（2026-12-27）：半天格纯函数 / leave.apply 校验与重叠 / 单级直属领导审批 /
// 年假扣减（终审一次、max 0）/ 通知 / leaveRequests 可见性（本人+递归下级）/ leaveProfiles /
// leave.sync 在岗状态同步与 nextBoundaryAt。
import { describe, expect, it } from "vitest";

import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { ERROR_CODE, isDomainError } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import {
  isLeaveActiveAt,
  leaveDayRanges,
  leaveNextBoundary,
  leaveRangeOf,
  leaveSlots,
  subordinateIdsOf,
} from "@/modules/Admin/modules/Server/core/domain/leave";
import { applyLeave, syncLeaveWorkStatuses } from "@/modules/Admin/modules/Server/core/services/leave.service";
import type { Employee, LeaveRequest } from "@/modules/Admin/modules/Server/core";
import { callAs, createTestCore, loginAs, readDataDb, SEED_ACCOUNTS, type TestHarness } from "./harness";

/** 本地时区时刻 */
const t = (y: number, mo: number, d: number, h = 0, mi = 0): number => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();

/** 前进时钟到指定时刻 */
function advanceTo(h: TestHarness, ts: number): void {
  const delta = ts - h.clock.now();
  if (delta > 0) h.clock.advance(delta);
}

/** 全字段合法入参（逐项校验用例在此基础上覆写字段）：张三（EE-0007）直属领导 孙七（EE-0003） */
const LEAVE_ARGS = {
  type: "事假",
  startDate: "2026-12-28", // 周一
  startHalf: "am",
  days: 1.5,
  reason: "回家办事",
  useAnnualFirst: false,
};

const employeesOnDisk = (h: TestHarness): Employee[] =>
  (readDataDb(h.storage) as unknown as { employees: Employee[] }).employees;

const employeeOf = (h: TestHarness, id: string): Employee => employeesOnDisk(h).find((e) => e.id === id)!;

// ── 1. 半天格纯函数 ──
describe("半天格纯函数（D11）", () => {
  it("leaveSlots：1.5 天（周一上午起）= 周一 AM/PM + 周二 AM；上午 09-12、下午 13-17", () => {
    const slots = leaveSlots("2026-12-28", "am", 1.5);
    expect(slots.map((s) => `${s.date}:${s.half}`)).toEqual(["2026-12-28:am", "2026-12-28:pm", "2026-12-29:am"]);
    expect(slots[0]).toMatchObject({ startAt: t(2026, 12, 28, 9), endAt: t(2026, 12, 28, 12) });
    expect(slots[1]).toMatchObject({ startAt: t(2026, 12, 28, 13), endAt: t(2026, 12, 28, 17) });
    expect(slots[2]).toMatchObject({ startAt: t(2026, 12, 29, 9), endAt: t(2026, 12, 29, 12) });
    const range = leaveRangeOf("2026-12-28", "am", 1.5)!;
    expect(range).toEqual({ startAt: t(2026, 12, 28, 9), endAt: t(2026, 12, 29, 12) });
  });

  it("跨周末跳过：2027-01-01（周五）下午起 1 天 = 周五 PM + 下周一 01-04 AM", () => {
    const slots = leaveSlots("2027-01-01", "pm", 1);
    expect(slots.map((s) => `${s.date}:${s.half}`)).toEqual(["2027-01-01:pm", "2027-01-04:am"]);
    const range = leaveRangeOf("2027-01-01", "pm", 1)!;
    expect(range).toEqual({ startAt: t(2027, 1, 1, 13), endAt: t(2027, 1, 4, 12) });
  });

  it("leaveDayRanges：同日 AM+PM 合并 09:00–17:00（午休不清状态）；跨周末断段", () => {
    const ranges = leaveDayRanges("2026-12-28", "am", 2);
    expect(ranges).toEqual([
      { startAt: t(2026, 12, 28, 9), endAt: t(2026, 12, 28, 17) },
      { startAt: t(2026, 12, 29, 9), endAt: t(2026, 12, 29, 17) },
    ]);
    const weekend = leaveDayRanges("2027-01-01", "pm", 1);
    expect(weekend).toEqual([
      { startAt: t(2027, 1, 1, 13), endAt: t(2027, 1, 1, 17) },
      { startAt: t(2027, 1, 4, 9), endAt: t(2027, 1, 4, 12) },
    ]);
  });

  it("isLeaveActiveAt：区间 [startAt, endAt) 左闭右开；单半天 12:00 后即恢复", () => {
    const halfDay = { startDate: "2026-12-28", startHalf: "am" as const, days: 0.5 };
    expect(isLeaveActiveAt(halfDay, t(2026, 12, 28, 8, 59))).toBe(false);
    expect(isLeaveActiveAt(halfDay, t(2026, 12, 28, 9, 0))).toBe(true);
    expect(isLeaveActiveAt(halfDay, t(2026, 12, 28, 11, 59))).toBe(true);
    expect(isLeaveActiveAt(halfDay, t(2026, 12, 28, 12, 0))).toBe(false);
    const fullDay = { startDate: "2026-12-28", startHalf: "am" as const, days: 1 };
    expect(isLeaveActiveAt(fullDay, t(2026, 12, 28, 12, 30))).toBe(true); // 午休期间仍请假
    expect(isLeaveActiveAt(fullDay, t(2026, 12, 28, 17, 0))).toBe(false);
  });

  it("leaveNextBoundary：取 > now 的最小边界（未到段 startAt / 活跃段 endAt），跨周末正确", () => {
    const req = (over: Partial<LeaveRequest>): LeaveRequest => ({
      id: "LV-0001", employeeId: "EE-0007", employeeNo: "", employeeName: "", type: "事假",
      startDate: "2026-12-28", startHalf: "am", days: 1, reason: "x", useAnnualFirst: false,
      leaderId: "EE-0003", leaderName: "", status: "approved", reviewedAt: 0, submittedAt: 0, updatedAt: 0,
      startAt: 0, endAt: 0, ...over,
    });
    const active = req({ startDate: "2026-12-28", startHalf: "am", days: 1 });
    expect(leaveNextBoundary([active], t(2026, 12, 28, 10))).toBe(t(2026, 12, 28, 17)); // 活跃 → 结束边界
    expect(leaveNextBoundary([active], t(2026, 12, 28, 18))).toBeNull(); // 已过 → 无边界
    const future = req({ startDate: "2026-12-29", startHalf: "pm", days: 0.5 });
    expect(leaveNextBoundary([future], t(2026, 12, 28, 10))).toBe(t(2026, 12, 29, 13)); // 未到 → 开始边界
    expect(leaveNextBoundary([future], t(2026, 12, 29, 14))).toBe(t(2026, 12, 29, 17)); // 活跃 → 结束边界
    expect(leaveNextBoundary([req({ status: "pending" }), req({ status: "rejected" })], t(2026, 12, 28, 10))).toBeNull(); // 仅 approved 参与
  });

  it("subordinateIdsOf：按 leaderId 链递归全部间接下级（带环路防护、不含本人）", () => {
    const db = buildSeedDb();
    // D12 修订种子：厂长 EE-0001 为根，全部其余员工均在其下级树中
    const root = subordinateIdsOf(db.employees, "EE-0001");
    expect(root.size).toBe(17);
    expect(root.has("EE-0001")).toBe(false);
    const sun = subordinateIdsOf(db.employees, "EE-0003"); // 孙七 → 张三
    expect([...sun]).toEqual(["EE-0007"]);
    const wujiu = subordinateIdsOf(db.employees, "EE-0005"); // 吴九 → 王五
    expect([...wujiu]).toEqual(["EE-0009"]);
    expect(wujiu.has("EE-0011")).toBe(false);
  });
});

// ── 2. leave.apply 校验与重叠 ──
describe("leave.apply（D11）", () => {
  it("合法提交：落单 pending + 申请人/直属领导快照 + startAt/endAt 快照 + 通知直属领导", async () => {
    const h = createTestCore();
    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk); // 张三 EE-0007 → 直属领导 孙七 EE-0003
    const r = await callAs(h.core, zhang, "leave.apply", LEAVE_ARGS);
    expect(r.body?.code).toBe(0);
    expect(r.body?.data).toEqual({ id: "LV-0001" });
    const db = readDataDb(h.storage) as unknown as { leaveRequests: LeaveRequest[] };
    expect(db.leaveRequests).toHaveLength(1);
    expect(db.leaveRequests[0]).toMatchObject({
      id: "LV-0001",
      employeeId: "EE-0007",
      employeeName: "张三",
      employeeNo: "EMP197001010007",
      type: "事假",
      startDate: "2026-12-28",
      startHalf: "am",
      days: 1.5,
      reason: "回家办事",
      useAnnualFirst: false,
      leaderId: "EE-0003",
      leaderName: "孙七",
      status: "pending",
      reviewedAt: null,
      startAt: t(2026, 12, 28, 9),
      endAt: t(2026, 12, 29, 12),
    });

    const sun = await loginAs(h.core, SEED_ACCOUNTS.erpAdmin); // 孙七 U-003 收通知
    const notifs = (await callAs(h.core, sun, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(notifs.some((n) => n.title === "张三 提交了请假申请（LV-0001），请审批")).toBe(true);
  });

  it("字段校验矩阵：类型/工作日/时段/0.5 倍数/范围/事由 各自 8028，零副作用", async () => {
    const h = createTestCore();
    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const cases: Array<Record<string, unknown>> = [
      { ...LEAVE_ARGS, type: "调休假" },
      { ...LEAVE_ARGS, startDate: "2026-12-27" }, // 周日
      { ...LEAVE_ARGS, startDate: "2026-02-30" }, // 不存在日期
      { ...LEAVE_ARGS, startDate: "2026/12/28" },
      { ...LEAVE_ARGS, startHalf: "noon" },
      { ...LEAVE_ARGS, days: 0 },
      { ...LEAVE_ARGS, days: -0.5 },
      { ...LEAVE_ARGS, days: 0.3 },
      { ...LEAVE_ARGS, days: 400 },
      { ...LEAVE_ARGS, reason: "" },
      { ...LEAVE_ARGS, reason: "x".repeat(201) },
    ];
    for (const args of cases) {
      expect((await callAs(h.core, zhang, "leave.apply", args)).body?.code).toBe(ERROR_CODE.LEAVE_FIELDS_INVALID);
    }
    expect((readDataDb(h.storage) as unknown as { leaveRequests: unknown[] }).leaveRequests).toHaveLength(0);
  });

  it("未关联员工 / 未配置直属领导：8032 / 8030", async () => {
    // 8032：直接以未关联员工的会话调用服务函数
    const db = buildSeedDb();
    const ghost = { id: "U-999", username: "ghost", displayName: "幽灵", roleIds: [], permissions: [], dataScope: "all" as const, level: 1 };
    try {
      applyLeave(db, { user: ghost }, LEAVE_ARGS, t(2026, 12, 28, 8));
      throw new Error("should have thrown");
    } catch (e) {
      expect(isDomainError(e) && e.code).toBe(ERROR_CODE.LEAVE_EMPLOYEE_MISSING);
    }

    // 8030：user.create 生成的待分配档案 leaderId 为 null → 提交请假被拒
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const created = await callAs(h.core, admin, "user.create", {
      username: "noleader", password: "123456", displayName: "无领导", phone: "18500000099", roleIds: ["role-erp-clerk"], // 持 ESS 权限（可调用 leave.apply）但档案未设直属领导
    });
    expect(created.body?.code).toBe(0);
    const nl = await loginAs(h.core, { username: "noleader", password: "123456", phone: "18500000099" });
    const r = await callAs(h.core, nl, "leave.apply", LEAVE_ARGS);
    expect(r.body?.code).toBe(ERROR_CODE.LEAVE_LEADER_INVALID);
  });

  it("重叠：pending 命中拒绝；相邻不重叠允许；rejected 不拦；approved 命中拒绝；他人员工互不影响", async () => {
    const h = createTestCore();
    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const sun = await loginAs(h.core, SEED_ACCOUNTS.erpAdmin);
    // 1.5 天（周一 AM 起）占 周一AM/周一PM/周二AM
    expect((await callAs(h.core, zhang, "leave.apply", LEAVE_ARGS)).body?.code).toBe(0);
    // 周一 PM 重叠（pending）
    expect((await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, startHalf: "pm", days: 0.5 })).body?.code).toBe(
      ERROR_CODE.LEAVE_OVERLAP,
    );
    // 周二 PM 不重叠 → 允许
    const second = await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, startDate: "2026-12-29", startHalf: "pm", days: 0.5 });
    expect(second.body?.code).toBe(0);
    // 驳回后同格可再申请
    expect((await callAs(h.core, sun, "leave.audit", { id: "LV-0002", pass: false })).body?.code).toBe(0);
    expect((await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, startDate: "2026-12-29", startHalf: "pm", days: 0.5 })).body?.code).toBe(0);
    // 通过后同格仍拦截（approved 参与重叠；且已占用的 LV-0001 也拦截）
    expect((await callAs(h.core, sun, "leave.audit", { id: "LV-0003", pass: true })).body?.code).toBe(0);
    expect((await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, startDate: "2026-12-29", startHalf: "pm", days: 0.5 })).body?.code).toBe(
      ERROR_CODE.LEAVE_OVERLAP,
    );
    expect((await callAs(h.core, zhang, "leave.apply", LEAVE_ARGS)).body?.code).toBe(ERROR_CODE.LEAVE_OVERLAP);
    // 他人员工同一时段可申请
    const he = await loginAs(h.core, SEED_ACCOUNTS.hrAdmin); // 何敏 EE-0010
    expect((await callAs(h.core, he, "leave.apply", LEAVE_ARGS)).body?.code).toBe(0);
  });
});

// ── 3. 单级直属领导审批 / 通知 / 可见性 / leaveProfiles ──
describe("leave.audit 单级直属领导审批与查询可见性（D11）", () => {
  it("仅直属领导可审批；非直属领导（含间接上级/本人）8031；通过/驳回通知申请人；重复裁决 8031", async () => {
    const h = createTestCore();
    const su = await loginAs(h.core, SEED_ACCOUNTS.hrAssistant); // 苏晓 EE-0011，直属领导 何敏 EE-0010
    const he = await loginAs(h.core, SEED_ACCOUNTS.hrAdmin); // 何敏 U-010
    const zhao = await loginAs(h.core, SEED_ACCOUNTS.opsManager); // 赵六 U-002（何敏的上级，非直属领导）
    expect((await callAs(h.core, su, "leave.apply", LEAVE_ARGS)).body?.code).toBe(0);

    // 非直属领导不可审批：本人、间接上级、无关人员
    expect((await callAs(h.core, su, "leave.audit", { id: "LV-0001", pass: true })).body?.code).toBe(ERROR_CODE.LEAVE_APPROVAL_FORBIDDEN);
    expect((await callAs(h.core, zhao, "leave.audit", { id: "LV-0001", pass: true })).body?.code).toBe(ERROR_CODE.LEAVE_APPROVAL_FORBIDDEN);
    expect((await callAs(h.core, zhao, "leave.audit", { id: "LV-0001", pass: "yes" })).body?.code).toBe(1005);
    expect((await callAs(h.core, he, "leave.audit", { id: "LV-9999", pass: true })).body?.code).toBe(1004);

    // 直属领导通过
    expect((await callAs(h.core, he, "leave.audit", { id: "LV-0001", pass: true })).body?.code).toBe(0);
    const row = (readDataDb(h.storage) as unknown as { leaveRequests: LeaveRequest[] }).leaveRequests[0]!;
    expect(row.status).toBe("approved");
    expect(row.reviewedAt).not.toBeNull();
    expect((await callAs(h.core, he, "leave.audit", { id: "LV-0001", pass: false })).body?.code).toBe(ERROR_CODE.LEAVE_APPROVAL_FORBIDDEN); // 已终审

    // 申请人收通过通知
    const suNotifs = (await callAs(h.core, su, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(suNotifs.some((n) => n.title === "请假申请（LV-0001）已审批通过")).toBe(true);
    // 上级（赵六）未收审批结果通知（只通知直属领导/申请人）
    const zhaoNotifs = (await callAs(h.core, zhao, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(zhaoNotifs.some((n) => n.title.includes("LV-0001"))).toBe(false);

    // 驳回流
    expect((await callAs(h.core, su, "leave.apply", { ...LEAVE_ARGS, startDate: "2027-01-04" })).body?.code).toBe(0);
    expect((await callAs(h.core, he, "leave.audit", { id: "LV-0002", pass: false })).body?.code).toBe(0);
    expect((readDataDb(h.storage) as unknown as { leaveRequests: LeaveRequest[] }).leaveRequests[1]!.status).toBe("rejected");
    const suNotifs2 = (await callAs(h.core, su, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(suNotifs2.some((n) => n.title === "请假申请（LV-0002）已被驳回")).toBe(true);
  });

  it("列表可见性：本人 + 下级（leaderId 链递归）；无关员工不可见；leaveProfiles 返回本人上下文", async () => {
    const h = createTestCore();
    const su = await loginAs(h.core, SEED_ACCOUNTS.hrAssistant); // 苏晓被查看对象
    const he = await loginAs(h.core, SEED_ACCOUNTS.hrAdmin); // 何敏（直属）
    const zhao = await loginAs(h.core, SEED_ACCOUNTS.opsManager); // 赵六（间接）
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin); // 超级管理员（赵六的领导 → 间接）
    const wu = await loginAs(h.core, SEED_ACCOUNTS.plmAdmin); // 吴九（无关）
    expect((await callAs(h.core, su, "leave.apply", LEAVE_ARGS)).body?.code).toBe(0);

    const listOf = async (token: string): Promise<LeaveRequest[]> =>
      (await callAs(h.core, token, "query.list", { resource: "leaveRequests", sort: { field: "submittedAt", order: "desc" } }))
        .body!.data as LeaveRequest[];
    expect((await listOf(su)).map((r) => r.id)).toEqual(["LV-0001"]); // 本人
    expect((await listOf(he)).map((r) => r.id)).toEqual(["LV-0001"]); // 直属领导
    expect(await listOf(zhao)).toEqual([]); // D12 修订种子：赵六不再在人事链上
    expect((await listOf(admin)).map((r) => r.id)).toEqual(["LV-0001"]); // 更上层（何敏→厂长，递归）
    expect(await listOf(wu)).toEqual([]); // 无关员工看不到

    // leaveProfiles：当前员工剩余年假 + 直属领导姓名 + 部门名
    const profile = (await callAs(h.core, su, "query.list", { resource: "leaveProfiles" })).body!.data as Array<Record<string, unknown>>;
    expect(profile).toEqual([{
      employeeId: "EE-0011",
      employeeNo: "EMP197001010011",
      name: "苏晓",
      deptName: "人事部",
      annualLeaveDays: 10,
      leaderId: "EE-0010",
      leaderName: "何敏",
    }]);
  });
});

// ── 4. 年假扣减 ──
describe("年假扣减（D11）", () => {
  it("终审通过一次：年假类型与勾选优先年假都扣，普通假不扣，不足扣到 0，驳回不扣，重复裁决无效不重复扣", async () => {
    const h = createTestCore();
    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk); // 张三 EE-0007 初始 10 天
    const sun = await loginAs(h.core, SEED_ACCOUNTS.erpAdmin);
    const audit = (id: string, pass: boolean) => callAs(h.core, sun, "leave.audit", { id, pass });

    // 1) 年假类型 1.5 天 → 10 → 8.5
    await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, type: "年假" });
    await audit("LV-0001", true);
    expect(employeeOf(h, "EE-0007").annualLeaveDays).toBe(8.5);
    // 2) 事假 + 优先使用年假 1 天 → 7.5
    await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, type: "事假", startDate: "2026-12-30", startHalf: "am", days: 1, useAnnualFirst: true });
    await audit("LV-0002", true);
    expect(employeeOf(h, "EE-0007").annualLeaveDays).toBe(7.5);
    // 3) 事假未勾选优先年假 → 不扣（仍 7.5）
    await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, type: "病假", startDate: "2026-12-31", startHalf: "am", days: 1, useAnnualFirst: false });
    await audit("LV-0003", true);
    expect(employeeOf(h, "EE-0007").annualLeaveDays).toBe(7.5);
    // 4) 20 天年假 → max(0, 7.5-20) = 0
    await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, type: "年假", startDate: "2027-01-04", startHalf: "am", days: 20 });
    await audit("LV-0004", true);
    expect(employeeOf(h, "EE-0007").annualLeaveDays).toBe(0);
    // 5) 驳回不扣
    await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, type: "年假", startDate: "2027-02-01", startHalf: "am", days: 1 });
    await audit("LV-0005", false);
    expect(employeeOf(h, "EE-0007").annualLeaveDays).toBe(0);
    // 6) 审批不改在岗状态（由 leave.sync 负责）
    expect(employeeOf(h, "EE-0007").workStatus).toBe("on_duty");
  });
});

// ── 5. leave.sync 在岗状态同步 ──
describe("leave.sync 在岗状态同步与 nextBoundaryAt（D11）", () => {
  it("活跃请假 → on_duty→leave；结束 → 恢复 on_duty；未来请假返回开始边界；幂等；不进审计日志", async () => {
    const h = createTestCore();
    advanceTo(h, t(2026, 12, 28, 10, 0)); // 周一 10:00（处于 09-12 上午格内）
    let admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    let zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    let sun = await loginAs(h.core, SEED_ACCOUNTS.erpAdmin);

    // 申请并审批通过：周一全天 1 天（09:00–17:00 活跃段；不跨到周二）
    await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, days: 1 });
    await callAs(h.core, sun, "leave.audit", { id: "LV-0001", pass: true });
    expect(employeeOf(h, "EE-0007").workStatus).toBe("on_duty"); // sync 前尚未切换

    const logsBefore = ((readDataDb(h.storage) as unknown as { operationLogs: unknown[] }).operationLogs).length;
    const r1 = await callAs(h.core, admin, "leave.sync");
    expect(r1.body?.code).toBe(0);
    expect(r1.body!.data).toEqual({ changed: 1, nextBoundaryAt: t(2026, 12, 28, 17) });
    expect(employeeOf(h, "EE-0007").workStatus).toBe("leave"); // 已落盘（写方法）
    // 幂等 & 不进审计面
    const r1b = await callAs(h.core, admin, "leave.sync");
    expect(r1b.body!.data).toEqual({ changed: 0, nextBoundaryAt: t(2026, 12, 28, 17) });
    expect(((readDataDb(h.storage) as unknown as { operationLogs: unknown[] }).operationLogs).length).toBe(logsBefore);

    // 17:00 后 → 恢复在岗，无后续边界（时钟跳过 8 小时，token TTL 2h 已过期 → 重新登录）
    advanceTo(h, t(2026, 12, 28, 18, 0));
    admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    sun = await loginAs(h.core, SEED_ACCOUNTS.erpAdmin);
    const r2 = await callAs(h.core, admin, "leave.sync");
    expect(r2.body!.data).toEqual({ changed: 1, nextBoundaryAt: null });
    expect(employeeOf(h, "EE-0007").workStatus).toBe("on_duty");

    // 未来请假：12-29 上午 0.5 天 → 当前无变化，返回开始边界 09:00
    await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, startDate: "2026-12-29", startHalf: "am", days: 0.5 });
    await callAs(h.core, sun, "leave.audit", { id: "LV-0002", pass: true });
    const r3 = await callAs(h.core, admin, "leave.sync");
    expect(r3.body!.data).toEqual({ changed: 0, nextBoundaryAt: t(2026, 12, 29, 9) });

    // 到点（09:01）→ 切换请假，下一界 = 12:00（跨夜 token 过期 → 重新登录）
    advanceTo(h, t(2026, 12, 29, 9, 1));
    admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const r4 = await callAs(h.core, admin, "leave.sync");
    expect(r4.body!.data).toEqual({ changed: 1, nextBoundaryAt: t(2026, 12, 29, 12) });
    expect(employeeOf(h, "EE-0007").workStatus).toBe("leave");

    // 12:01 → 恢复在岗（3 小时后 token 过期 → 重新登录）
    advanceTo(h, t(2026, 12, 29, 12, 1));
    admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const r5 = await callAs(h.core, admin, "leave.sync");
    expect(r5.body!.data).toEqual({ changed: 1, nextBoundaryAt: null });
    expect(employeeOf(h, "EE-0007").workStatus).toBe("on_duty");
  });

  it("resigned 不被动（即使有活跃已通过请假单）", () => {
    const db = buildSeedDb();
    const emp = db.employees.find((e) => e.id === "EE-0007")!;
    emp.workStatus = "resigned";
    db.leaveRequests.push({
      id: "LV-0001", employeeId: "EE-0007", employeeNo: "", employeeName: "", type: "事假",
      startDate: "2026-12-28", startHalf: "am", days: 1, reason: "x", useAnnualFirst: false,
      leaderId: "EE-0003", leaderName: "", status: "approved", reviewedAt: 0, submittedAt: 0, updatedAt: 0,
      startAt: t(2026, 12, 28, 9), endAt: t(2026, 12, 29, 12),
    });
    const res = syncLeaveWorkStatuses(db, t(2026, 12, 28, 10));
    expect(res.changed).toBe(0);
    expect(emp.workStatus).toBe("resigned");
  });
});

describe("D12 修订：直属领导变更/离职 → pending 请假单失效与通知", () => {
  it("领导变更：仅 pending 失效并通知重新申请，approved 保持有效；失效后可立即重新申请", async () => {
    const h = createTestCore();
    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk); // 张三 EE-0007 → 直属领导 孙七 EE-0003
    const sun = await loginAs(h.core, SEED_ACCOUNTS.erpAdmin); // 孙七
    expect((await callAs(h.core, zhang, "leave.apply", LEAVE_ARGS)).body?.code).toBe(0); // LV-0001 pending
    expect((await callAs(h.core, zhang, "leave.apply", {
      ...LEAVE_ARGS, startDate: "2027-01-04", startHalf: "am", days: 1,
    })).body?.code).toBe(0); // LV-0002 pending
    expect((await callAs(h.core, sun, "leave.audit", { id: "LV-0002", pass: true })).body?.code).toBe(0); // 已通过

    // HR 提案把张三的直属领导改为 EE-0001 厂长，审批通过
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    expect((await callAs(h.core, admin, "emp.update", {
      id: "EE-0007", name: "张三", pinyin: "zhangsan", phone: "18500000006", deptId: "DEP-03", positionId: "POS-04",
      address: "无锡市新吴区长江路 21 号", age: 32, gender: "male", salary: 9800,
      certificates: [], education: "本科", leaderId: "EE-0001",
    })).body?.code).toBe(0);
    const audit = await callAs(h.core, admin, "emp.audit", { id: "EE-0007", pass: true });
    expect(audit.body?.code).toBe(0);
    expect(audit.body?.data).toMatchObject({ invalidatedLeaveIds: ["LV-0001"] });

    const rows = (readDataDb(h.storage) as unknown as { leaveRequests: LeaveRequest[] }).leaveRequests;
    expect(rows.find((r) => r.id === "LV-0001")?.status).toBe("invalidated");
    expect(rows.find((r) => r.id === "LV-0002")?.status).toBe("approved"); // approved 不失效
    const notifs = (await callAs(h.core, zhang, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(notifs.some((n) => n.title.includes("直属领导已变更为 超级管理员") && n.title.includes("LV-0001") && n.title.includes("已失效"))).toBe(true);

    // 失效单不再占重叠格：可立即按原时间重新申请（新领导快照 EE-0001）
    expect((await callAs(h.core, zhang, "leave.apply", LEAVE_ARGS)).body?.code).toBe(0);
    const latest = (readDataDb(h.storage) as unknown as { leaveRequests: LeaveRequest[] }).leaveRequests.at(-1)!;
    expect(latest).toMatchObject({ id: "LV-0003", status: "pending", leaderId: "EE-0001", leaderName: "超级管理员" });
  });

  it("领导被辞退：其待审批请假单失效并通知申请人；领导账户停用；申请人重新申请因领导离职被拒 8030", async () => {
    const h = createTestCore();
    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk); // 张三 → 孙七 EE-0003
    expect((await callAs(h.core, zhang, "leave.apply", LEAVE_ARGS)).body?.code).toBe(0); // LV-0001 pending 给孙七
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    expect((await callAs(h.core, admin, "emp.dismiss", { id: "EE-0003" })).body?.code).toBe(0);
    const audit = await callAs(h.core, admin, "emp.audit", { id: "EE-0003", pass: true });
    expect(audit.body?.code).toBe(0);
    const db = readDataDb(h.storage) as unknown as {
      leaveRequests: LeaveRequest[]; users: Array<{ id: string; deleted: boolean }>; employees: Employee[];
    };
    expect(db.leaveRequests[0]!.status).toBe("invalidated");
    expect(db.users.find((u) => u.id === "U-003")?.deleted).toBe(true);
    expect(db.employees.find((e) => e.id === "EE-0003")).toMatchObject({ workStatus: "resigned", userId: null });
    const notifs = (await callAs(h.core, zhang, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(notifs.some((n) => n.title.includes("直属领导已离职") && n.title.includes("LV-0001"))).toBe(true);
    // 张三 leaderId 仍指向已离职的孙七 → 重新申请被 8030 拦截（需人事调整直属领导）
    expect((await callAs(h.core, zhang, "leave.apply", { ...LEAVE_ARGS, startDate: "2027-01-04" })).body?.code).toBe(8030);
  });
});
