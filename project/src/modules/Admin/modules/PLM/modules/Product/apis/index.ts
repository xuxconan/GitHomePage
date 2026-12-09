// 产品资料域业务 API（MVC apis 层，D6）：BOM 只读查询 + 物料字典。
// BOM 无独立命令（唯一变更入口是 ECO release，I7 生效后全字段不可变）。
import type { Bom, Material } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** BOM 版本列表（dataScope 不适用主数据；BOM 无 approvedAt，仅 createdAt 可服务端排序，D24） */
export function QueryBoms(sort?: { field: "createdAt"; order: "asc" | "desc" }) {
  return transportStub.request<Bom[]>("query.list", { resource: "boms", sort });
}

/** 物料字典（抽屉明细名称关联） */
export function QueryMaterials() {
  return transportStub.request<Material[]>("query.list", { resource: "materials" });
}
