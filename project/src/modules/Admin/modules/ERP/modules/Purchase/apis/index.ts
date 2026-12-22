// 采购域业务 API（MVC apis 层，v1.2-r13 审核流）：经 transportStub.request 调服务端命令面。
// 业务语义封装归 apis、客户端状态归 controller/model（C15）——本文件只做"方法名 → 服务端命令"的一般化转接。
import type { PurchaseOrder, Supplier, UserName } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 采购单列表（dataScope 过滤在服务端） */
export function QueryPurchaseOrders(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }) {
  return transportStub.request<PurchaseOrder[]>("query.list", { resource: "purchaseOrders", sort });
}

/** 物料字典（新建页行项目下拉；域内自治查询，不做跨域缓存） */
export function QueryMaterials() {
  return transportStub.request<{ code: string; name: string; type: string; price: number }[]>("query.list", { resource: "materials" });
}

/** 用户字典（列表显示创建人/审核人名字，D20：id → displayName 关联） */
export function QueryUsers() {
  return transportStub.request<UserName[]>("query.list", { resource: "users" });
}

/** 供应商字典（新建页供应商下拉，2026-12-22）：只读种子数据；发货地址随单由服务端快照，客户端不传坐标 */
export function QuerySuppliers() {
  return transportStub.request<Supplier[]>("query.list", { resource: "suppliers" });
}

export interface PoSaveArgs {
  id?: string; // 有 = 编辑（po.update）；无 = 新建（po.create）
  supplier: string;
  lines: { materialCode: string; qty: number }[];
}

export function CreatePo(args: Omit<PoSaveArgs, "id">) {
  return transportStub.request<{ id: string }>("po.create", args);
}

export function UpdatePo(id: string, args: Omit<PoSaveArgs, "id">) {
  return transportStub.request<{ id: string }>("po.update", { id, ...args });
}

/** 审核（D19/D20）：pass=true 通过（落成交价+审核人）；false 驳回（记审核人） */
export function AuditPo(id: string, pass: boolean) {
  return transportStub.request<{ id: string }>("po.audit", { id, pass });
}

export function ReceivePo(id: string, materialCode: string, qty: number) {
  return transportStub.request<{ id: string; receivedQty: number }>("po.receive", { id, materialCode, qty });
}

/** 软删除（D22 修订/D25）：仅待审核/未通过，置 deleted 标记后查询不可见；已审核回 PO_NOT_DELETABLE */
export function DeletePo(id: string) {
  return transportStub.request<{ id: string }>("po.delete", { id });
}

/** 归档（D22）：已审核/已完成 → archived */
export function ArchivePo(id: string) {
  return transportStub.request<{ id: string }>("po.archive", { id });
}
