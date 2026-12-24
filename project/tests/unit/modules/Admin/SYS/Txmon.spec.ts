// 交易监控页（S2）：派生纯函数直测（统计卡八项/趋势分桶/异常清单严重度排序）+ 视图挂载
// （统计卡渲染 / 异常表 / 刷新按钮重查 / 任一资源失败整体报错）。
// apis 层整体 vi.mock；controller 走真实实例；echarts 经 BaseChart SVG renderer 在 jsdom 可挂载。
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

// jsdom 无 ResizeObserver —— BaseChart 挂载需要，以最小桩替代（同 BaseChart.spec 惯例）
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
beforeAll(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

import Overview from "@/modules/Admin/modules/SYS/modules/Txmon/views/Overview.vue";
import TxmonController, {
  buildTrendOption,
  deriveExceptions,
  deriveStats,
  deriveTrend,
} from "@/modules/Admin/modules/SYS/modules/Txmon/controller";

import type { PurchaseOrder, SalesOrder, ProductionOrder, Shipment, WorkOrder } from "@/modules/Admin/modules/Server/core";
import type { TxSnapshot } from "@/modules/Admin/modules/SYS/modules/Txmon/controller";

vi.mock("@/modules/Admin/modules/SYS/modules/Txmon/apis", () => ({
  QueryPurchaseOrders: vi.fn(),
  QuerySalesOrders: vi.fn(),
  QueryProductionOrders: vi.fn(),
  QueryWorkOrders: vi.fn(),
  QueryShipments: vi.fn(),
  QueryEquipments: vi.fn(),
  QueryInventoryItems: vi.fn(),
  QueryMaterials: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/SYS/modules/Txmon/apis";

const DAY = 24 * 60 * 60 * 1000;
// 固定正午钟点：日分桶断言与"今天"边界无关（避免子夜附近跑测试的抖动）
const NOW = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime(); })();

const po = (id: string, status: PurchaseOrder["status"], createdAt: number, updatedAt = createdAt): PurchaseOrder =>
  ({ id, status, createdAt, updatedAt, supplier: "华东原料", lines: [], reviewedBy: null, approvedAt: null, deleted: false, createdBy: "U-001", shipFrom: { text: "", lng: 0, lat: 0 } }) as PurchaseOrder;
const so = (id: string, status: SalesOrder["status"], createdAt: number, updatedAt = createdAt): SalesOrder =>
  ({ id, status, createdAt, updatedAt, customer: "客户", lines: [], reviewedBy: null, approvedAt: null, deleted: false, createdBy: "U-001" }) as SalesOrder;
const mo = (id: string, status: ProductionOrder["status"], createdAt: number, updatedAt = createdAt): ProductionOrder =>
  ({ id, status, createdAt, updatedAt, productCode: "AA", qty: 10, completedQty: 0, scrappedQty: 0, reviewedBy: null, approvedAt: null, deleted: false, createdBy: "U-001" }) as ProductionOrder;
const wo = (id: string, status: WorkOrder["status"]): WorkOrder =>
  ({ id, status, productionOrderId: "MO-0001", productCode: "AA", qty: 10, bomId: "BOM-AA-v1", pickedQty: {}, completedQty: 0, scrappedQty: 0, equipmentId: null, createdAt: NOW, createdBy: "U-001", updatedAt: NOW }) as WorkOrder;

function snapshotFixture(): TxSnapshot {
  return {
    pos: [
      po("PO-0001", "pending", NOW - 3 * DAY), // 超时未审（>48h）
      po("PO-0002", "pending", NOW - 3600_000), // 新待审（不超时）
      po("PO-0003", "completed", NOW - 2 * DAY), // 月内完结
    ],
    sos: [so("SO-0001", "pending", NOW - 3600_000)],
    mos: [mo("MO-0001", "pending", NOW - 4 * DAY)], // 超时未审
    wos: [wo("WO-0001", "in_progress"), wo("WO-0002", "completed")],
    shipments: [
      { id: "SH-0001", status: "in_transit", route: { points: [], totalKm: 10 }, progressKm: 5, poId: "PO-0003", createdBy: "U-001", supplier: "", shipFrom: { text: "", lng: 0, lat: 0 }, departedAt: NOW, createdAt: NOW, updatedAt: NOW },
    ] as Shipment[],
    equipments: [
      { id: "EQ-001", name: "CNC-01", status: "maintenance", workOrderId: null },
      { id: "EQ-002", name: "CNC-02", status: "idle", workOrderId: null },
    ],
    inventoryItems: [
      { materialCode: "A", qty: 3, openingBalance: 0 }, // 低于安全库存 50
      { materialCode: "AA", qty: 9, openingBalance: 0 }, // safety 0 不告警
    ],
    materials: [
      { code: "A", name: "原材料 A", type: "raw", safetyStock: 50, price: 10 },
      { code: "AA", name: "成品 AA", type: "finished", safetyStock: 0, price: 80 },
    ],
  };
}

describe("交易监控派生纯函数（S2）", () => {
  it("deriveStats 八项：待审×3 / 在制工单 / 在途 / 维护 / 库存告警 / 月内完结", () => {
    const s = deriveStats(snapshotFixture(), NOW);
    expect(s).toEqual({
      pendingPo: 2,
      pendingSo: 1,
      pendingMo: 1,
      activeWo: 1, // completed 工单不在制
      inTransit: 1,
      maintenance: 1,
      stockAlerts: 1, // AA safety=0 不告警
      monthDone: 1, // PO-0003 completed 且 updatedAt 月内
    });
  });

  it("deriveTrend：30 个日桶；今日创建的单据落最后桶；窗口外不计", () => {
    const t = deriveTrend(snapshotFixture(), NOW);
    expect(t.labels).toHaveLength(30);
    expect(t.po).toHaveLength(30);
    expect(t.po.reduce((a, b) => a + b, 0)).toBe(3); // 三张采购单全在近 30 天
    expect(t.po.at(-1)).toBe(1); // 仅 PO-0002（NOW-1h，正午锚定必在今日桶）
    expect(t.po[27]).toBe(1); // PO-0003（NOW-2d 正午）落在倒数第 3 桶
  });

  it("deriveExceptions：严重度降序（库存告警 > 超时未审 > 设备维护）；safety=0 不告警", () => {
    const list = deriveExceptions(snapshotFixture(), NOW);
    expect(list.map((e) => e.severity)).toEqual(["danger", "warning", "warning", "info"]);
    expect(list[0]).toMatchObject({ kind: "库存告警", refId: "A", text: expect.stringContaining("3/50") });
    expect(list[1]).toMatchObject({ kind: "超时未审", refId: "PO-0001" }); // 同级按扫描序（po 先于 mo）
    expect(list[2]).toMatchObject({ kind: "超时未审", refId: "MO-0001" });
    expect(list[3]).toMatchObject({ kind: "设备维护", refId: "EQ-001" });
  });

  it("buildTrendOption：echarts option 组装（三系列/类别轴/显式调色板）", () => {
    const opt = buildTrendOption({ labels: ["1/1", "1/2"], po: [1, 2], so: [0, 1], mo: [0, 0] });
    const series = opt.series as Array<{ name: string; data: number[]; itemStyle: { color: string } }>;
    expect(series.map((s) => s.name)).toEqual(["采购单", "销售单", "生产订单"]);
    expect(series[0]!.data).toEqual([1, 2]);
    expect(opt.xAxis).toMatchObject({ type: "category", data: ["1/1", "1/2"] });
  });
});

async function mountOverview() {
  const wrapper = mount(Overview, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

describe("交易总览视图（S2）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const fx = snapshotFixture();
    vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({ code: 0, data: fx.pos });
    vi.mocked(apis.QuerySalesOrders).mockResolvedValue({ code: 0, data: fx.sos });
    vi.mocked(apis.QueryProductionOrders).mockResolvedValue({ code: 0, data: fx.mos });
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({ code: 0, data: fx.wos });
    vi.mocked(apis.QueryShipments).mockResolvedValue({ code: 0, data: fx.shipments });
    vi.mocked(apis.QueryEquipments).mockResolvedValue({ code: 0, data: fx.equipments });
    vi.mocked(apis.QueryInventoryItems).mockResolvedValue({ code: 0, data: fx.inventoryItems });
    vi.mocked(apis.QueryMaterials).mockResolvedValue({ code: 0, data: fx.materials });
    TxmonController.Inst.Reset();
  });

  it("统计卡八项按快照计数；异常表按严重度排序渲染", async () => {
    const wrapper = await mountOverview();
    expect(wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""))).toEqual([
      "待审采购单2", "待审销售单1", "待审生产订单1", "在制工单1",
      "在途运货1", "维护中设备1", "库存告警1", "月内完结单据1",
    ]);
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(4);
    expect(rows[0]!.text()).toContain("库存告警");
    expect(rows.at(-1)!.text()).toContain("设备维护");
    wrapper.unmount();
  });

  it("刷新按钮：再次聚合查询（8 资源重查）", async () => {
    const wrapper = await mountOverview();
    expect(vi.mocked(apis.QueryPurchaseOrders)).toHaveBeenCalledTimes(1);
    await wrapper.find(".txmon__refresh").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.QueryPurchaseOrders)).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it("任一资源失败 → 整体报错（宁缺毋错，不渲染半截快照统计）", async () => {
    vi.mocked(apis.QueryShipments).mockResolvedValue({ code: 1001 });
    TxmonController.Inst.Reset();
    const wrapper = await mountOverview();
    expect(wrapper.find(".doc-list__error").text()).toBe("登录已失效或无权限");
    expect(wrapper.findAll(".stat-card")[0]!.text()).toContain("0"); // 快照未装载
    wrapper.unmount();
  });
});
