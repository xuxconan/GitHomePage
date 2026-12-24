// 交易监控业务 API（MVC apis 层，S2）：跨资源只读快照聚合——单据三类 + 工单 + 运货单 + 设备 + 库存 + 物料主数据。
// 页面由管理类权限点 tx:view 把守菜单；底层资源查询按 C6 契约仅要求登录态、dataScope 天然过滤（域内自治，C15）。
// 单据快照按创建时间倒序取（趋势按日分桶在客户端派生，排序只是让最近数据在前便于调试）。
import type {
  Equipment,
  InventoryItem,
  Material,
  ProductionOrder,
  PurchaseOrder,
  SalesOrder,
  Shipment,
  WorkOrder,
} from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 采购单快照 */
export function QueryPurchaseOrders() {
  return transportStub.request<PurchaseOrder[]>("query.list", { resource: "purchaseOrders", sort: { field: "createdAt", order: "desc" } });
}

/** 销售单快照 */
export function QuerySalesOrders() {
  return transportStub.request<SalesOrder[]>("query.list", { resource: "salesOrders", sort: { field: "createdAt", order: "desc" } });
}

/** 生产订单快照 */
export function QueryProductionOrders() {
  return transportStub.request<ProductionOrder[]>("query.list", { resource: "productionOrders", sort: { field: "createdAt", order: "desc" } });
}

/** 工单快照 */
export function QueryWorkOrders() {
  return transportStub.request<WorkOrder[]>("query.list", { resource: "workOrders" });
}

/** 运货单快照（在途统计用） */
export function QueryShipments() {
  return transportStub.request<Shipment[]>("query.list", { resource: "shipments" });
}

/** 设备快照（维护中统计用） */
export function QueryEquipments() {
  return transportStub.request<Equipment[]>("query.list", { resource: "equipments" });
}

/** 库存快照（安全库存告警用） */
export function QueryInventoryItems() {
  return transportStub.request<InventoryItem[]>("query.list", { resource: "inventoryItems" });
}

/** 物料主数据快照（安全库存阈值来源） */
export function QueryMaterials() {
  return transportStub.request<Material[]>("query.list", { resource: "materials" });
}
