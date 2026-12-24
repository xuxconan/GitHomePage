// 运货单列表视图（B6.5，d9 G4b 列表页）：派生展示列（进度百分比/里程，totalKm=0 → 100% 防御）/
// 状态本地筛选 / stats 四卡计数 / 排序触发服务端重查（列定义 sortField 映射）/ 5s 轮询保持排序。
// apis 层整体 vi.mock（stub 传输层带 200~500ms 随机延迟，视图挂载测试不得依赖真实时序）；controller 走真实实例。
// 控制器单测见 Shipment.spec.ts；本文件只覆盖视图层行为（排序修复后的新行为：onSortChange + lastSort 记账）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import List from "@/modules/Admin/modules/GIS/modules/Shipment/views/List.vue";
import ShipmentController from "@/modules/Admin/modules/GIS/modules/Shipment/controller";

import type { Shipment } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/GIS/modules/Shipment/apis", () => ({
  QueryShipments: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/GIS/modules/Shipment/apis";

const MOCK_SHIPMENTS: Shipment[] = [
  {
    id: "SH-0001", poId: "PO-0001", supplier: "华东原料",
    shipFrom: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 },
    createdBy: "U-001",
    route: { points: [[0, 0], [0.2, 0]], totalKm: 11.1 },
    status: "in_transit", departedAt: 0, progressKm: 5.5, createdAt: 0, updatedAt: 0,
  },
  {
    id: "SH-0002", poId: "PO-0002", supplier: "吴淞冶金",
    shipFrom: { text: "上海市宝山区铁力路 58 号", lng: 121.49, lat: 31.41 },
    createdBy: "U-001",
    route: { points: [[0, 0]], totalKm: 0 }, // 脏数据防御分支：totalKm=0 → 100%（防除零）
    status: "arrived", departedAt: 0, progressKm: 0, createdAt: 0, updatedAt: 0,
  },
  {
    id: "SH-0003", poId: "PO-0003", supplier: "南方贸易",
    shipFrom: { text: "湖州市吴兴区红旗路 101 号", lng: 120.09, lat: 30.87 },
    createdBy: "U-001",
    route: { points: [[0, 0], [0.1, 0]], totalKm: 10 },
    status: "completed", departedAt: 0, progressKm: 8, createdAt: 0, updatedAt: 0,
  },
];

function resetModel(): void {
  const c = ShipmentController.Inst;
  c.Shipments = [];
  c.Loading = false;
  c.Error = "";
}

async function mountList() {
  // teleport 桩：DataTable 内的延迟 Loading 走 Teleport(to="#id")，未 attachTo document 的挂载解析不到目标
  // 会破坏后续 patch——与 Account/Purchase 等 view spec 惯例一致统一 stub
  const wrapper = mount(List, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

describe("运货单列表视图（B6.5）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryShipments).mockResolvedValue({ code: 0, data: MOCK_SHIPMENTS });
    resetModel();
  });

  afterEach(() => {
    vi.useRealTimers(); // 轮询用例的 fake timers 兜底还原
  });

  it("派生展示列：进度百分比四舍五入 + 里程 toFixed(1)；totalKm=0 → 100% 防御（不出现 NaN）", async () => {
    const wrapper = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.text()).toContain("50%"); // round(5.5/11.1*100) = 50
    expect(rows[0]!.text()).toContain("5.5 / 11.1 km");
    expect(rows[1]!.text()).toContain("100%"); // totalKm=0 → 100%
    expect(rows[1]!.text()).toContain("0.0 / 0.0 km");
    expect(rows[2]!.text()).toContain("80%"); // 8/10
    expect(wrapper.text()).not.toContain("NaN");
    wrapper.unmount();
  });

  it("stats 四卡计数：运货单总数/运输中/已到达/已完成（按全量快照统计）", async () => {
    const wrapper = await mountList();
    expect(wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""))).toEqual([
      "运货单总数3", "运输中1", "已到达1", "已完成1",
    ]);
    wrapper.unmount();
  });

  it("状态本地筛选：选「运输中」点筛选 → 仅 in_transit 行；统计卡仍按全量计数", async () => {
    const wrapper = await mountList();
    // FilterBar 两层筛选惯例：编辑态选中后须点「筛选」应用
    await wrapper.find("select").setValue("in_transit");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("SH-0001");
    expect(wrapper.findAll(".stat-card")[0]!.text()).toContain("3"); // 统计不随本地筛选变化
    wrapper.unmount();
  });

  it("排序触发：点可排序列（发运时间）→ LoadShipments 收到 {field:'createdAt', order:'desc'}（sortField 映射）", async () => {
    const wrapper = await mountList();
    await wrapper.find(".data-table__th.is-sortable").trigger("click"); // 首点 = desc（最近优先）
    await flushPromises();
    expect(vi.mocked(apis.QueryShipments).mock.calls[0]).toEqual([undefined]); // 挂载默认查询不带排序
    expect(vi.mocked(apis.QueryShipments).mock.calls[1]).toEqual([{ field: "createdAt", order: "desc" }]);
    wrapper.unmount();
  });

  it("5s 轮询：Refresh 重查并保持用户所选排序（lastSort 记账，重查不重置排序）", async () => {
    vi.useFakeTimers();
    const wrapper = await mountList();
    await wrapper.find(".data-table__th.is-sortable").trigger("click"); // 用户选 createdAt desc
    await flushPromises();
    expect(vi.mocked(apis.QueryShipments).mock.calls[1]).toEqual([{ field: "createdAt", order: "desc" }]);

    await vi.advanceTimersByTimeAsync(5000); // 一拍轮询（POLL_MS = 5000）
    await flushPromises();
    expect(vi.mocked(apis.QueryShipments)).toHaveBeenCalledTimes(3);
    expect(vi.mocked(apis.QueryShipments).mock.lastCall?.[0]).toEqual({ field: "createdAt", order: "desc" });

    await vi.advanceTimersByTimeAsync(5000); // 再一拍：排序仍保持
    await flushPromises();
    expect(vi.mocked(apis.QueryShipments)).toHaveBeenCalledTimes(4);
    expect(vi.mocked(apis.QueryShipments).mock.lastCall?.[0]).toEqual({ field: "createdAt", order: "desc" });
    wrapper.unmount();
  });
});
