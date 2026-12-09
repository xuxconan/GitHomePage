// 查询服务（架构文档 §4.7 免权限分级②）：免权限点但需登录态，按 dataScope 过滤结果集。
// 通用 list；页面统计（StatCard 等）由客户端 controller 自查询快照派生，服务端暂无聚合接口。
import { ERROR_CODE, fail } from "../domain/error-codes";
import { ok, type BusinessResult, type QueryListArgs } from "../dtos";
import type { FactoryDb, SessionUser } from "../domain/types";

const QUERY_RESOURCES = [
  "users",
  "materials",
  "boms",
  "inventoryItems",
  "movements",
  "purchaseOrders",
  "salesOrders",
  "productionOrders",
  "workOrders",
  "equipments",
  "ecos",
] as const;

type QueryResource = (typeof QUERY_RESOURCES)[number];

/** 排序字段白名单（D24）：仅业务时间维度；order ∈ asc/desc 在调用处校验 */
const SORT_FIELDS = ["createdAt", "approvedAt"] as const;

export function createQueryService() {
  function list(
    db: FactoryDb,
    user: SessionUser | undefined,
    args: QueryListArgs | undefined,
  ): BusinessResult<readonly Record<string, unknown>[]> {
    const resource = args?.resource;
    if (typeof resource !== "string" || !(QUERY_RESOURCES as readonly string[]).includes(resource)) {
      fail(ERROR_CODE.UNKNOWN_RESOURCE, `unknown query resource: ${String(resource)}`);
    }
    let rows = db[resource as QueryResource] as unknown as ReadonlyArray<Record<string, unknown>>;
    // 软删除过滤（D25，v1.9）：含 deleted 字段的资源恒不返回已删除数据（先于 dataScope/排序）
    rows = rows.filter((row) => row["deleted"] !== true);
    // 凭据脱敏（v1.2-r20，C13）：users 资源恒剔除 passwordHash——密码哈希只落库比对，任何查询不外泄
    if (resource === "users") {
      rows = rows.map((row) => {
        const rest: Record<string, unknown> = { ...row };
        delete rest["passwordHash"];
        return rest;
      });
    }
    const scope = user?.dataScope ?? "all";
    // own 语义（D14）：单据类资源按 createdBy 过滤；主数据（物料/BOM/设备）无 createdBy 概念不受限
    const scoped =
      scope === "own" && rows.length > 0 && "createdBy" in rows[0]!
        ? rows.filter((row) => row["createdBy"] === user?.id)
        : rows;
    // 服务端排序（D24，v1.9）：field 白名单（防任意字段排序），order asc/desc；非法参数判 1005；
    // 必须服务端排序——客户端排序在分页场景下页内有序但跨页乱序；缺失排序键（如未审核单无 approvedAt）恒排最后
    const sort = args?.sort;
    if (sort !== undefined) {
      const field = (sort as { field?: unknown }).field;
      const order = (sort as { order?: unknown }).order;
      if (
        typeof field !== "string" || !(SORT_FIELDS as readonly string[]).includes(field) ||
        (order !== "asc" && order !== "desc")
      ) {
        fail(ERROR_CODE.VALIDATION, `invalid sort: ${JSON.stringify(sort)}`);
      }
      const sortField = field as (typeof SORT_FIELDS)[number];
      const dir = order === "asc" ? 1 : -1;
      const sorted = [...scoped].sort((x, y) => {
        const a = x[sortField];
        const b = y[sortField];
        const missA = !(sortField in x) || typeof a !== "number";
        const missB = !(sortField in y) || typeof b !== "number";
        if (missA && missB) return 0;
        if (missA) return 1; // 缺失排序键（如未审核单的 approvedAt）恒排最后
        if (missB) return -1;
        return (a - b) * dir;
      });
      return ok(sorted.map((row) => ({ ...row })));
    }
    return ok(scoped.map((row) => ({ ...row }))); // 浅拷贝快照，调用方不得改动服务端状态
  }

  return { list };
}
