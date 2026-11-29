// 认证控制器（§4.7 免权限分级①②）：四要素登录免权限（未登录语义）；logout/currentUser 免权限点但需登录态，
// currentUser 无会话时幂等返回成功（data: null）——登录页是未登录/会话失效的重定向落点（越权测试返回页）。
// 四要素（领域文档 D17 v1.5）：账号+密码+手机号+短信验证码同时验证；验证码绑定发送会话 uuid。
// 校验顺序与错误分离：字段完整性 → 手机号格式（兜底）→ 登录信息匹配（1009，不消费验证码不计尝试）
// → 验证码校验（uuid+码，1007 计数，两类皆错时优先提示验证码错误）→ 全部通过才消费建会话。
// 凭据走不可逆散列比对（D15/C13）：服务端从不持有明文，即使传输加密被破译也不泄露密码。
import { STORAGE_KEYS, type StorageAdapter } from "../data/storage";
import { buildSessionUser } from "../domain/permissions";
import { ERROR_CODE, fail } from "../domain/error-codes";
import { ok, type BusinessResult } from "../dtos";
import type { FactoryDb, Role, SessionUser, User } from "../domain/types";
import type { HashAlgorithm } from "../security/hash";
import type { createDemoService } from "../services/demo.service";
import type { createSmsService } from "../services/sms.service";

type SmsService = ReturnType<typeof createSmsService>;
type DemoService = ReturnType<typeof createDemoService>;

export interface LoginArgs {
  username?: unknown;
  password?: unknown;
  phone?: unknown;
  smsCode?: unknown;
  uuid?: unknown; // 验证码绑定发送会话（D17 v1.5）：由客户端桩内存自动携带
}

export interface AuthController {
  login(args: LoginArgs): Promise<BusinessResult<SessionUser>>;
  logout(): BusinessResult<null>;
  currentUser(): BusinessResult<SessionUser | null>;
}

const PHONE_PATTERN = /^1[3-9]\d{9}$/;

export function createAuthController(deps: {
  getDb: () => FactoryDb;
  storage: StorageAdapter;
  hash: HashAlgorithm;
  sms: SmsService;
  demo: DemoService;
}): AuthController {
  function rolesOf(db: FactoryDb, user: User): Role[] {
    const roles: Role[] = [];
    for (const id of user.roleIds) {
      const role = db.roles.find((r) => r.id === id);
      if (role) roles.push(role);
    }
    return roles;
  }

  function openSession(user: User): SessionUser {
    const session = buildSessionUser(user, rolesOf(deps.getDb(), user));
    deps.storage.set(STORAGE_KEYS.session, JSON.stringify(session));
    return session;
  }

  return {
    /** 四要素登录（D17 v1.5）：字段完整性 → 手机号格式（兜底）→ 登录信息匹配（1009，不消费
     *  验证码不计尝试）→ 验证码校验（uuid+码，1007 计数，优先于登录错误提示）→ 消费建会话 */
    async login(args) {
      const { username, password, phone, smsCode, uuid } = args ?? {};
      if (
        typeof username !== "string" || username === "" ||
        typeof password !== "string" || password === "" ||
        typeof phone !== "string" || phone === "" ||
        typeof smsCode !== "string" || smsCode === ""
      ) {
        fail(ERROR_CODE.LOGIN_FIELDS_INCOMPLETE); // 服务端兜底（前端有本地必填提示位）
      }
      if (!PHONE_PATTERN.test(phone)) {
        fail(ERROR_CODE.PHONE_FORMAT_INVALID, `bad phone format: ${phone}`); // 服务端兜底（前端发送前已本地拦截）
      }
      // 登录信息结算（先解析不结算失败）：账号+密码(hash)+手机号指向同一用户？
      const user = deps.getDb().users.find((u) => u.username === username) ?? null;
      let loginOk = false;
      if (user && user.phone === phone) {
        const digest = await deps.hash.digest(password);
        loginOk = digest === user.passwordHash;
      }
      // 验证码校验（uuid+码，1007 计数）——**两类皆错时优先提示验证码错误**（校验先于登录结算失败，D17 v1.5）
      deps.sms.checkCode(deps.getDb(), phone, smsCode, typeof uuid === "string" ? uuid : "");
      // 验证码通过后结算登录信息（1009）——此时不消费验证码不计尝试
      if (!loginOk || !user) fail(ERROR_CODE.AUTH_FAILED, "username/password/phone mismatch");
      // 登录成功才消费验证码（一次性）
      deps.sms.consume(phone);
      const session = openSession(user);
      // 演示数据 ensure（Phase C/C1）：登录成功后同步执行（三态检查，必要时生成），结束后才返回登录成功
      deps.demo.ensureDemoData(session);
      return ok(session);
    },

    /** 幂等：无会话也返回成功 */
    logout() {
      deps.storage.remove(STORAGE_KEYS.session);
      return ok(null);
    },

    /** 无会话幂等返回 data: null（路由守卫据此重定向登录页） */
    currentUser() {
      const raw = deps.storage.get(STORAGE_KEYS.session);
      if (raw === null) return ok(null);
      try {
        return ok(JSON.parse(raw) as SessionUser);
      } catch {
        return ok(null); // 会话数据损坏视为未登录
      }
    },
  };
}
