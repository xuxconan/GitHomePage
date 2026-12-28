// ESS 请假域视图（D11）：申请页（剩余年假 / 直属领导审批留空占位 / 预检 / 提交参数与跳转）/
// 列表页（本人+下级行渲染；可审批行点击进审批页 vs 只读详情抽屉 / 发起请假）/
// 审批页（通过/驳回调用 AuditLeave、驳回确认弹窗、非直属领导不可审批提示、缺失单据提示）/ 清理链。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import type { Directive, DirectiveBinding } from "vue";

import Apply from "@/modules/Admin/modules/ESS/modules/Leave/views/Apply.vue";
import List from "@/modules/Admin/modules/ESS/modules/Leave/views/List.vue";
import Approve from "@/modules/Admin/modules/ESS/modules/Leave/views/Approve.vue";
import LeaveController from "@/modules/Admin/modules/ESS/modules/Leave/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { LeaveProfile, LeaveRequest } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/ESS/modules/Leave/apis", () => ({
  QueryLeaveProfile: vi.fn(),
  QueryLeaveRequests: vi.fn(),
  ApplyLeave: vi.fn(),
  AuditLeave: vi.fn(),
  SyncLeaveStatus: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ESS/modules/Leave/apis";

const T0 = 1_700_000_000_000;

const PROFILE: LeaveProfile = {
  employeeId: "EE-0011", employeeNo: "EMP197001010011", name: "苏晓", deptName: "人事部",
  annualLeaveDays: 10, leaderId: "EE-0010", leaderName: "何敏",
};

const LEADER_PROFILE: LeaveProfile = {
  employeeId: "EE-0010", employeeNo: "EMP197001010010", name: "何敏", deptName: "人事部",
  annualLeaveDays: 10, leaderId: "EE-0002", leaderName: "赵六",
};

const PENDING_REQ: LeaveRequest = {
  id: "LV-0001", employeeId: "EE-0011", employeeNo: "EMP197001010011", employeeName: "苏晓",
  type: "事假", startDate: "2026-12-28", startHalf: "am", days: 1.5, reason: "回家办事", useAnnualFirst: false,
  leaderId: "EE-0010", leaderName: "何敏", status: "pending", reviewedAt: null,
  submittedAt: T0, updatedAt: T0, startAt: T0, endAt: T0 + 1,
};

const APPROVED_REQ: LeaveRequest = {
  ...PENDING_REQ, id: "LV-0000", startDate: "2026-12-21", status: "approved", reviewedAt: T0 + 1000,
};

/** 按授权清单显隐的 v-perm 指令桩 */
function permOf(granted: readonly string[]): Directive<HTMLElement, string> {
  return {
    mounted(el: HTMLElement, binding: DirectiveBinding<string>): void {
      if (!granted.includes("*") && !granted.includes(binding.value)) el.parentNode?.removeChild(el);
    },
  };
}

function resetModel(): void {
  const c = LeaveController.Inst;
  c.Profile = null;
  c.Requests = [];
  c.LeaveType = "";
  c.StartDate = "";
  c.StartHalf = "am";
  c.Days = "1";
  c.Reason = "";
  c.UseAnnualFirst = false;
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/ess/leave/apply", name: "ess-leave-apply", component: Apply },
      { path: "/admin/ess/leave/list", name: "ess-leave-list", component: List },
      { path: "/admin/ess/leave/approve", name: "ess-leave-approve", component: Approve },
    ],
  });
}

type VueComp = Parameters<typeof mount>[0];
async function mountAt(component: VueComp, path: string, perms: readonly string[] = ["*"]) {
  const router = freshRouter();
  await router.push(path);
  await router.isReady();
  const wrapper = mount(component as never, {
    global: { plugins: [router], directives: { perm: permOf(perms) }, stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("ESS 请假申请页（D11）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryLeaveProfile).mockResolvedValue({ code: 0, data: [PROFILE] });
    vi.mocked(apis.QueryLeaveRequests).mockResolvedValue({ code: 0, data: [] });
    vi.mocked(apis.ApplyLeave).mockResolvedValue({ code: 0, data: { id: "LV-0002" } });
    vi.mocked(apis.AuditLeave).mockResolvedValue({ code: 0, data: { id: "LV-0001", status: "approved" } });
    useToasts().items.length = 0;
    resetModel();
  });

  it("展示剩余年假与直属领导审批留空占位；填表提交 → ApplyLeave 参数正确并跳转列表", async () => {
    const { wrapper, router } = await mountAt(Apply, "/admin/ess/leave/apply");
    expect(wrapper.text()).toContain("剩余年假：10 天");
    expect(wrapper.find(".leave-approval").text()).toContain("直属领导审批");
    expect(wrapper.find(".leave-approval__leader").text()).toBe("何敏");
    expect(wrapper.find(".leave-approval__result").text()).toBe(""); // 审批结果留空占位（不可操作）
    expect(wrapper.find(".leave-approval").findAll("button")).toHaveLength(0);
    // 类型下拉为扩展 9 类
    const types = wrapper.findAll('select[aria-label="请假类型"] option').map((o) => o.text());
    expect(types).toEqual(["请选择请假类型", "事假", "病假", "年假", "婚假", "产假", "陪产假", "丧假", "调休", "其他"]);

    await wrapper.find('select[aria-label="请假类型"]').setValue("事假");
    await wrapper.find('input[aria-label="开始日期"]').setValue("2026-12-28");
    await wrapper.find('select[aria-label="开始时段"]').setValue("pm");
    await wrapper.find('input[aria-label="请假时长"]').setValue("1.5");
    await wrapper.find('textarea[aria-label="请假事由"]').setValue("  回家办事  ");
    await wrapper.find(".leave-check input").setValue(true);
    await wrapper.find(".leave-submit").trigger("click");
    await flushPromises();

    expect(vi.mocked(apis.ApplyLeave)).toHaveBeenCalledWith({
      type: "事假",
      startDate: "2026-12-28",
      startHalf: "pm",
      days: 1.5,
      reason: "回家办事",
      useAnnualFirst: true,
    });
    expect(useToasts().items.some((t) => t.message === "请假申请已提交，等待直属领导审批")).toBe(true);
    expect(router.currentRoute.value.name).toBe("ess-leave-list");
    wrapper.unmount();
  });

  it("预检拦截：未选类型/周末开始日期/非法时长/空事由 → 不调 api；未配置直属领导禁用提交", async () => {
    const { wrapper } = await mountAt(Apply, "/admin/ess/leave/apply");
    // 未选类型
    await wrapper.find(".leave-submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ApplyLeave)).not.toHaveBeenCalled();
    expect(useToasts().items.at(-1)?.message).toBe("请选择请假类型");

    await wrapper.find('select[aria-label="请假类型"]').setValue("事假");
    await wrapper.find('input[aria-label="开始日期"]').setValue("2026-12-27"); // 周日
    await wrapper.find('textarea[aria-label="请假事由"]').setValue("x");
    await wrapper.find(".leave-submit").trigger("click");
    await flushPromises();
    expect(useToasts().items.at(-1)?.message).toBe("开始日期不能是周末（双休）");

    await wrapper.find('input[aria-label="开始日期"]').setValue("2026-12-28");
    await wrapper.find('input[aria-label="请假时长"]').setValue("0.3"); // 非 0.5 倍数
    await wrapper.find(".leave-submit").trigger("click");
    await flushPromises();
    expect(useToasts().items.at(-1)?.message).toBe("请假时长须为 0.5 的整数倍且大于 0");

    await wrapper.find('input[aria-label="请假时长"]').setValue("1");
    await wrapper.find('textarea[aria-label="请假事由"]').setValue("   ");
    await wrapper.find(".leave-submit").trigger("click");
    await flushPromises();
    expect(useToasts().items.at(-1)?.message).toBe("请填写请假事由（1~200 字）");
    expect(vi.mocked(apis.ApplyLeave)).not.toHaveBeenCalled();
    wrapper.unmount();

    // 未配置直属领导：提示 + 提交禁用
    vi.mocked(apis.QueryLeaveProfile).mockResolvedValue({ code: 0, data: [{ ...PROFILE, leaderId: "", leaderName: "" }] });
    const noLeader = await mountAt(Apply, "/admin/ess/leave/apply");
    expect(noLeader.wrapper.text()).toContain("未配置直属领导");
    expect((noLeader.wrapper.find(".leave-submit").element as HTMLButtonElement).disabled).toBe(true);
    noLeader.wrapper.unmount();
  });
});

describe("ESS 请假单列表页（D11）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryLeaveProfile).mockResolvedValue({ code: 0, data: [LEADER_PROFILE] });
    vi.mocked(apis.QueryLeaveRequests).mockResolvedValue({ code: 0, data: [PENDING_REQ, APPROVED_REQ] });
    useToasts().items.length = 0;
    resetModel();
    const c = LeaveController.Inst;
    c.Profile = null;
  });

  it("未配置直属领导（超管/厂长）隐藏「发起请假」按钮（D12）", async () => {
    vi.mocked(apis.QueryLeaveProfile).mockResolvedValue({ code: 0, data: [{ ...LEADER_PROFILE, leaderId: "", leaderName: "" }] });
    const { wrapper } = await mountAt(List, "/admin/ess/leave/list");
    expect(wrapper.find(".doc-list__new").exists()).toBe(false);
    wrapper.unmount();
  });

  it("渲染本人及下级请假单；可审批行点击进审批页，不可审批行打开详情抽屉；发起请假跳申请页", async () => {
    // 注意：页面控制器的 profile 由页面 LoadOverview 装载（LEADER_PROFILE：何敏，是 PENDING_REQ 的直属领导）
    const { wrapper, router } = await mountAt(List, "/admin/ess/leave/list");
    expect(wrapper.text()).toContain("我的剩余年假：10 天");
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("LV-0001");
    expect(rows[0]!.text()).toContain("苏晓（EMP197001010011）");
    expect(rows[0]!.text()).toContain("2026-12-28 上午");
    expect(rows[0]!.text()).toContain("1.5 天");
    expect(rows[0]!.text()).toContain("待审批");

    // 可审批行（pending 且本人为直属领导）→ 审批页
    await rows[0]!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("ess-leave-approve");
    expect(router.currentRoute.value.query.id).toBe("LV-0001");

    // 回到列表测不可审批行（已通过）→ 只读详情抽屉
    await router.push("/admin/ess/leave/list");
    await flushPromises();
    const rows2 = wrapper.findAll(".data-table__row");
    await rows2[1]!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("ess-leave-list");
    expect(wrapper.find(".detail-drawer").text()).toContain("回家办事");
    expect(wrapper.find(".detail-drawer").text()).toContain("已通过");

    // 发起请假
    await wrapper.find(".filter-bar__btn").exists();
    await wrapper.find(".doc-list__new").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("ess-leave-apply");
    wrapper.unmount();
  });
});

describe("ESS 请假审批页（D11）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryLeaveProfile).mockResolvedValue({ code: 0, data: [LEADER_PROFILE] });
    vi.mocked(apis.QueryLeaveRequests).mockResolvedValue({ code: 0, data: [PENDING_REQ] });
    vi.mocked(apis.AuditLeave).mockResolvedValue({ code: 0, data: { id: "LV-0001", status: "approved" } });
    useToasts().items.length = 0;
    resetModel();
  });

  it("直属领导视角：显示详情与 通过/驳回；通过调用 AuditLeave 并回列表", async () => {
    const { wrapper, router } = await mountAt(Approve, "/admin/ess/leave/approve?id=LV-0001");
    expect(wrapper.text()).toContain("LV-0001");
    expect(wrapper.text()).toContain("苏晓");
    expect(wrapper.text()).toContain("回家办事");
    expect(wrapper.findAll(".doc-list__op").map((b) => b.text())).toContain("通过");
    expect(wrapper.findAll(".doc-list__op").map((b) => b.text())).toContain("驳回");
    const passBtn = wrapper.findAll(".leave-approve-ops .doc-list__op")[0]!;
    expect(passBtn.text()).toBe("通过");
    await passBtn.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.AuditLeave)).toHaveBeenCalledWith("LV-0001", true);
    expect(useToasts().items.some((t) => t.message === "已通过请假申请")).toBe(true);
    expect(router.currentRoute.value.name).toBe("ess-leave-list");
    wrapper.unmount();
  });

  it("驳回走确认弹窗 → AuditLeave(id,false)；非直属领导无按钮并提示不可审批；缺失单据提示", async () => {
    const { wrapper, router } = await mountAt(Approve, "/admin/ess/leave/approve?id=LV-0001");
    await wrapper.findAll(".leave-approve-ops .doc-list__op")[1]!.trigger("click"); // 驳回
    await flushPromises();
    expect(wrapper.text()).toContain("驳回请假申请");
    const confirm = wrapper.findAll(".form-dialog__btn--primary");
    await confirm[confirm.length - 1]!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.AuditLeave)).toHaveBeenCalledWith("LV-0001", false);
    expect(useToasts().items.some((t) => t.message === "已驳回请假申请")).toBe(true);
    expect(router.currentRoute.value.name).toBe("ess-leave-list");
    wrapper.unmount();

    // 非直属领导视角（苏晓本人）：无审批按钮 + 提示
    resetModel();
    vi.mocked(apis.QueryLeaveProfile).mockResolvedValue({ code: 0, data: [PROFILE] });
    const other = await mountAt(Approve, "/admin/ess/leave/approve?id=LV-0001");
    expect(other.wrapper.find(".leave-approve-ops").exists()).toBe(false);
    expect(other.wrapper.text()).toContain("您不可审批该请假单");
    other.wrapper.unmount();

    // 缺失 id / 不存在
    resetModel();
    const missing = await mountAt(Approve, "/admin/ess/leave/approve?id=LV-9999");
    expect(missing.wrapper.text()).toContain("未找到请假单");
    missing.wrapper.unmount();
  });
});

describe("请假域清理链（D11）", () => {
  it("Reset() 数据态归零", () => {
    const c = LeaveController.Inst;
    c.Profile = PROFILE;
    c.Requests = [PENDING_REQ];
    c.LeaveType = "事假";
    c.StartDate = "2026-12-28";
    c.StartHalf = "pm";
    c.Days = "2";
    c.Reason = "x";
    c.UseAnnualFirst = true;
    c.Reset();
    expect(c.Profile).toBeNull();
    expect(c.Requests).toEqual([]);
    expect(c.LeaveType).toBe("");
    expect(c.StartDate).toBe("");
    expect(c.StartHalf).toBe("am");
    expect(c.Days).toBe("1");
    expect(c.Reason).toBe("");
    expect(c.UseAnnualFirst).toBe(false);
  });
});
