// 工作台业务 API（MVC apis 层，S4）：跨资源只读快照聚合——我的通知 + 三类单据 + 用户名字典。
// 全部复用既有查询资源（数据权限服务端天然过滤：own 用户只见自己的单据）；域内自治（C15）。
import type {
  Notification,
  ProductionOrder,
  PurchaseOrder,
  SalesOrder,
  UserName,
  WorkOrder,
} from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 我的通知（createdAt 倒序；未读数与最近通知派生用） */
export function QueryNotifications() {
  return transportStub.request<Notification[]>("query.list", { resource: "notifications", sort: { field: "createdAt", order: "desc" } });
}

/** 采购单快照（待办/我发起派生用） */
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

/** 工单快照（我发起含工单——车间角色的主要发起单据） */
export function QueryWorkOrders() {
  return transportStub.request<WorkOrder[]>("query.list", { resource: "workOrders", sort: { field: "createdAt", order: "desc" } });
}

/** 用户名字典（待办卡创建人 id → 姓名；含已删除账户的成文例外 D25） */
export function QueryUserNames() {
  return transportStub.request<UserName[]>("query.list", { resource: "users" });
}
