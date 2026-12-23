// GIS 物流地图 Controller（MVC，d9 G2/G4b）：数据装载编排 + 动线/运货单视图派生（纯函数可测）。
// 地图交互全在视图层（Leaflet 实例不入 Model），controller 只管"查什么数据、画出哪些线/车"。
// G4b（2026-12-23）：动线主体 = 运货单（服务端模拟时钟推进进度），PO pending 仅剩灰色虚线计划线。
import AdminController from "../../../../../controller";

import {
  FACTORY_ADDRESS,
  SHIPMENT_STATUS_LABEL,
  type BusinessResult,
  type GeoAddress,
  type PurchaseOrder,
  type Shipment,
  type ShipmentStatus,
  type Supplier,
} from "../../../../Server/core";

import Model from "./model";

import { QueryPurchaseOrders, QueryShipments, QuerySuppliers } from "../apis";

/** 虚构物流枢纽（用户裁决的"额外地点"）：虚构名 + 真实干线走廊坐标（G4a 起展示性点位） */
export const LOGISTICS_HUBS: ReadonlyArray<{ name: string; lat: number; lng: number }> = [
  { name: "宛陵中转站", lat: 30.95, lng: 118.76 }, // 宣城古称，沪渝高速走廊
  { name: "云湖中转站", lat: 31.3, lng: 119.85 }, // 宜兴
  { name: "枫泽中转站", lat: 30.9, lng: 120.6 }, // 桐乡一带
];

/** PO 待审核计划线元数据（灰虚线直线：审批通过前无运货单，只表意"计划中"） */
export const PLAN_LINE_META = { color: "#9aa7b4", dashArray: "6 8", label: "待审核 · 计划线" } as const;

/** 地图折线视图（G2 遗留，现为 PO 计划线专用）：发货点 → 工厂收货点（直线） */
export interface RouteView {
  readonly id: string; // PO 单号
  readonly supplier: string;
  readonly meta: typeof PLAN_LINE_META;
  readonly from: readonly [number, number]; // [lat, lng] 发货点（shipFrom 快照）
  readonly to: readonly [number, number]; // [lat, lng] 工厂收货点
}

/** PO 计划线派生（纯函数）：仅 pending（有运货单的已审批单由 shipment 视图表达，completed 不画） */
export function deriveRoutes(orders: readonly PurchaseOrder[]): RouteView[] {
  const to: readonly [number, number] = [FACTORY_ADDRESS.lat, FACTORY_ADDRESS.lng];
  const routes: RouteView[] = [];
  for (const order of orders) {
    if (order.deleted === true || order.status !== "pending") continue;
    routes.push({
      id: order.id,
      supplier: order.supplier,
      meta: PLAN_LINE_META,
      from: [order.shipFrom.lat, order.shipFrom.lng],
      to,
    });
  }
  return routes;
}

/** 运货单地图视图（G4b/G3）：已走过/未走段折点切分 + 货车当前位置 + 关键时间戳（信息卡展示）——全部由 progressKm 派生，无冗余存储 */
export interface ShipmentView {
  readonly id: string;
  readonly poId: string;
  readonly supplier: string;
  readonly status: ShipmentStatus;
  readonly statusLabel: string;
  readonly points: readonly [number, number][]; // 全程折线
  readonly passedPoints: readonly [number, number][]; // 已走过段（含插值边界点）
  readonly pendingPoints: readonly [number, number][]; // 未走段（含插值边界点）
  readonly truckAt: readonly [number, number] | null; // 货车当前位置（completed = null 不画）
  readonly progressKm: number;
  readonly totalKm: number;
  readonly ratio: number; // 0~1
  readonly departedAt: number; // 发运时刻（G3 信息卡展示）
  readonly updatedAt: number; // 最近推进时刻（G3 信息卡展示）
}

/** 折线累计里程切分：找 progressKm 所在段并插值出边界点 */
function splitPolylineAtKm(
  points: readonly [number, number][],
  progressKm: number,
): { passed: [number, number][]; pending: [number, number][]; at: [number, number] } {
  const kmOf = (a: [number, number], b: [number, number]): number => {
    const R = 6371;
    const dLat = ((b[0] - a[0]) * Math.PI) / 180;
    const dLon = ((b[1] - a[1]) * Math.PI) / 180;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
  const passed: [number, number][] = [points[0]!];
  let acc = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const seg = kmOf(a, b);
    if (acc + seg >= progressKm) {
      // 边界落在本段内：插值边界点 = 已走段终点 + 未走段起点；未走段 = 边界点 + 本段剩余折点及之后全部折点
      const t = seg > 0 ? clamp((progressKm - acc) / seg, 0, 1) : 1;
      const boundary: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      passed.push(boundary);
      const pending: [number, number][] = [boundary, ...points.slice(i)];
      return { passed, pending, at: boundary };
    }
    acc += seg;
    passed.push(b);
  }
  // 全程走满（progressKm ≥ 折线总长，已由调用方截断）：已走 = 全程，未走段退化为终点单点
  return { passed, pending: [points[points.length - 1]!], at: points[points.length - 1]! };
}

/** 运货单视图派生（纯函数）：completed 不画；progressKm 沿折线切分已走/未走并插值货车位置 */
export function deriveShipmentViews(shipments: readonly Shipment[]): ShipmentView[] {
  const views: ShipmentView[] = [];
  for (const s of shipments) {
    if (s.status === "completed") continue;
    const points = s.route.points;
    const totalKm = s.route.totalKm;
    const progressKm = Math.min(s.progressKm, totalKm);
    const ratio = totalKm > 0 ? progressKm / totalKm : 1;
    const { passed, pending, at } = splitPolylineAtKm(points, progressKm);
    views.push({
      id: s.id,
      poId: s.poId,
      supplier: s.supplier,
      status: s.status,
      statusLabel: SHIPMENT_STATUS_LABEL[s.status],
      points,
      passedPoints: passed,
      pendingPoints: pending,
      truckAt: at,
      progressKm,
      totalKm,
      ratio,
      departedAt: s.departedAt,
      updatedAt: s.updatedAt,
    });
  }
  return views;
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Suppliers = Model.Inst.Suppliers;
  Orders = Model.Inst.Orders;
  Shipments = Model.Inst.Shipments;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => {
        return model[key];
      };
      descriptor.set = (val) => {
        model[key] = val;
      };
      Object.defineProperty(self, key, descriptor);
    });
  }

  /** 会话清理（r26 清理链）：Model 数据态归零——登出/会话失效时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Suppliers = [];
    this.Orders = [];
    this.Shipments = [];
    this.Loading = false;
    this.Error = "";
  }

  /** 业务结果 → 用户文案（0 = 无错误） */
  private MessageOf(result: BusinessResult<unknown>): string {
    if (result.code === 0) return "";
    return (
      AdminController.Inst.ERROR_MESSAGES[result.code]
      ?? AdminController.Inst.STATUS_MESSAGES[500]
      ?? "操作失败"
    );
  }

  /** 装载静态数据（供应商字典 + 采购单列表并行查询） */
  async LoadData(): Promise<void> {
    this.Loading = true;
    this.Error = "";
    try {
      const [suppliers, orders] = await Promise.all([QuerySuppliers(), QueryPurchaseOrders()]);
      if (suppliers.code !== 0) {
        this.Error = this.MessageOf(suppliers);
        return;
      }
      if (orders.code !== 0) {
        this.Error = this.MessageOf(orders);
        return;
      }
      this.Suppliers = suppliers.data as Supplier[];
      this.Orders = orders.data as PurchaseOrder[];
    } finally {
      this.Loading = false;
    }
  }

  /** 运货单快照重查（G4b：视图层每秒调用一次，服务端模拟时钟已把进度推进到位，这里只取快照重画） */
  async LoadShipments(): Promise<void> {
    const result = await QueryShipments();
    if (result.code === 0) this.Shipments = result.data as Shipment[];
  }

  /** PO 计划线视图（每次渲染现派生） */
  Routes(): RouteView[] {
    return deriveRoutes(this.Orders);
  }

  /** 运货单视图（每次 tick 现派生） */
  ShipmentViews(): ShipmentView[] {
    return deriveShipmentViews(this.Shipments);
  }

  /** 按 id 取已装载的采购单快照（G3 信息卡采购单部分数据源；查无 = own 数据范围过滤或竞态） */
  orderById(id: string): PurchaseOrder | null {
    return this.Orders.find((o) => o.id === id) ?? null;
  }

  /** 发货点坐标字典（supplier name → 坐标；地图画供应商点位用） */
  SupplierPoints(): Array<{ name: string; address: GeoAddress }> {
    return this.Suppliers.map((s) => ({ name: s.name, address: s.address }));
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    },
  },
});

export default Controller;
