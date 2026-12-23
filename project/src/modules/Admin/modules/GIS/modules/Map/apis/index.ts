// GIS 物流地图业务 API（MVC apis 层，d9 立项 2026-12-22）：经 transportStub.request 调查询面。
// 域内自治查询（C15，不做跨域缓存）——与 ERP 各模块同名的查询各自封装，互不共享实例。
import type { PurchaseOrder, Shipment, Supplier } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 供应商字典（发货点坐标来源，只读种子数据） */
export function QuerySuppliers() {
  return transportStub.request<Supplier[]>("query.list", { resource: "suppliers" });
}

/** 采购单列表（待审核计划线数据源；dataScope 过滤在服务端） */
export function QueryPurchaseOrders(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }) {
  return transportStub.request<PurchaseOrder[]>("query.list", { resource: "purchaseOrders", sort });
}

/** 运货单列表（G4b 动画数据源：路线折线 + 实时进度；模拟时钟在服务端推进，本查询只读快照） */
export function QueryShipments() {
  return transportStub.request<Shipment[]>("query.list", { resource: "shipments" });
}
