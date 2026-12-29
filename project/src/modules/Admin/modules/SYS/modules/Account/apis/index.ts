// 账户域业务 API（MVC apis 层，D7）：query.list（accounts / roles）+ user.create/update/resetPassword/delete。
// 管理范围全部在服务端（D32 全覆盖规则）：accounts / roles 只返回操作者可管理的对象，客户端不做范围判断。
import type { AccountLinkRow, Role, User, UserCreateArgs, UserRevealPasswordData, UserResetPasswordData, UserUpdateArgs } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 账户列表行（query.list("accounts")，D35）：User 去掉 passwordHash 与 passwordCipher（凭据脱敏，C13/D39——
 *  密码明文只能经超管专属命令 user.revealPassword 单条取回）+ 派生的账户层级（不落库，无角色为 0） */
export type AccountRow = Omit<User, "passwordHash" | "passwordCipher"> & { level: number; linkedEmployeeId?: string | null };
export type { AccountLinkRow } from "../../../../Server/core";

/** 账户列表（需 user:list；创建时间服务端排序，D24） */
export function QueryAccounts(sort?: { field: "createdAt"; order: "asc" | "desc" }) {
  return transportStub.request<AccountRow[]>("query.list", { resource: "accounts", sort });
}

/** 可选角色（需 role:list）：账户行角色名关联 + 新建/编辑页角色复选框的选项 = 操作者可管理的角色 */
export function QueryRoles() {
  return transportStub.request<Role[]>("query.list", { resource: "roles" });
}

/** 新建账户（客户端提交明文初始密码，散列在服务端完成——客户端不接触 passwordHash，D36） */
export function CreateUser(args: UserCreateArgs) {
  return transportStub.request<{ id: string }>("user.create", args);
}

/** 编辑账户（账号创建后不可修改，入参不含 username；账户表单不提供改密，改密统一走重置密码） */
export function UpdateUser(args: UserUpdateArgs) {
  return transportStub.request<{ id: string }>("user.update", args);
}

/** 重置密码（复用 user:edit）：服务端生成随机 6 位数字密码，明文只随本次响应返回一次 */
export function ResetUserPassword(id: string) {
  return transportStub.request<UserResetPasswordData>("user.resetPassword", { id });
}

/** 查看密码（D39，仅演示环境）：超管专属命令——服务端解密后返回明文；列表资源不带任何密码，点击眼睛时才单条取回 */
export function RevealUserPassword(id: string) {
  return transportStub.request<UserRevealPasswordData>("user.revealPassword", { id });
}

/** 删除账户（软删除，D33）：删除后不可登录，名下单据与审计字段保留 */
export function DeleteUser(id: string) {
  return transportStub.request<{ id: string }>("user.delete", { id });
}

/** 当前领导的待关联员工待办（D12，self-scope）：账户新建页"关联员工"下拉数据源 */
export function QueryAccountLinkRequests() {
  return transportStub.request<AccountLinkRow[]>("query.list", { resource: "accountLinkRequests" });
}
