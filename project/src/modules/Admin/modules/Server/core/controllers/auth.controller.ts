// 认证控制器（§4.7 免权限分级①②）：四要素登录免权限（未登录语义）；logout/currentUser/menus
// 免权限点但需登录态（token 校验）。token 机制（架构文档 v1.2-r8）：登录签发随机 token →
// 内存 KV（auth:token:* → userId，TTL 2h，服务端权威、不落盘）→ 登录响应 { token, user } →
// 会话存储升级为 { token, user }；此后请求报文携带 token，服务端先验 token 再执行；
// token 无效/过期 → 业务码 1001（会话失效，与 401 传输密钥失效分层）；登出吊销 token。
// 四要素（领域文档 D17 v1.5）与错误分离校验顺序不变；凭据走不可逆散列比对（D15/C13）。
// 账户与角色管理（v1.2-r23，D33/D36）：token 按账户建索引，账户或其所挂角色的权限变更后吊销会话；
// 散列前置——命令总线同步而散列异步，user.create / user.resetPassword 的密码在这里完成散列后才进总线。
// v2.5（D39，仅演示环境）：加密同理，密码密文与散列成对落库供超管查看；user.revealPassword 方向相反——
// 命令总线校验并取回密文，在这里解密后才返回明文。
import { STORAGE_KEYS, type StorageAdapter } from "../data/storage";
import { filterMenus, MENU_TREE, type MenuNode } from "../data/menus";
import { buildSessionUser, rolesOf } from "../domain/permissions";
import { ERROR_CODE, fail } from "../domain/error-codes";
import { ok, type BusinessResult } from "../dtos";
import { PHONE_PATTERN, type FactoryDb, type SessionUser, type User } from "../domain/types";
import type { createEngineService } from "../services/engine.service";
import type { MemoryKv } from "../services/kv.service";
import type { HashAlgorithm } from "../security/hash";
import type { PasswordVault } from "../security/vault";
import type { createSmsService } from "../services/sms.service";

type SmsService = ReturnType<typeof createSmsService>;
type Engine = ReturnType<typeof createEngineService>;

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
/** 密码策略（D36）：6~32 位且不含空白字符 */
const PASSWORD_PATTERN = /^\S{6,32}$/;

/** 登录会话凭证（客户端会话存储形状）：token 由服务端签发，user 为角色快照 */
export interface SessionPayload {
  token: string;
  user: SessionUser;
}

export interface LoginArgs {
  username?: unknown;
  password?: unknown;
  phone?: unknown;
  smsCode?: unknown;
  uuid?: unknown; // 验证码绑定发送会话（D17 v1.5）：由客户端 Login model 内存持有，随登录入参回传
}

export interface AuthController {
  login(args: LoginArgs): Promise<BusinessResult<SessionPayload>>;
  /** 校验 token → 会话用户（无效/过期返回 null，由 transport 转业务码 1001） */
  verifyToken(token: string | undefined): SessionUser | null;
  /** 吊销 token + 清理会话存储 */
  logout(token: string | undefined): BusinessResult<null>;
  menus(token: string | undefined): BusinessResult<MenuNode[]>;
  /** 吊销某账户的全部 token（D36 会话吊销）：账户或其所挂角色的权限变更后，客户端的过期快照随之失效 */
  revokeUserTokens(userId: string): void;
  /** 散列前置（D36）：user.create 的明文密码在进入命令总线前完成散列（密码策略也在散列前校验）与加密（D39），handler 只收 passwordHash 与 passwordCipher */
  createUser(user: SessionUser, args: unknown): Promise<BusinessResult<unknown>>;
  /** 上级重置密码（D36）：生成随机 6 位数字密码，散列与加密后进总线；明文只随本次响应返回一次（密码密文留库，供超管再查看，D39） */
  resetPassword(user: SessionUser, args: unknown): Promise<BusinessResult<unknown>>;
  /** 查看密码（D39，仅演示环境）：命令总线完成权限与管理范围校验并取回密码密文，在这里解密后返回明文；密文无法解读 → 8023 */
  revealPassword(user: SessionUser, args: unknown): Promise<BusinessResult<unknown>>;
  /** 自助修改密码（D41，v2.7）：免权限分级②——改密者与目标恒为本人（会话即身份），无越权面。
   *  旧密码验证（8024）→ 新密码策略（8011）→ 散列与加密前置 → 直接落库（免权限命令不经 dispatch，同查询服务直读 db 模式）
   *  → 吊销该账户全部会话（本人需重新登录） */
  changePassword(user: SessionUser, args: unknown): Promise<BusinessResult<null>>;
}

export function createAuthController(deps: {
  getDb: () => FactoryDb;
  storage: StorageAdapter;
  hash: HashAlgorithm;
  vault: PasswordVault;
  sms: SmsService;
  kv: MemoryKv;
  random: () => number;
  now: () => number;
  demo: { ensureDemoData(user: SessionUser): void };
  /** 考勤演示数据 ensure（D10）：demo ensure 之后调用（demo 分支②重建种子会清空 attendances，后跑恰好补生成） */
  attendance: { ensureAttendance(): void };
  engine: Engine;
}): AuthController {
  /** 某账户名下的全部 token（按账户的索引，供会话吊销用；索引随每次签发续期，恒不早于其中的 token 过期） */
  function tokensOf(userId: string): string[] {
    return (deps.kv.get(`auth:user-tokens:${userId}`) as string[] | undefined) ?? [];
  }

  /** 签发随机 token：内存 KV 持有（userId → 会话用户），TTL 2h，服务端权威 */
  function issueToken(user: User): string {
    const token = Array.from({ length: 32 }, () => "0123456789abcdef"[Math.floor(deps.random() * 16)]).join("");
    deps.kv.set(`auth:token:${token}`, user.id, TOKEN_TTL_MS);
    deps.kv.set(`auth:user-tokens:${user.id}`, [...tokensOf(user.id), token], TOKEN_TTL_MS);
    return token;
  }

  function openSession(user: User): SessionPayload {
    const session = buildSessionUser(user, rolesOf(user, deps.getDb().roles));
    const token = issueToken(user);
    deps.storage.set(STORAGE_KEYS.session, JSON.stringify({ token, user: session }));
    return { token, user: session };
  }

  return {
    /** 四要素登录（D17 v1.5）：字段完整性 → 手机号格式（兜底）→ 登录信息匹配（8001，不消费
     *  验证码不计尝试）→ 验证码校验（uuid+码，9002 计数，优先于登录错误提示）→ 消费建会话 */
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
      // 登录信息匹配（账号+密码(hash)+手机号指向同一用户）——失败 8001；此时不消费验证码不计尝试，
      // 用户改对密码即可用原验证码重试（码 TTL 5 分钟兜底）；软删除账户等同不存在（D33）
      const user = deps.getDb().users.find((u) => !u.deleted && u.username === username) ?? null;
      let loginOk = false;
      if (user && user.phone === phone) {
        const digest = await deps.hash.digest(password);
        loginOk = digest === user.passwordHash;
      }
      // 验证码校验（uuid+码，9002 计数）——**两类皆错时优先提示验证码错误**（校验先于登录结算失败，D17 v1.5）
      deps.sms.checkCode(deps.getDb(), phone, smsCode, typeof uuid === "string" ? uuid : "");
      // 验证码通过后结算登录信息（8001）——此时不消费验证码不计尝试
      if (!loginOk || !user) fail(ERROR_CODE.AUTH_FAILED, "username/password/phone mismatch");
      // 演示数据 ensure（Phase C/C1）：**先于 openSession/验证码消费**（A14）——分支②就地重建种子会清除
      // 自建账户（U-010+）：若先生成会话再重建，登录返回成功但账户已不存在，下一请求即 1001 且此后永远
      // AUTH_FAILED（静默幽灵账户）。重建后从新 db 重新解析登录者：种子账户拿新引用继续；自建账户被重建
      // 清除则按 8001 诚实失败（验证码未消费，可重试）。生成立固定以种子超管 admin 身份执行（v1.2-r20），
      // 不依赖登录者权限集——普通角色账户登录时 ensure 仍可完整生成全链命令。
      const db = deps.getDb();
      const seedAdmin = db.users.find((u) => u.username === "admin") ?? db.users[0]!;
      deps.demo.ensureDemoData(buildSessionUser(seedAdmin, rolesOf(seedAdmin, db.roles)));
      deps.attendance.ensureAttendance(); // 考勤演示数据 ensure（D10）：demo 之后（重建种子清空 attendances 后恰好补生成）
      const account = deps.getDb().users.find((u) => !u.deleted && u.id === user.id)
        ?? fail(ERROR_CODE.AUTH_FAILED, "account removed by demo rebuild"); // 自建账户遇②重建：诚实失败
      // 登录成功才消费验证码（一次性）
      deps.sms.consume(phone);
      const payload = openSession(account);
      return ok(payload);
    },

    /** token → 会话用户：KV 查 userId → 按当前角色快照重建（无效/过期/用户不存在或已删除 → null） */
    verifyToken(token) {
      if (typeof token !== "string" || token === "") return null;
      const userId = deps.kv.get(`auth:token:${token}`);
      if (typeof userId !== "string") return null; // 惰性过期或已吊销
      const user = deps.getDb().users.find((u) => u.id === userId);
      if (!user || user.deleted) return null; // 软删除账户的会话随之失效（D33）
      return buildSessionUser(user, rolesOf(user, deps.getDb().roles));
    },

    /** 登出：吊销 token（服务端）+ 清理会话存储（客户端） */
    logout(token) {
      if (typeof token === "string" && token !== "") deps.kv.delete(`auth:token:${token}`);
      deps.storage.remove(STORAGE_KEYS.session);
      return ok(null);
    },

    /** 菜单树按登录用户权限过滤（超管 ["*"] 直通；组自底向上） */
    menus(token) {
      const user = this.verifyToken(token);
      if (!user) fail(ERROR_CODE.FORBIDDEN, "session token invalid");
      // D12：未配置直属领导（含超管/厂长）不显示请假申请页（leave.apply 命令仍 8030 兜底）
      const employee = deps.getDb().employees.find((e) => e.userId === user.id);
      const hidden = employee && employee.leaderId !== null ? [] : ["leave:apply"];
      return ok(filterMenus(MENU_TREE, user.permissions, hidden));
    },

    revokeUserTokens(userId) {
      for (const token of tokensOf(userId)) deps.kv.delete(`auth:token:${token}`);
      deps.kv.delete(`auth:user-tokens:${userId}`);
    },

    async createUser(user, args) {
      const { password, ...rest } = (args ?? {}) as { password?: unknown } & Record<string, unknown>;
      if (typeof password !== "string" || !PASSWORD_PATTERN.test(password)) {
        fail(ERROR_CODE.PASSWORD_POLICY, "password must be 6~32 non-whitespace chars");
      }
      const passwordHash = await deps.hash.digest(password);
      const passwordCipher = await deps.vault.seal(password); // 密码密文（D39）：供超管查看密码，与散列成对落库
      return deps.engine.dispatch(deps.getDb(), { user }, "user.create", { ...rest, passwordHash, passwordCipher });
    },

    async resetPassword(user, args) {
      const password = String(Math.floor(deps.random() * 1_000_000)).padStart(6, "0"); // 随机 6 位数字密码
      const passwordHash = await deps.hash.digest(password);
      const passwordCipher = await deps.vault.seal(password);
      const result = await deps.engine.dispatch(deps.getDb(), { user }, "user.resetPassword", {
        ...(args as { id?: unknown } | undefined),
        passwordHash,
        passwordCipher,
      });
      // 被拦（管理范围外等）时生成的密码作废：只有成功才把明文随响应带回一次
      return result.code === ERROR_CODE.OK ? ok({ ...(result.data as { id: string }), password }) : result;
    },

    async revealPassword(user, args) {
      // 解密后置（D39，仅演示环境）：权限点与管理范围校验、目标定位都在命令总线里统一完成，被拦时不触碰密文
      const result = await deps.engine.dispatch(deps.getDb(), { user }, "user.revealPassword", args);
      if (result.code !== ERROR_CODE.OK) return result;
      const { id, passwordCipher } = result.data as { id: string; passwordCipher: string };
      try {
        return ok({ id, password: await deps.vault.open(passwordCipher) });
      } catch {
        fail(ERROR_CODE.PASSWORD_CIPHER_UNREADABLE, `cipher unreadable: ${id}`); // 密钥或密文损坏
      }
    },

    async changePassword(user, args) {
      const a = (args ?? {}) as { oldPassword?: unknown; newPassword?: unknown };
      if (
        typeof a.oldPassword !== "string" || a.oldPassword === "" ||
        typeof a.newPassword !== "string" || a.newPassword === ""
      ) {
        fail(ERROR_CODE.VALIDATION, "oldPassword/newPassword required");
      }
      if (!PASSWORD_PATTERN.test(a.newPassword)) {
        fail(ERROR_CODE.PASSWORD_POLICY, "new password must be 6~32 non-whitespace chars");
      }
      const account = deps.getDb().users.find((u) => u.id === user.id && u.deleted !== true);
      if (!account) fail(ERROR_CODE.NOT_FOUND, `account not found: ${user.id}`); // 防御：会话有效但账户已被删
      const oldDigest = await deps.hash.digest(a.oldPassword);
      if (oldDigest !== account.passwordHash) {
        fail(ERROR_CODE.PASSWORD_WRONG, `old password mismatch: ${user.id}`); // 只作用于本人，无枚举面，文案明确
      }
      account.passwordHash = await deps.hash.digest(a.newPassword);
      account.passwordCipher = await deps.vault.seal(a.newPassword); // I19：散列与密文成对落库（第四写入点）
      account.updatedAt = deps.now();
      this.revokeUserTokens(user.id); // D36 口径：改密即吊销该账户全部会话——本人需重新登录
      return ok(null);
    },
  };
}
