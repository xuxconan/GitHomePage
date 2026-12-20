// 数字孪生域业务 API(d8):状态与仓库数据经既有 query.list 消费,服务端零变更(employees 为 r30 新资源)。
import type { EmployeeProfile, Equipment, InventoryItem, Material, WorkOrder } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 设备快照(状态联动:occupied/maintenance/idle → 材质与动画;主数据无 createdBy 不受限) */
export function QueryEquipments() {
  return transportStub.request<Equipment[]>("query.list", { resource: "equipments" });
}

/** 物料主数据(材料箱 prefab 按物料 code 选型) */
export function QueryMaterials() {
  return transportStub.request<Material[]>("query.list", { resource: "materials" });
}

/** 物料现存量(材料/产品仓面板数量;含原料与成品) */
export function QueryInventoryItems() {
  return transportStub.request<InventoryItem[]>("query.list", { resource: "inventoryItems" });
}

/** 工单快照(设备详情卡的生产信息:当前工单/产品/进度) */
export function QueryWorkOrders() {
  return transportStub.request<WorkOrder[]>("query.list", { resource: "workOrders" });
}

/** 员工列表(r30:暂投影未删除账户,雇员实体将来随迁;需 employee:list。v2.9/D43:投影带工号与工作状态) */
export function QueryEmployees() {
  return transportStub.request<EmployeeProfile[]>("query.list", { resource: "employees" });
}
