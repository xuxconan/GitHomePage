// 权限目录域业务 API（MVC apis 层，D7）：query.list（permissions）——只读域，无命令。
// 权限数据只在服务端（d7 决议⑤⑥）：权限查询页与角色域共用同一资源，各经本接口取目录扁平数组，客户端不内置。
import type { PermissionDef } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 权限目录（需 permission:list）：扁平数组，每行带 parent 与依赖权限；数组顺序即树的先序 */
export function QueryPermissions() {
  return transportStub.request<PermissionDef[]>("query.list", { resource: "permissions" });
}
