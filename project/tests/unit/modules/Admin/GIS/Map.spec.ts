// GIS 物流地图 controller 单测（d9 G2/G4b）：PO 计划线派生（pending 专用）+ 运货单视图派生
// （进度切分已走/未走/货车位置）+ 数据装载与错误文案。apis 层整体 vi.mock；Leaflet 渲染不入单测。
import { beforeEach, describe, expect, it, vi } from "vitest";

import GisMapController, {
  deriveRoutes,
  deriveShipmentViews,
  PLAN_LINE_META,
} from "@/modules/Admin/modules/GIS/modules/Map/controller";
import { FACTORY_ADDRESS, type PurchaseOrder, type Shipment, type Supplier } from "@/modules/Admin/modules/Server/core";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { distanceKm } from "@/modules/Admin/modules/Server/core/services/roadnet";

vi.mock("@/modules/Admin/modules/GIS/modules/Map/apis", () => ({
  QueryPurchaseOrders: vi.fn(),
  QueryShipments: vi.fn(),
  QuerySuppliers: vi.fn(),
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

/** 每段真实里程（0.1° 纬度 ≈ 11.12km，切分断言用它做精确边界） */
const SEG_KM = distanceKm([0, 0], [0.1, 0]);

/** 手织运货单：三点直线折线（每段 SEG_KM ≈ 11.12km） */
function makeShipment(id: string, overrides: Partial<Shipment> = {}): Shipment {
  return {
    id,
    poId: id.replace("SH", "PO"),
    supplier: "华东原料",
    shipFrom: MOCK_SUPPLIERS[0]!.address,
    createdBy: "U-001",
    route: { points: [[0, 0], [0.1, 0], [0.2, 0]], totalKm: SEG_KM * 2 },
    status: "in_transit",
    departedAt: 0,
    progressKm: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function resetModel(): void {
  const c = GisMapController.Inst;
  c.Orders = [];
  c.Shipments = [];
  c.Suppliers = [];
  c.Loading = false;
  c.Error = "";
}

describe("GIS 物流地图 controller（d9 G2/G4b）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetModel();
  });

  it("deriveRoutes：仅 pending 出灰色虚线计划线（已审批单由运货单视图表达）；deleted/终态不画", () => {
    const routes = deriveRoutes([
      makeOrder("PO-0001", { status: "pending" }),
      makeOrder("PO-0002", { status: "approved" }),
      makeOrder("PO-0003", { status: "completed" }),
      makeOrder("PO-0004", { status: "pending", deleted: true }),
    ]);
    expect(routes).toHaveLength(1);
    const route = routes[0]!;
    expect(route.id).toBe("PO-0001");
    expect(route.meta).toBe(PLAN_LINE_META); // 灰虚线计划线元数据
    expect(route.from).toEqual([MOCK_SUPPLIERS[0]!.address.lat, MOCK_SUPPLIERS[0]!.address.lng]);
    expect(route.to).toEqual([FACTORY_ADDRESS.lat, FACTORY_ADDRESS.lng]); // 终点 = 工厂收货点常量
  });

  it("deriveShipmentViews：progressKm 沿折线切分已走/未走段（含插值边界点）+ 货车位置", () => {
    // progress = 恰好走完第一段（0,0)→(0.1,0) 的真实里程：边界点 = (0.1, 0)
    const views = deriveShipmentViews([makeShipment("SH-1", { progressKm: SEG_KM })]);
    expect(views).toHaveLength(1);
    const view = views[0]!;
    expect(view.statusLabel).toBe("运输中");
    expect(view.ratio).toBeCloseTo(0.5, 5);
    expect(view.passedPoints[0]).toEqual([0, 0]); // 已走段起点 = 业务起点
    expect(view.passedPoints[view.passedPoints.length - 1]).toEqual([0.1, 0]); // 边界插值点
    expect(view.pendingPoints[0]).toEqual([0.1, 0]); // 未走段同一边界点起
    expect(view.pendingPoints[view.pendingPoints.length - 1]).toEqual([0.2, 0]); // 终点
    expect(view.truckAt).toEqual([0.1, 0]); // 货车在边界
  });

  it("deriveShipmentViews：走满 → 货车停终点；completed 不绘制", () => {
    const views = deriveShipmentViews([
      makeShipment("SH-1", { progressKm: SEG_KM * 2, status: "arrived" }),
      makeShipment("SH-2", { status: "completed" }),
    ]);
    expect(views).toHaveLength(1); // completed 排除
    const view = views[0]!;
    expect(view.statusLabel).toBe("已到达");
    expect(view.truckAt).toEqual([0.2, 0]); // 货车停在终点
    expect(view.ratio).toBe(1);
    // 进度超程（脏数据防御）截断在 totalKm
    const overflow = deriveShipmentViews([makeShipment("SH-3", { progressKm: 999 })])[0]!;
    expect(overflow.progressKm).toBe(SEG_KM * 2);
    expect(overflow.ratio).toBe(1);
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

  it("LoadShipments：运货单快照重查（G4b 动画数据源）", async () => {
    const shipments = [makeShipment("SH-1")];
    vi.mocked(apis.QueryShipments).mockResolvedValue({ code: 0, data: shipments });
    const c = GisMapController.Inst;
    await c.LoadShipments();
    expect(c.Shipments).toEqual(shipments);
    expect(c.ShipmentViews()).toHaveLength(1);
  });

  it("G3 信息卡数据源：ShipmentView 携带发运/推进时间戳；orderById 按单号取已装载采购单（查无返回 null）", () => {
    const view = deriveShipmentViews([makeShipment("SH-1", { departedAt: 111, updatedAt: 222 })])[0]!;
    expect(view.departedAt).toBe(111);
    expect(view.updatedAt).toBe(222);

    const c = GisMapController.Inst;
    c.Orders = [makeOrder("PO-0001")];
    expect(c.orderById("PO-0001")!.id).toBe("PO-0001");
    expect(c.orderById("PO-9999")).toBeNull(); // own 数据范围过滤/竞态 → null（信息卡显示数据不可见提示）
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
    c.Shipments = [makeShipment("SH-1")];
    c.Error = "x";
    c.Reset();
    expect(c.Suppliers).toEqual([]);
    expect(c.Orders).toEqual([]);
    expect(c.Shipments).toEqual([]);
    expect(c.Error).toBe("");
    expect(c.Loading).toBe(false);
  });
});
