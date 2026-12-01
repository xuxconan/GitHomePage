// 查询服务（架构文档 §4.7 免权限分级②）：免权限点但需登录态，按 dataScope 过滤结果集。
// 本次交付通用 list；页面级聚合（看板统计等）随业务页面按需补充（D4~D6）。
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
    const rows = db[resource as QueryResource] as unknown as ReadonlyArray<Record<string, unknown>>;
    const scope = user?.dataScope ?? "all";
    // own 语义（D14）：单据类资源按 createdBy 过滤；主数据（物料/BOM/设备）无 createdBy 概念不受限
    const scoped =
      scope === "own" && rows.length > 0 && "createdBy" in rows[0]!
        ? rows.filter((row) => row["createdBy"] === user?.id)
        : rows;
    return ok(scoped.map((row) => ({ ...row }))); // 浅拷贝快照，调用方不得改动服务端状态
  }

  return { list };
}
