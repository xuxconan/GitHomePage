// 变更域业务 API（MVC apis 层，D6）：eco.create/submit/approve/release/reject/cancel + 查询。
import type { Bom, Eco, Material, UserName } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 变更单列表（dataScope 过滤在服务端；ECO 无 approvedAt，仅 createdAt 可服务端排序，D24） */
export function QueryEcos(sort?: { field: "createdAt"; order: "asc" | "desc" }) {
  return transportStub.request<Eco[]>("query.list", { resource: "ecos", sort });
}

/** 物料字典（新建页成品/原料下拉 + 抽屉明细名称关联） */
export function QueryMaterials() {
  return transportStub.request<Material[]>("query.list", { resource: "materials" });
}

/** BOM 字典（新建页基线对照决议① + 发布弹窗预览新版本号决议②，d6-plm-pages.md） */
export function QueryBoms() {
  return transportStub.request<Bom[]>("query.list", { resource: "boms" });
}

/** 用户字典（创建人名字关联，D20 同 ERP） */
export function QueryUsers() {
  return transportStub.request<UserName[]>("query.list", { resource: "users" });
}

export interface EcoCreateArgs {
  productCode: string;
  /** 变更后完整明细（非增量 diff，领域文档 §2.9） */
  newLines: { materialCode: string; qty: number }[];
  reason: string;
}

/** 开变更单（守卫：成品存在且为 finished 6001、行物料存在且数量为正 6002、与现 BOM 相同无实质变更 6003（create 即拦，D31）——全服务端） */
export function CreateEco(args: EcoCreateArgs) {
  return transportStub.request<{ id: string }>("eco.create", args);
}

/** 提交审核（落变更基线 baseBomId；守卫：active BOM 存在 4004、与现 BOM 相同 6003） */
export function SubmitEco(id: string) {
  return transportStub.request<{ id: string; baseBomId: string }>("eco.submit", { id });
}

/** 批准（守卫：基线漂移 6004——生效版本已变化须取消后重新提交） */
export function ApproveEco(id: string) {
  return transportStub.request<{ id: string }>("eco.approve", { id });
}

/** 驳回（终态，无出边） */
export function RejectEco(id: string) {
  return transportStub.request<{ id: string }>("eco.reject", { id });
}

/** 发布变更（副作用：生成 BOM-<产品>-v<max+1> 切换 active、旧版 superseded、回填 newBomId） */
export function ReleaseEco(id: string) {
  return transportStub.request<{ id: string; bomId: string }>("eco.release", { id });
}

/** 取消变更（draft 专用；不可恢复——ECO 无 update/delete，建错只能取消重开） */
export function CancelEco(id: string) {
  return transportStub.request<{ id: string }>("eco.cancel", { id });
}
