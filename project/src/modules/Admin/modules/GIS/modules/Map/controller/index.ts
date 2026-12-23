// GIS 物流地图 Controller（MVC，d9 立项 2026-12-22）：数据装载编排 + 动线派生（纯函数可测）。
// 地图交互全在视图层（Leaflet 实例不入 Model），controller 只管"查什么数据、画出哪些线"。
import AdminController from "../../../../../controller";

import { FACTORY_ADDRESS, type BusinessResult, type GeoAddress, type PurchaseOrder, type Supplier } from "../../../../Server/core";

import Model from "./model";

import { QueryPurchaseOrders, QuerySuppliers } from "../apis";

/** 动线状态元数据（着色/线型/图例文案）：rejected 未成交无物流、archived 已归档不展示 */
export const ROUTE_STATUS_META: Readonly<Record<string, { color: string; dashArray?: string; label: string }>> = {
  pending: { color: "#9aa7b4", dashArray: "6 8", label: "待审核 · 计划线" },
  approved: { color: "#8aadd0", label: "已审核 · 在途" },
  completed: { color: "#4dba87", label: "已完成 · 收满" },
};

/** 地图折线视图（G2）：发货点 → 工厂收货点（FACTORY_ADDRESS 全局常量） */
export interface RouteView {
  readonly id: string; // PO 单号
  readonly supplier: string;
  readonly status: PurchaseOrder["status"];
  readonly meta: (typeof ROUTE_STATUS_META)[string];
  readonly from: readonly [number, number]; // [lat, lng] 发货点（shipFrom 快照）
  readonly to: readonly [number, number]; // [lat, lng] 工厂收货点
}

/** 动线派生（纯函数）：未删除且状态 ∈ ROUTE_STATUS_META 的采购单 → 折线视图；无 shipFrom 快照的行跳过（防御性，v5 后不可达） */
export function deriveRoutes(orders: readonly PurchaseOrder[]): RouteView[] {
  const to: readonly [number, number] = [FACTORY_ADDRESS.lat, FACTORY_ADDRESS.lng];
  const routes: RouteView[] = [];
  for (const order of orders) {
    if (order.deleted === true) continue;
    const meta = ROUTE_STATUS_META[order.status];
    if (!meta || !order.shipFrom) continue;
    routes.push({
      id: order.id,
      supplier: order.supplier,
      status: order.status,
      meta,
      from: [order.shipFrom.lat, order.shipFrom.lng],
      to,
    });
  }
  return routes;
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Suppliers = Model.Inst.Suppliers;
  Orders = Model.Inst.Orders;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return model[key]; };
      descriptor.set = (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }

  /** 会话清理（r26 清理链）：Model 数据态归零——登出/会话失效时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Suppliers = [];
    this.Orders = [];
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

  /** 装载地图数据（供应商字典 + 采购单列表并行查询） */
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

  /** 动线视图（每次渲染现派生，不落 Model 状态） */
  Routes(): RouteView[] {
    return deriveRoutes(this.Orders);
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
    }
  }
});

export default Controller;
