// 考勤域业务 API（MVC apis 层，D10）：query.list（attendances 打卡流水，att:list 把守，服务端 at 倒序）
// + employees（员工筛选项数据源——HR 角色经 HR 子树天然持有 employee:list）。
import type { Attendance, Employee } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 全量打卡流水（服务端最新在前；筛选/分页由页面客户端完成，Oplog 先例） */
export function QueryAttendances() {
  return transportStub.request<Attendance[]>("query.list", { resource: "attendances", sort: { field: "at", order: "desc" } });
}

/** 全员档案（员工筛选项与编号/姓名展示的数据源） */
export function QueryEmployees() {
  return transportStub.request<Employee[]>("query.list", { resource: "employees", sort: { field: "createdAt", order: "desc" } });
}
