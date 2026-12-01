// 销售域业务 API（MVC apis 层，v1.2-r12）：so.create/confirm/ship/cancel + 查询。
import type { SalesOrder, User } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 销售单列表（dataScope 过滤在服务端） */
export function QuerySalesOrders(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }) {
  return transportStub.request<SalesOrder[]>("query.list", { resource: "salesOrders", sort });
}

/** 用户字典（创建人/审核人名字关联，D20） */
export function QueryUsers() {
  return transportStub.request<User[]>("query.list", { resource: "users" });
}

/** 成品字典（新建页行项目下拉） */
export function QueryMaterials() {
  return transportStub.request<{ code: string; name: string; type: string; price: number }[]>("query.list", { resource: "materials" });
}

export interface SoCreateArgs {
  id?: string; // 有 = 编辑（so.update，D21）
  customer: string;
  lines: { productCode: string; qty: number }[];
}

export function CreateSo(args: Omit<SoCreateArgs, "id">) {
  return transportStub.request<{ id: string }>("so.create", args);
}

/** 编辑（D21）：pending/rejected 全量替换，重归待审核 */
export function UpdateSo(id: string, args: Omit<SoCreateArgs, "id">) {
  return transportStub.request<{ id: string }>("so.update", { id, ...args });
}

/** 审核（D19/D20）：pass=true 通过（落售价+审核人）；false 驳回（记审核人） */
export function AuditSo(id: string, pass: boolean) {
  return transportStub.request<{ id: string }>("so.audit", { id, pass });
}

export function ShipSo(id: string, productCode: string, qty: number) {
  return transportStub.request<{ id: string; shippedQty: number }>("so.ship", { id, productCode, qty });
}

/** 物理删除（D22）：仅待审核/未通过 */
export function DeleteSo(id: string) {
  return transportStub.request<{ id: string }>("so.delete", { id });
}

/** 归档（D22）：approved/completed → archived */
export function ArchiveSo(id: string) {
  return transportStub.request<{ id: string }>("so.archive", { id });
}
