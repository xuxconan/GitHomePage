// 操作日志业务 API（MVC apis 层，S2）：query.list（operationLogs）纯只读审计视图——无任何命令。
// log:list 超管专属在服务端把守（S1 用户裁决）；时间维度 at 为 S1 新增的服务端排序白名单字段。
import type { OperationLog } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 操作日志列表（仅超管可查；时间维度 at 服务端排序——白名单见 query.service SORT_FIELDS） */
export function QueryOperationLogs(sort?: { field: "at"; order: "asc" | "desc" }) {
  return transportStub.request<OperationLog[]>("query.list", { resource: "operationLogs", sort });
}
