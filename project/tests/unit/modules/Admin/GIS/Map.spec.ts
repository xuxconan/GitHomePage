// GIS 物流地图 controller 单测（d9 G2/G4b）：PO 计划线派生（pending 专用）+ 运货单视图派生
// （进度切分已走/未走/货车位置）+ 数据装载与错误文案。apis 层整体 vi.mock；Leaflet 渲染不入单测。
// B3（2026-12-24）：增补 G3 信息卡视图测试——leaflet 整体 vi.mock（桩收集 popup content 与 click 处理器），
// 挂真实 Map.vue 验证采购单分区按会话权限三分支（完整数据 / 数据不可见 / 无权限提示）与状态字典兜底。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import GisMapController, {
  deriveRoutes,
  deriveShipmentViews,
  PLAN_LINE_META,
} from "@/modules/Admin/modules/GIS/modules/Map/controller";
import MapView from "@/modules/Admin/modules/GIS/modules/Map/views/Map.vue";
import LoginController from "@/modules/Admin/modules/Login/controller";
import { FACTORY_ADDRESS, type PurchaseOrder, type Shipment, type Supplier } from "@/modules/Admin/modules/Server/core";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { distanceKm } from "@/modules/Admin/modules/Server/core/services/roadnet";

vi.mock("@/modules/Admin/modules/GIS/modules/Map/apis", () => ({
  QueryPurchaseOrders: vi.fn(),
  QueryShipments: vi.fn(),
  QuerySuppliers: vi.fn(),
}));

// ── B3：leaflet 桩（Map.vue 顶层 import * as L + leaflet.css）。链式方法互相返回自身；
// click 处理器收集进 leafletState.clicks（测试手动触发信息卡），popup content 收集进 leafletState.popups。──
const leafletState = vi.hoisted(() => ({
  popups: [] as Array<{ className: unknown; content: string }>,
  clicks: [] as Array<(e: unknown) => void>,
}));

vi.mock("leaflet", () => {
  function chainable(): any {
    const stub: any = {};
    stub.bindTooltip = vi.fn(() => stub);
    stub.on = vi.fn((event: string, handler: (e: unknown) => void) => {
      if (event === "click") leafletState.clicks.push(handler);
      return stub;
    });
    stub.addTo = vi.fn(() => stub);
    return stub;
  }
  return {
    latLngBounds: vi.fn(() => ({})),
    tileLayer: vi.fn(() => chainable()),
    map: vi.fn(() => ({
      setView: vi.fn(),
      getZoom: vi.fn(() => 8),
      setZoom: vi.fn(),
      on: vi.fn(),
      remove: vi.fn(),
    })),
    circleMarker: vi.fn(() => chainable()),
    divIcon: vi.fn((opts: { html: string }) => opts),
    marker: vi.fn(() => chainable()),
    polyline: vi.fn(() => chainable()),
    layerGroup: vi.fn(() => ({ addTo: vi.fn() })),
    popup: vi.fn((opts: { className?: string } = {}) => {
      const popup: any = {};
      popup.setLatLng = vi.fn(() => popup);
      popup.setContent = vi.fn((html: string) => {
        leafletState.popups.push({ className: opts.className, content: html });
        return popup;
      });
      popup.openOn = vi.fn();
      return popup;
    }),
  };
});

vi.mock("leaflet/dist/leaflet.css", () => ({}));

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

// ── B3：G3 信息卡（点击运货单动线弹卡）——采购单分区按会话权限三分支（挂真实 Map.vue + leaflet 桩）──
// hasPoPerm = Permissions.includes("*") || includes("po:list")：有权限且单据在内存 → 完整数据 dl；
// 有权限但 orderById 查无（own 数据范围过滤/竞态）→ "数据不可见"提示；无权限 → 红字"暂无采购单查看权限"。
// poSectionHtml/hasPoPerm 是组件内闭包不可直调——经 leaflet 桩收集的 popup content 字符串断言。
describe("GIS 地图信息卡（B3）：采购单分区权限三分支", () => {
  /** 运货单快照（挂载后运货单图层唯一视图；末位注册的 click = 货车 marker 的 onCard，与折线共用） */
  const SHIPMENT: Shipment = makeShipment("SH-0001", { poId: "PO-0001", progressKm: 5.5 });

  function restubMapApis(orders: PurchaseOrder[]): void {
    vi.mocked(apis.QuerySuppliers).mockResolvedValue({ code: 0, data: MOCK_SUPPLIERS });
    vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({ code: 0, data: orders });
    vi.mocked(apis.QueryShipments).mockResolvedValue({ code: 0, data: [SHIPMENT] });
  }

  /** 挂真实 Map.vue（apis 已 mock，挂载时序确定；返回后手动触发 click 即可断言弹卡内容） */
  async function mountMapWithPerms(perms: readonly string[]) {
    LoginController.Inst.Permissions = [...perms];
    const wrapper = mount(MapView);
    await flushPromises(); // onMounted：LoadData + renderStatic + tick（运货单图层与 click 注册完成）
    return wrapper;
  }

  /** 触发运货单图层最后注册的 click（货车 marker）→ 返回弹卡 HTML */
  function openShipmentCard(): string {
    const handler = leafletState.clicks.at(-1)!;
    handler({ latlng: [31.8, 117.2] });
    return leafletState.popups.at(-1)!.content;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetModel();
    restubMapApis([]);
    leafletState.popups.length = 0;
    leafletState.clicks.length = 0;
  });

  it("会话持「*」：弹卡含完整采购单数据（供应商/行项目/状态字典/收货进度）", async () => {
    restubMapApis([
      makeOrder("PO-0001", {
        status: "approved",
        lines: [
          { materialCode: "A", qty: 10, receivedQty: 3, price: 40 },
          { materialCode: "B", qty: 5, receivedQty: 0, price: 60 },
        ],
      }),
    ]);
    const wrapper = await mountMapWithPerms(["*"]);
    const content = openShipmentCard();
    expect(leafletState.popups[0]!.className).toBe("gis-map__popup");
    expect(content).toContain("🚚 运货单 SH-0001"); // 运货单部分恒显示（GIS 强绑定）
    expect(content).toContain("采购单 PO-0001");
    expect(content).toContain("华东原料"); // 供应商
    expect(content).toContain("A×10 + B×5"); // 行项目
    expect(content).toContain("已审核"); // 状态走 PO_STATUS_LABEL 字典
    expect(content).toContain("3 / 15 件"); // 收货进度（已收合计 / 总量合计）
    expect(content).toContain("gis-map__card-dl"); // 完整数据形态 = dl 描述列表
    wrapper.unmount();
  });

  it("会话持「po:list」但采购单查无（own 数据范围过滤/竞态）→ 弹卡显示「数据不可见」提示，不吐采购单字段", async () => {
    restubMapApis([]); // 采购单列表为空（数据范围过滤后）
    const wrapper = await mountMapWithPerms(["po:list", "menu:gis"]);
    const content = openShipmentCard();
    expect(content).toContain("采购单 PO-0001"); // 分区标题恒有
    expect(content).toContain("采购单数据不可见（可能不在你的数据范围内）");
    expect(content).not.toContain("gis-map__card-dl"); // 无数据形态：无 dl
    wrapper.unmount();
  });

  it("会话无 po:list 且无「*」→ 弹卡显示红字「暂无采购单查看权限」（即使采购单已在内存也不展示数据）", async () => {
    restubMapApis([makeOrder("PO-0001", { status: "approved" })]); // 数据在内存，权限分流先行
    const wrapper = await mountMapWithPerms(["menu:gis"]);
    const content = openShipmentCard();
    expect(content).toContain("采购单 PO-0001");
    expect(content).toContain("gis-map__card-denied"); // 红字提示形态
    expect(content).toContain("暂无采购单查看权限");
    expect(content).not.toContain("供应商"); // 无权限不吐任何采购单数据
    expect(content).not.toContain("已审核");
    wrapper.unmount();
  });

  it("PO 状态字典兜底：未知状态原样显示（PO_STATUS_LABEL[status] ?? 原值）", async () => {
    restubMapApis([
      makeOrder("PO-0001", { status: "mystery" as unknown as PurchaseOrder["status"] }), // 脏数据：字典外状态
    ]);
    const wrapper = await mountMapWithPerms(["*"]);
    const content = openShipmentCard();
    expect(content).toContain("<dd>mystery</dd>"); // 兜底 = 原值直出，不显示为空
    wrapper.unmount();
  });
});
