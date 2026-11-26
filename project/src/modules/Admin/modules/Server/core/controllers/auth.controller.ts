// 认证控制器（§4.7 免权限分级①②）：四要素登录免权限（未登录语义）；logout/currentUser 免权限点但需登录态，
// currentUser 无会话时幂等返回成功（data: null）——登录页是未登录/会话失效的重定向落点（越权测试返回页）。
// 四要素（领域文档 D17 v1.4）：账号+密码+手机号+短信验证码同时验证。
// 校验顺序：字段完整性 → 手机号格式（服务端兜底）→ 验证码（先验后消费，防爆破复用）→ 账密匹配。
// 凭据走不可逆散列比对（D15/C13）：服务端从不持有明文，即使传输加密被破译也不泄露密码。
import { STORAGE_KEYS, type StorageAdapter } from "../data/storage";
import { buildSessionUser } from "../domain/permissions";
import { ERROR_CODE, fail } from "../domain/error-codes";
import { ok, type BusinessResult } from "../dtos";
import type { FactoryDb, Role, SessionUser, User } from "../domain/types";
import type { HashAlgorithm } from "../security/hash";
import type { createSmsService } from "../services/sms.service";

type SmsService = ReturnType<typeof createSmsService>;

export interface LoginArgs {
  username?: unknown;
  password?: unknown;
  phone?: unknown;
  smsCode?: unknown;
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
    /** 四要素登录：字段完整性 → 手机号格式（兜底）→ 验证码（先验后消费 1007）→ 账密/手机号匹配（1009） */
    async login(args) {
      const { username, password, phone, smsCode } = args ?? {};
      if (
        typeof username !== "string" || username === "" ||
        typeof password !== "string" || password === "" ||
        typeof phone !== "string" || phone === "" ||
        typeof smsCode !== "string" || smsCode === ""
      ) {
        fail(ERROR_CODE.VALIDATION, "请完整输入账号、密码、手机号和验证码");
      }
      if (!PHONE_PATTERN.test(phone)) {
        fail(ERROR_CODE.VALIDATION, "手机号格式不正确"); // 服务端兜底（前端发送前已本地拦截）
      }
      // 验证码先验后消费（1007）：一次性语义使爆破者无法复用同一码尝试多个密码
      const smsUser = deps.sms.verify(deps.getDb(), phone, smsCode);
      // 账密匹配（1009 统一文案防枚举）：用户名与手机号必须指向同一账户
      const user = deps.getDb().users.find((u) => u.username === username);
      if (!user || user.id !== smsUser.id) fail(ERROR_CODE.AUTH_FAILED, "账号、密码或手机号不匹配");
      const digest = await deps.hash.digest(password);
      if (digest !== user.passwordHash) fail(ERROR_CODE.AUTH_FAILED, "账号、密码或手机号不匹配");
      return ok(openSession(user));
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
