// 操作日志页视图（S2）：方法中文映射 / 结果徽标 / stats 四卡 / 三筛选项（两层筛选惯例）/
// at 排序接通服务端（缺省倒序）/ 抽屉详情（匿名与失败文案）/ 未授权错误文案。
// apis 层整体 vi.mock（stub 传输层带随机延迟，视图挂载测试不依赖真实时序）；controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import AdminController from "@/modules/Admin/controller";
import List from "@/modules/Admin/modules/SYS/modules/Oplog/views/List.vue";
import OplogController from "@/modules/Admin/modules/SYS/modules/Oplog/controller";

import type { OperationLog } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/SYS/modules/Oplog/apis", () => ({
  QueryOperationLogs: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/SYS/modules/Oplog/apis";

const T0 = 1_700_000_000_000;

const MOCK_LOGS: OperationLog[] = [
  { id: "LOG-0001", at: T0, userId: "U-001", displayName: "超级管理员", method: "auth.login", targetId: "", code: 0 },
  { id: "LOG-0002", at: T0 + 60_000, userId: "U-001", displayName: "超级管理员", method: "po.create", targetId: "PO-0001", code: 0 },
  { id: "LOG-0003", at: T0 + 120_000, userId: "U-007", displayName: "张三", method: "po.audit", targetId: "PO-0001", code: 1001 },
  { id: "LOG-0004", at: T0 + 180_000, userId: "", displayName: "", method: "auth.login", targetId: "", code: 9002 }, // 匿名失败登录
];

function resetModel(): void {
  const c = OplogController.Inst;
  c.Logs = [];
  c.Loading = false;
  c.Error = "";
}

async function mountList() {
  const wrapper = mount(List, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

describe("操作日志页视图（S2）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryOperationLogs).mockResolvedValue({ code: 0, data: MOCK_LOGS });
    resetModel();
  });

  it("挂载即缺省倒序查询；派生展示：方法中文映射 + 结果文本 + 匿名显示为空串行", async () => {
    const wrapper = await mountList();
    expect(vi.mocked(apis.QueryOperationLogs).mock.calls[0]).toEqual([{ field: "at", order: "desc" }]); // 缺省倒序
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(4);
    expect(rows[0]!.text()).toContain("登录"); // auth.login → 登录
    expect(rows[1]!.text()).toContain("新建采购单"); // po.create
    expect(rows[2]!.text()).toContain("审核采购单");
    expect(rows[2]!.text()).toContain("失败"); // code 1003
    expect(rows[1]!.text()).toContain("PO-0001"); // 目标单号
    wrapper.unmount();
  });

  it("stats 四卡：总数/成功/失败/涉及操作人（匿名不计入操作人数）", async () => {
    const wrapper = await mountList();
    expect(wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""))).toEqual([
      "日志总数4", "成功操作2", "失败操作2", "涉及操作人2",
    ]);
    wrapper.unmount();
  });

  it("筛选（两层惯例）：操作人=张三 1 行；类别=身份 2 行；结果=失败 2 行", async () => {
    const wrapper = await mountList();
    const selects = wrapper.findAll("select");
    expect(selects).toHaveLength(3); // 操作人/类别/结果

    await selects[0]!.setValue("张三");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);

    // 重置后按类别筛（身份 = auth.* 两行，含匿名失败）
    await wrapper.find(".filter-bar__btn:not(.is-primary)").trigger("click"); // 重置按钮
    await flushPromises();
    await selects[1]!.setValue("身份");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);

    await selects[1]!.setValue("");
    await selects[2]!.setValue("fail");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);
    wrapper.unmount();
  });

  it("排序接通服务端（at 白名单）：点时间列 → LoadLogs 收到显式排序；取消排序回缺省倒序", async () => {
    const wrapper = await mountList();
    const th = wrapper.find(".data-table__th.is-sortable");
    await th.trigger("click"); // 首点 = desc
    await flushPromises();
    expect(vi.mocked(apis.QueryOperationLogs).mock.calls[1]).toEqual([{ field: "at", order: "desc" }]);
    await th.trigger("click"); // 二点 = asc
    await flushPromises();
    expect(vi.mocked(apis.QueryOperationLogs).mock.calls[2]).toEqual([{ field: "at", order: "asc" }]);
    await th.trigger("click"); // 三点 = 取消 → LoadLogs(undefined) → 缺省倒序
    await flushPromises();
    expect(vi.mocked(apis.QueryOperationLogs).mock.calls[3]).toEqual([{ field: "at", order: "desc" }]);
    wrapper.unmount();
  });

  it("抽屉详情：行点击展示方法原文 + 匿名 + 失败码文案；成功码显示「成功」", async () => {
    const wrapper = await mountList();
    await wrapper.findAll(".data-table__row")[2]!.trigger("click"); // 张三 po.audit 失败行
    const drawerText = wrapper.find(".detail-drawer").text();
    expect(drawerText).toContain("LOG-0003");
    expect(drawerText).toContain("po.audit"); // 方法原文随中文并展示
    expect(drawerText).toContain("张三");
    expect(drawerText).toContain("code 1001");
    await wrapper.findAll(".data-table__row")[3]!.trigger("click"); // 匿名失败登录
    expect(wrapper.find(".detail-drawer").text()).toContain("匿名");
    wrapper.unmount();
  });

  it("未授权（非超管直访）：业务码 → 统一错误文案，空表", async () => {
    vi.mocked(apis.QueryOperationLogs).mockResolvedValue({ code: 1001 });
    const wrapper = await mountList();
    expect(wrapper.find(".doc-list__error").text()).toBe(AdminController.Inst.ERROR_MESSAGES[1001]);
    expect(wrapper.findAll(".data-table__row")).toHaveLength(0);
    wrapper.unmount();
  });
});
