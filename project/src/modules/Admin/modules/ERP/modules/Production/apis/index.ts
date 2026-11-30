// 生产域业务 API（MVC apis 层，v1.2-r12）：mo.create/release/cancel + 查询。
import type { ProductionOrder } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 生产订单列表（dataScope 过滤在服务端） */
export function QueryProductionOrders() {
  return transportStub.request<ProductionOrder[]>("query.list", { resource: "productionOrders" });
}

/** 成品字典（新建页下拉） */
export function QueryMaterials() {
  return transportStub.request<{ code: string; name: string; type: string; price: number }[]>("query.list", { resource: "materials" });
}

export function CreateMo(productCode: string, qty: number) {
  return transportStub.request<{ id: string }>("mo.create", { productCode, qty });
}

export function ReleaseMo(id: string) {
  return transportStub.request<{ id: string }>("mo.release", { id });
}

export function CancelMo(id: string) {
  return transportStub.request<{ id: string }>("mo.cancel", { id });
}
