// 认证控制器（§4.7 免权限分级①②）：登录免权限（未登录语义）；logout/currentUser 免权限点但需登录态，
// currentUser 无会话时幂等返回成功（data: null）——登录页是未登录/会话失效的重定向落点（越权测试返回页）。
// 密码走不可逆散列比对（D15/C13）：服务端从不持有明文，即使传输加密被破译也不泄露密码。
import { STORAGE_KEYS, type StorageAdapter } from "../data/storage";
import { buildSessionUser } from "../domain/permissions";
import { ERROR_CODE, fail } from "../domain/error-codes";
import { ok, type BusinessResult } from "../dtos";
import type { FactoryDb, Role, SessionUser, User } from "../domain/types";
import type { HashAlgorithm } from "../security/hash";
import type { createSmsService } from "../services/sms.service";

type SmsService = ReturnType<typeof createSmsService>;

export interface AuthController {
  login(args: { username?: unknown; password?: unknown }): Promise<BusinessResult<SessionUser>>;
  loginBySms(args: { phone?: unknown; smsCode?: unknown }): Promise<BusinessResult<SessionUser>>;
  logout(): BusinessResult<null>;
  currentUser(): BusinessResult<SessionUser | null>;
}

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
    /** 账密登录：用户不存在与密码错误统一文案（防枚举，AUTH_FAILED 1009） */
    async login(args) {
      const username = args?.username;
      const password = args?.password;
      if (typeof username !== "string" || typeof password !== "string" || username === "" || password === "") {
        fail(ERROR_CODE.VALIDATION, "请输入用户名和密码");
      }
      const user = deps.getDb().users.find((u) => u.username === username);
      if (!user) fail(ERROR_CODE.AUTH_FAILED, "用户名或密码错误");
      const digest = await deps.hash.digest(password);
      if (digest !== user.passwordHash) fail(ERROR_CODE.AUTH_FAILED, "用户名或密码错误");
      return ok(openSession(user));
    },

    /** 短信登录：验证码校验语义在 sms.service（一次性 + 尝试上限） */
    async loginBySms(args) {
      const phone = args?.phone;
      const smsCode = args?.smsCode;
      if (typeof phone !== "string" || typeof smsCode !== "string" || phone === "" || smsCode === "") {
        fail(ERROR_CODE.VALIDATION, "请输入手机号和验证码");
      }
      const user = deps.sms.verify(deps.getDb(), phone, smsCode);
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
