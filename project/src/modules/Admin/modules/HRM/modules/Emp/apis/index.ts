// 员工档案业务 API（MVC apis 层，H2）：query.list（employees 真实体全字段投影，employee:list 把守）
// + departments/positions 静态字典（登录态）+ emp.create（管理类，随机展示字段服务端生成）。
import type { Department, Employee, EmpCreateArgs, Position } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 全员档案列表（HR 全局视图，不做管理范围过滤；创建时间倒序） */
export function QueryEmployees() {
  return transportStub.request<Employee[]>("query.list", { resource: "employees", sort: { field: "createdAt", order: "desc" } });
}

/** 部门树（表单下拉与筛选用） */
export function QueryDepartments() {
  return transportStub.request<Department[]>("query.list", { resource: "departments" });
}

/** 职位字典（表单下拉与筛选用） */
export function QueryPositions() {
  return transportStub.request<Position[]>("query.list", { resource: "positions" });
}

/** 录入员工（emp:create 管理类；地址/年龄/性别/证书/学历/薪水服务端按职位规则随机生成） */
export function CreateEmployee(args: EmpCreateArgs) {
  return transportStub.request<{ id: string }>("emp.create", args);
}
