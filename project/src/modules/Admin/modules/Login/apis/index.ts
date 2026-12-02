// 登录域业务 API 封装（MVC 的 apis 层）：经 transportStub.request（连接层一般化请求）调服务端。
// 会话判定/清理也在此出口（守卫与 controller 经此使用，不直接触碰连接层细节）。
// "记住凭据"本地缓存同样收口在本层（v1.2-r19）：加密/有效期/清除语义见下方常量注记。
import { aesGcmAlgorithm } from "../../../modules/Server/core/security/algorithm"; // 规则③：算法单文件直引（ESLint 豁免，stub 中转同例）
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

// ── 记住凭据（v1.2-r19）：仅用户名 + 手机号（密码永不落盘，交给浏览器密码管理器）──
// 存储 = localStorage["factory-sim:remember:v1"] = { exp, data }；
// data = AES-GCM(JSON{username, phone})，密钥材料为本地固定常量——演示级"不落明文"，
// 不是安全边界（与 C9 话术一致：真实强度不构成安全边界，边界是服务端权限校验）。
// 有效期 7 天：读取时过期即删（打开登录页的装载动作承担"过期清理"语义，失效数据不自动填入）；
// 用户取消勾选时登录成功 → ClearRememberInfo 删除缓存。
const REMEMBER_KEY = "factory-sim:remember:v1";
const REMEMBER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// base64(32 字节) 的固定本地密钥材料——aesGcmAlgorithm 的 material 契约（algorithm.ts:6），非合法 base64 会抛错
const REMEMBER_KEY_MATERIAL = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

interface RememberPayload {
  username: string;
  phone: string;
}

/** 勾选记住时登录成功调用：加密写入并刷新 7 天有效期 */
export async function SaveRememberInfo(username: string, phone: string): Promise<void> {
  const data = await aesGcmAlgorithm.encrypt(
    JSON.stringify({ username, phone } satisfies RememberPayload),
    { material: REMEMBER_KEY_MATERIAL },
  );
  localStorage.setItem(REMEMBER_KEY, JSON.stringify({ exp: Date.now() + REMEMBER_TTL_MS, data }));
}

/** 打开登录页装载：过期/损坏数据在读时即删并返回 null（失效数据不自动填入）；有效则解密返回 */
export async function ReadRememberInfo(): Promise<RememberPayload | null> {
  const raw = localStorage.getItem(REMEMBER_KEY);
  if (raw === null) return null;
  let data = "";
  let exp = 0;
  try {
    const parsed = JSON.parse(raw) as { exp?: unknown; data?: unknown };
    exp = typeof parsed.exp === "number" ? parsed.exp : 0;
    data = typeof parsed.data === "string" ? parsed.data : "";
  } catch {
    localStorage.removeItem(REMEMBER_KEY); // 结构损坏视为无效，自愈清除
    return null;
  }
  if (data === "" || Date.now() >= exp) {
    localStorage.removeItem(REMEMBER_KEY); // 过期即删（7 天失效语义）
    return null;
  }
  try {
    const plain = await aesGcmAlgorithm.decrypt(data, { material: REMEMBER_KEY_MATERIAL });
    const payload = JSON.parse(plain) as RememberPayload;
    return typeof payload.username === "string" && typeof payload.phone === "string" ? payload : null;
  } catch {
    localStorage.removeItem(REMEMBER_KEY); // 密文损坏（密钥不符/被篡改）自愈清除
    return null;
  }
}

/** 未勾选记住时登录成功调用：删除本地缓存 */
export function ClearRememberInfo(): void {
  localStorage.removeItem(REMEMBER_KEY);
}
