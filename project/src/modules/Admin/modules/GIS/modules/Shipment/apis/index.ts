// 运货单业务 API（MVC apis 层，d9 G4b）：经 transportStub.request 调查询面。
// 域内自治查询（C15）——与 GIS/Map 的同名查询各自封装，互不共享实例。
import type { Shipment } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 运货单列表（进度由服务端模拟时钟推进，本查询只读快照；shipment:list 权限在服务端把守） */
export function QueryShipments(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }) {
  return transportStub.request<Shipment[]>("query.list", { resource: "shipments", sort });
}
