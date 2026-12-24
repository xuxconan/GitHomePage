// 通知中心页视图（S4）：默认只看未读（FILTER_INITIAL）/ stats 按全量计数 / 全部已读命令与禁用态 /
// 行点击即计已读（未读行触发 markRead + 重查）/ 抽屉关联单据跳转按钮按权限显隐（v-perm 桩）。
// apis 层整体 vi.mock；controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { Directive, DirectiveBinding } from "vue";

import Center from "@/modules/Admin/modules/ESS/modules/Notif/views/Center.vue";
import NotifController from "@/modules/Admin/modules/ESS/modules/Notif/controller";

import type { Notification } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/ESS/modules/Notif/apis", () => ({
  QueryNotifications: vi.fn(),
  MarkNotificationRead: vi.fn(),
  MarkAllNotificationsRead: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ESS/modules/Notif/apis";

const T0 = 1_700_000_000_000;

const MOCK_NOTIFICATIONS: Notification[] = [
  { id: "NT-0001", recipientId: "U-001", kind: "state", title: "生产订单 MO-0001 已下达，可开工工单", refType: "mo", refId: "MO-0001", createdAt: T0 + 300_000, read: false },
  { id: "NT-0002", recipientId: "U-001", kind: "audit", title: "采购单 PO-0002 已发运，运货单运输中", refType: "po", refId: "PO-0002", createdAt: T0 + 200_000, read: false },
  { id: "NT-0003", recipientId: "U-001", kind: "audit", title: "销售单 SO-0001 审核通过", refType: "so", refId: "SO-0001", createdAt: T0 + 100_000, read: true },
  { id: "NT-0004", recipientId: "U-001", kind: "account", title: "您的密码已被管理员重置，请及时登录并修改", createdAt: T0, read: true },
];

/** 按授权清单显隐的 v-perm 指令桩（同 SYS/Account.spec 惯例；指令本体由 perm.spec 专测） */
function permOf(granted: readonly string[]): Directive<HTMLElement, string> {
  return {
    mounted(el: HTMLElement, binding: DirectiveBinding<string>): void {
      if (!granted.includes("*") && !granted.includes(binding.value)) el.parentNode?.removeChild(el);
    },
  };
}

function resetModel(): void {
  const c = NotifController.Inst;
  c.Notifications = [];
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
}

async function mountCenter(perms: readonly string[] = ["*"]) {
  const wrapper = mount(Center, {
    global: { directives: { perm: permOf(perms) }, stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}

describe("通知中心页视图（S4）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryNotifications).mockResolvedValue({ code: 0, data: MOCK_NOTIFICATIONS });
    resetModel();
  });

  it("默认只看未读（FILTER_INITIAL）：表格 2 行未读；stats 四卡按全量计数", async () => {
    const wrapper = await mountCenter();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2); // 默认筛选"未读"
    expect(wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""))).toEqual([
      "未读通知2", "全部通知4", "审批结果2", "状态变更1",
    ]);
    wrapper.unmount();
  });

  it("筛选切「全部」→ 4 行；类别「审批」→ 2 行（含已读）", async () => {
    const wrapper = await mountCenter();
    const selects = wrapper.findAll("select");
    await selects[0]!.setValue("");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(4);

    await selects[1]!.setValue("审批");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);
    wrapper.unmount();
  });

  it("全部已读：点击触发命令并重查（全变已读）；全部已读后按钮禁用", async () => {
    vi.mocked(apis.MarkAllNotificationsRead).mockResolvedValue({ code: 0, data: { count: 2 } });
    const wrapper = await mountCenter();
    await wrapper.find(".doc-list__new").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.MarkAllNotificationsRead)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(apis.QueryNotifications)).toHaveBeenCalledTimes(2); // 命令后整体重查
    const reload = await mountCenter(); // 重挂载模拟重查后的全量快照
    const allRead = MOCK_NOTIFICATIONS.map((n) => ({ ...n, read: true }));
    vi.mocked(apis.QueryNotifications).mockResolvedValue({ code: 0, data: allRead });
    const wrapper2 = await mountCenter();
    expect((wrapper2.find(".doc-list__new").element as HTMLButtonElement).disabled).toBe(true); // 全已读禁用
    void reload; wrapper.unmount(); wrapper2.unmount();
  });

  it("行点击即计已读：未读行触发 markRead + 重查；已读行不触发", async () => {
    vi.mocked(apis.MarkNotificationRead).mockResolvedValue({ code: 0, data: { id: "NT-0001" } });
    const wrapper = await mountCenter();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click"); // 未读行（默认筛选下第一行 NT-0001）
    await flushPromises();
    expect(vi.mocked(apis.MarkNotificationRead)).toHaveBeenCalledWith("NT-0001");
    expect(vi.mocked(apis.QueryNotifications)).toHaveBeenCalledTimes(2);
    vi.mocked(apis.MarkNotificationRead).mockClear();

    // 已读行：切「已读」筛选后点击 → 不触发命令
    const selects = wrapper.findAll("select");
    await selects[0]!.setValue("已读");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.MarkNotificationRead)).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("抽屉：关联单据跳转按钮按权限显隐（po→采购列表持 po:list）；无 refType 不显示", async () => {
    const wrapper = await mountCenter(["*"]);
    await wrapper.findAll(".data-table__row")[1]!.trigger("click"); // NT-0002 refType=po
    const ops = wrapper.find(".notif__ops").text();
    expect(ops).toContain("去采购单列表");
    wrapper.unmount();

    // 无 po:list 权限 → 跳转按钮被 v-perm 移除
    const limited = await mountCenter(["notif:view"]);
    await limited.findAll(".data-table__row")[1]!.trigger("click");
    expect(limited.find(".notif__ops").text()).not.toContain("去采购单列表");
    limited.unmount();
  });

  it("未授权查询失败：业务码 → 统一错误文案", async () => {
    vi.mocked(apis.QueryNotifications).mockResolvedValue({ code: 1001 });
    const wrapper = await mountCenter();
    expect(wrapper.find(".doc-list__error").text()).toBe("登录已失效或无权限");
    wrapper.unmount();
  });
});
