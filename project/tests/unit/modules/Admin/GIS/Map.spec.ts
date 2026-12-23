// GIS 物流地图 controller 单测（d9 G1+G2，2026-12-22）：动线派生（状态过滤/着色/端点）+ 数据装载 + 错误文案。
// apis 层整体 vi.mock（不触真实加密管线）；Leaflet 视图渲染不入单测（jsdom 无布局），浏览器目视负责。
import { beforeEach, describe, expect, it, vi } from "vitest";

import GisMapController, { deriveRoutes, ROUTE_STATUS_META } from "@/modules/Admin/modules/GIS/modules/Map/controller";
import { FACTORY_ADDRESS } from "@/modules/Admin/modules/Server/core";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import type { PurchaseOrder, Supplier } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/GIS/modules/Map/apis", () => ({
  QuerySuppliers: vi.fn(),
  QueryPurchaseOrders: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/GIS/modules/Map/apis";

const MOCK_SUPPLIERS: Supplier[] = [
  { name: "华东原料", address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 } },
  { name: "吴淞冶金", address: { text: "上海市宝山区铁力路 58 号", lng: 121.49, lat: 31.41 } },
];

function makeOrder(id: string, overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    id,
    supplier: "华东原料",
    shipFrom: MOCK_SUPPLIERS[0]!.address,
    lines: [{ materialCode: "A", qty: 10, receivedQty: 0, price: 0 }],
    status: "pending",
    reviewedBy: null,
    approvedAt: null,
    deleted: false,
    createdAt: 1,
    createdBy: "U-001",
    updatedAt: 1,
    ...overrides,
  };
}

function resetModel(): void {
  const c = GisMapController.Inst;
  c.Suppliers = [];
  c.Orders = [];
  c.Loading = false;
  c.Error = "";
}

describe("GIS 物流地图 controller（d9 G1+G2）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetModel();
  });

  it("deriveRoutes：pending/approved/completed 各成线且按 ROUTE_STATUS_META 着色，终点恒为 FACTORY_ADDRESS", () => {
    const routes = deriveRoutes([
      makeOrder("PO-0001", { status: "pending" }),
      makeOrder("PO-0002", { status: "approved", supplier: "吴淞冶金", shipFrom: MOCK_SUPPLIERS[1]!.address }),
      makeOrder("PO-0003", { status: "completed" }),
    ]);
    expect(routes).toHaveLength(3);
    const byId = new Map(routes.map((r) => [r.id, r]));
    for (const [id, status] of [["PO-0001", "pending"], ["PO-0002", "approved"], ["PO-0003", "completed"]] as const) {
      const route = byId.get(id)!;
      expect(route.status).toBe(status);
      expect(route.meta).toBe(ROUTE_STATUS_META[status]); // 元数据引用一致（着色/线型/图例同源）
      expect(route.to).toEqual([FACTORY_ADDRESS.lat, FACTORY_ADDRESS.lng]); // 终点 = 工厂收货点常量
    }
    expect(byId.get("PO-0001")!.from).toEqual([MOCK_SUPPLIERS[0]!.address.lat, MOCK_SUPPLIERS[0]!.address.lng]);
    expect(byId.get("PO-0002")!.from).toEqual([MOCK_SUPPLIERS[1]!.address.lat, MOCK_SUPPLIERS[1]!.address.lng]);
  });

  it("deriveRoutes：rejected/archived/deleted 不出线；缺 shipFrom 快照的行防御性跳过", () => {
    const routes = deriveRoutes([
      makeOrder("PO-0001", { status: "rejected" }),
      makeOrder("PO-0002", { status: "archived" }),
      makeOrder("PO-0003", { deleted: true, status: "completed" }),
      makeOrder("PO-0004", { shipFrom: undefined }),
    ]);
    expect(routes).toEqual([]);
  });

  it("LoadData：并行装载供应商与采购单，属性落到 Model", async () => {
    vi.mocked(apis.QuerySuppliers).mockResolvedValue({ code: 0, data: MOCK_SUPPLIERS });
    const orders = [makeOrder("PO-0001")];
    vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({ code: 0, data: orders });
    const c = GisMapController.Inst;
    await c.LoadData();
    expect(c.Suppliers).toEqual(MOCK_SUPPLIERS);
    expect(c.Orders).toEqual(orders);
    expect(c.Error).toBe("");
    expect(c.Loading).toBe(false);
    expect(c.SupplierPoints()).toHaveLength(MOCK_SUPPLIERS.length); // 供应商点位坐标映射
  });

  it("LoadData：查询失败置错误文案（业务码 → ERROR_MESSAGES）且不落数据", async () => {
    vi.mocked(apis.QuerySuppliers).mockResolvedValue({ code: ERROR_CODE.FORBIDDEN, data: undefined });
    vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({ code: 0, data: [] });
    const c = GisMapController.Inst;
    await c.LoadData();
    expect(c.Error).toBe("登录已失效或无权限");
    expect(c.Suppliers).toEqual([]);
  });

  it("Reset：全量归零（会话清理链登记项）", () => {
    const c = GisMapController.Inst;
    c.Suppliers = MOCK_SUPPLIERS;
    c.Orders = [makeOrder("PO-0001")];
    c.Error = "x";
    c.Reset();
    expect(c.Suppliers).toEqual([]);
    expect(c.Orders).toEqual([]);
    expect(c.Error).toBe("");
    expect(c.Loading).toBe(false);
  });
});
