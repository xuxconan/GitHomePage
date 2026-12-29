// 部门管理域 API（D12）：departments/positions/roles/deptScopes 查询 + 部门/职位 CRUD + 职位侧角色关联。
// 权限点统一 dept:manage（管理类）；范围由服务端强制校验，客户端只做展示/禁用。
import type {
  Department,
  DeptCreateArgs,
  DeptScope,
  DeptUpdateArgs,
  PosCreateArgs,
  Position,
  PosUpdateArgs,
} from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

export function QueryDepartments() {
  return transportStub.request<Department[]>("query.list", { resource: "departments" });
}

export function QueryPositions() {
  return transportStub.request<Position[]>("query.list", { resource: "positions" });
}

/** 角色名字典（D12 修订：登录态可读，不依赖 role:list，不受角色管理范围过滤） */
export interface RoleNameRow {
  id: string;
  name: string;
}
export function QueryRoleNames() {
  return transportStub.request<RoleNameRow[]>("query.list", { resource: "roleNames" });
}

/** 当前账号的部门管理操作范围（self-scope；未关联职位 hasPosition=false 只读） */
export function QueryDeptScopes() {
  return transportStub.request<DeptScope[]>("query.list", { resource: "deptScopes" });
}

export function CreateDepartment(args: DeptCreateArgs) {
  return transportStub.request<{ id: string }>("dept.create", args);
}

export function UpdateDepartment(args: DeptUpdateArgs) {
  return transportStub.request<{ id: string }>("dept.update", args);
}

export function DeleteDepartment(id: string) {
  return transportStub.request<{ id: string }>("dept.delete", { id });
}

export function CreatePosition(args: PosCreateArgs) {
  return transportStub.request<{ id: string }>("pos.create", args);
}

export function UpdatePosition(args: PosUpdateArgs) {
  return transportStub.request<{ id: string }>("pos.update", args);
}

export function DeletePosition(id: string) {
  return transportStub.request<{ id: string }>("pos.delete", { id });
}

/** 职位侧关联/取消关联角色（1:1；roleId=null 取消） */
export function BindPositionRole(id: string, roleId: string | null) {
  return transportStub.request<{ id: string; roleId: string | null }>("pos.bindRole", { id, roleId });
}
