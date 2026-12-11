// 生产域业务 API（MVC apis 层，v1.2-r13 审核流）：mo.create/update/audit/delete/release/cancel/archive + 查询。
import type { ProductionOrder, UserName } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 生产订单列表（dataScope 过滤在服务端） */
export function QueryProductionOrders(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }) {
  return transportStub.request<ProductionOrder[]>("query.list", { resource: "productionOrders", sort });
}

/** 用户字典（创建人/审核人名字关联，D20） */
export function QueryUsers() {
  return transportStub.request<UserName[]>("query.list", { resource: "users" });
}

/** 成品字典（新建页下拉） */
export function QueryMaterials() {
  return transportStub.request<{ code: string; name: string; type: string; price: number }[]>("query.list", { resource: "materials" });
}

export function CreateMo(productCode: string, qty: number) {
  return transportStub.request<{ id: string }>("mo.create", { productCode, qty });
}

/** 编辑（D21）：pending/rejected 全量替换，重归待审核 */
export function UpdateMo(id: string, productCode: string, qty: number) {
  return transportStub.request<{ id: string }>("mo.update", { id, productCode, qty });
}

/** 审核（D19/D20） */
export function AuditMo(id: string, pass: boolean) {
  return transportStub.request<{ id: string }>("mo.audit", { id, pass });
}

/** 软删除（D22 修订/D25）：仅待审核/未通过，置 deleted 标记后查询不可见 */
export function DeleteMo(id: string) {
  return transportStub.request<{ id: string }>("mo.delete", { id });
}

export function ReleaseMo(id: string) {
  return transportStub.request<{ id: string }>("mo.release", { id });
}

export function CancelMo(id: string) {
  return transportStub.request<{ id: string }>("mo.cancel", { id });
}

/** 归档（D22）：approved/completed → archived */
export function ArchiveMo(id: string) {
  return transportStub.request<{ id: string }>("mo.archive", { id });
}
