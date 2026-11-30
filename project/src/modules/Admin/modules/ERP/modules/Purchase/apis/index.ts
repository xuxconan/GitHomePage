// 采购域业务 API（MVC apis 层，v1.2-r12）：经 transportStub.request 调服务端命令面。
// 业务语义封装归 apis、客户端状态归 controller/model（C15）——本文件只做"方法名 → 服务端命令"的一般化转接。
import type { PurchaseOrder } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 采购单列表（dataScope 过滤在服务端） */
export function QueryPurchaseOrders() {
  return transportStub.request<PurchaseOrder[]>("query.list", { resource: "purchaseOrders" });
}

/** 物料字典（新建页行项目下拉；域内自治查询，不做跨域缓存） */
export function QueryMaterials() {
  return transportStub.request<{ code: string; name: string; type: string; price: number }[]>("query.list", { resource: "materials" });
}

export interface PoCreateArgs {
  supplier: string;
  lines: { materialCode: string; qty: number }[];
}

export function CreatePo(args: PoCreateArgs) {
  return transportStub.request<{ id: string }>("po.create", args);
}

export function ConfirmPo(id: string) {
  return transportStub.request<{ id: string }>("po.confirm", { id });
}

export function ReceivePo(id: string, materialCode: string, qty: number) {
  return transportStub.request<{ id: string; receivedQty: number }>("po.receive", { id, materialCode, qty });
}

export function CancelPo(id: string) {
  return transportStub.request<{ id: string }>("po.cancel", { id });
}
