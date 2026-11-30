// 库存域业务 API（MVC apis 层，v1.2-r12）：现存量/流水/物料字典查询（只读域）。
import type { InventoryItem, InventoryMovement, Material } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

export function QueryInventoryItems() {
  return transportStub.request<InventoryItem[]>("query.list", { resource: "inventoryItems" });
}

export function QueryMovements() {
  return transportStub.request<InventoryMovement[]>("query.list", { resource: "movements" });
}

export function QueryMaterials() {
  return transportStub.request<Material[]>("query.list", { resource: "materials" });
}
