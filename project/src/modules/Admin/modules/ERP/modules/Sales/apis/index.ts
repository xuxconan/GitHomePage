// 销售域业务 API（MVC apis 层，v1.2-r12）：so.create/confirm/ship/cancel + 查询。
import type { SalesOrder } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 销售单列表（dataScope 过滤在服务端） */
export function QuerySalesOrders() {
  return transportStub.request<SalesOrder[]>("query.list", { resource: "salesOrders" });
}

/** 成品字典（新建页行项目下拉） */
export function QueryMaterials() {
  return transportStub.request<{ code: string; name: string; type: string; price: number }[]>("query.list", { resource: "materials" });
}

export interface SoCreateArgs {
  customer: string;
  lines: { productCode: string; qty: number }[];
}

export function CreateSo(args: SoCreateArgs) {
  return transportStub.request<{ id: string }>("so.create", args);
}

export function ConfirmSo(id: string) {
  return transportStub.request<{ id: string }>("so.confirm", { id });
}

export function ShipSo(id: string, productCode: string, qty: number) {
  return transportStub.request<{ id: string; shippedQty: number }>("so.ship", { id, productCode, qty });
}

export function CancelSo(id: string) {
  return transportStub.request<{ id: string }>("so.cancel", { id });
}
