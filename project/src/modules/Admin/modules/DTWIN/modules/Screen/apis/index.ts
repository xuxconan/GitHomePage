// 数字孪生域业务 API(d8 §6):状态快照经既有 query.list 消费,服务端零变更。
import type { Equipment, Material } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 设备快照(状态联动:occupied/maintenance/idle → 材质与动画;主数据无 createdBy 不受限) */
export function QueryEquipments() {
  return transportStub.request<Equipment[]>("query.list", { resource: "equipments" });
}

/** 物料快照(材料箱演示:每台设备旁一箱原料) */
export function QueryMaterials() {
  return transportStub.request<Material[]>("query.list", { resource: "materials" });
}
