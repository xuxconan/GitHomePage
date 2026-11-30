// 登录域业务 API 封装（MVC 的 apis 层）：经 transportStub.request（连接层一般化请求）调服务端。
// 会话判定/清理也在此出口（守卫与 controller 经此使用，不直接触碰连接层细节）。
import type { MenuNode, SessionPayload, SessionUser, SmsSendData } from "../../../modules/Server/core";
import { transportStub } from "../../../stub";

export function SendSmsCode(phone: string) {
  return transportStub.request<SmsSendData>("sms.send", { phone });
}

/** 四要素登录（领域文档 D17 v1.5）：uuid 由 controller/model 持有并随 info 传入 */
export function Login(info: {
  username: string;
  password: string;
  phone: string;
  uuid: string;
  smsCode: string;
}) {
  return transportStub.request<SessionPayload>("auth.login", info);
}

export function Logout() {
  return transportStub.request<null>("auth.logout");
}

/** 菜单树（服务端按登录用户权限过滤，动态路由数据源） */
export function LoadMenus() {
  return transportStub.request<MenuNode[]>("auth.menus");
}

/** 会话判定（路由守卫/控制器用）：读服务端签发的会话凭证（同步、无缓存一致性烦恼） */
export function HasSession(): boolean {
  return transportStub.session.read() !== null;
}

/** 当前会话用户（v-perm 权限串来源，v1.2-r12）：未登录返回 null */
export function CurrentUser(): SessionUser | null {
  return transportStub.session.read()?.user ?? null;
}

export function ClearSession(): void {
  transportStub.session.clear();
}
