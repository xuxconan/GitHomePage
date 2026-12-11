// 工单域业务 API（MVC apis 层，D5）：wo.create/pick/start/report/cancel + 查询。
import type { Bom, Equipment, InventoryItem, InventoryMovement, ProductionOrder, UserName, WorkOrder } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 工单列表（dataScope 过滤在服务端；WO 无 approvedAt，仅 createdAt 可服务端排序，D24） */
export function QueryWorkOrders(sort?: { field: "createdAt"; order: "asc" | "desc" }) {
  return transportStub.request<WorkOrder[]>("query.list", { resource: "workOrders", sort });
}

/** 生产订单字典（新建页可开工单的 MO 下拉 + 执行页展示所属 MO） */
export function QueryProductionOrders() {
  return transportStub.request<ProductionOrder[]>("query.list", { resource: "productionOrders" });
}

/** BOM 字典（执行页需料对照：按 WO.bomId 快照取明细，D1） */
export function QueryBoms() {
  return transportStub.request<Bom[]>("query.list", { resource: "boms" });
}

/** 库存余量（执行页需料对照的"现库存"） */
export function QueryInventory() {
  return transportStub.request<InventoryItem[]>("query.list", { resource: "inventoryItems" });
}

/** 用户字典（创建人名字关联，D20 同 ERP） */
export function QueryUsers() {
  return transportStub.request<UserName[]>("query.list", { resource: "users" });
}

/** 设备列表（执行页统计"空闲/维护中"；跨域只读引用，同 d4 §2 约定） */
export function QueryEquipments() {
  return transportStub.request<Equipment[]>("query.list", { resource: "equipments" });
}

/** 库存流水（工单材料台账：按 refId 聚合领料/退料/成品入库，D26） */
export function QueryMovements() {
  return transportStub.request<InventoryMovement[]>("query.list", { resource: "movements" });
}

/** 开工单（守卫：MO released/in_production、active BOM、补产配额 5003——全服务端） */
export function CreateWo(productionOrderId: string, qty: number) {
  return transportStub.request<{ id: string }>("wo.create", { productionOrderId, qty });
}

/** 领料（无参数：按创建时快照 BOM × 批量全量领料，D1；库存不足回 5006） */
export function PickWo(id: string) {
  return transportStub.request<{ id: string; pickedQty: Record<string, number> }>("wo.pick", { id });
}

/** 开工（自动分配 id 最小空闲设备，D8；无空闲回 5004） */
export function StartWo(id: string) {
  return transportStub.request<{ id: string; equipmentId: string }>("wo.start", { id });
}

/** 报工（D11 报工质检合一：合格+报废=批量 5005；合格成品入库 + MO 累计落账 + 释放设备） */
export function ReportWo(id: string, qualified: number, defective: number) {
  return transportStub.request<{ id: string; qualified: number; defective: number }>("wo.report", { id, qualified, defective });
}

/** 取消结清（D26，对齐 SAP TECO）：申报合格数（成品入库）与报废数（落账不入库），
 * 未开始部分用料退库（单件用料 × (批量 − 申报和)，D28）+ 释放设备；未投产工单申报恒 0（D29）。
 * 守卫：非负整数且 qualified + defective ≤ 批量（= 批量为满额补报零退库；超过判 5010）。 */
export function CancelWo(id: string, qualified = 0, defective = 0) {
  return transportStub.request<{ id: string; qualified: number; defective: number }>("wo.cancel", { id, qualified, defective });
}
