// 角色域业务 API（MVC apis 层，D7）：query.list（roles / permissions）+ role.create/update/delete。
// 管理范围全部在服务端（D32 全覆盖规则）：roles 只返回操作者可管理的角色，客户端不做范围判断。
// 权限数据只在服务端（d7 决议⑤⑥）：角色的权限显示与选择都要查目录，客户端不内置。
import type { PermissionDef, Role, RoleSaveArgs } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 角色列表（需 role:list；创建时间服务端排序，D24） */
export function QueryRoles(sort?: { field: "createdAt"; order: "asc" | "desc" }) {
  return transportStub.request<Role[]>("query.list", { resource: "roles", sort });
}

/** 权限目录（需 permission:list）：扁平数组，每行带 parent 与依赖权限；数组顺序即树的先序 */
export function QueryPermissions() {
  return transportStub.request<PermissionDef[]>("query.list", { resource: "permissions" });
}

/** 新建角色（守卫全在服务端：授权上限 / 授予守卫 / 超管专属 / 克隆规则 / 权限依赖，8012~8022） */
export function CreateRole(args: Omit<RoleSaveArgs, "id">) {
  return transportStub.request<{ id: string }>("role.create", args);
}

/** 编辑角色（权限、层级或数据范围有变化时，服务端吊销全部持有者的会话，D36） */
export function UpdateRole(id: string, args: Omit<RoleSaveArgs, "id">) {
  return transportStub.request<{ id: string }>("role.update", { id, ...args });
}

/** 删除角色（软删除，D33）：被未删除账户引用时服务端 8019 拒绝 */
export function DeleteRole(id: string) {
  return transportStub.request<{ id: string }>("role.delete", { id });
}
