// 账户与角色管理端到端（领域文档 §3.9 / D32~D37）：查询资源的管理范围、7 个管理命令的守卫与副作用、
// 全覆盖规则（不越权）、克隆规则、权限依赖（I16~I18）、会话吊销、软删除账户的不可达——
// 全部经完整加密管线以不同账户身份驱动（admin / 业务经理 / ERP 管理员 / ERP 专员）。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { PERMISSION_CATALOG } from "@/modules/Admin/modules/Server/core/domain/permissions";
import { sha256Hash } from "@/modules/Admin/modules/Server/core/security/hash";
import { createPasswordVault } from "@/modules/Admin/modules/Server/core/security/vault";
import { callAs, createTestCore, loginAs, readDataDb, seqRandom, SEED_ACCOUNTS, type TestHarness } from "./harness";

const OK = 0;

interface Session {
  h: TestHarness;
  admin: string; // 超级管理员（层级 9）
  ops: string; // 业务经理 zhaoliu（层级 3）
  erp: string; // ERP 管理员 sunqi（层级 2）
  clerk: string; // ERP 专员 zhangsan（层级 1，非管理层）
}

async function openSession(): Promise<Session> {
  const h = createTestCore();
  return {
    h,
    admin: await loginAs(h.core, SEED_ACCOUNTS.admin),
    ops: await loginAs(h.core, SEED_ACCOUNTS.opsManager),
    erp: await loginAs(h.core, SEED_ACCOUNTS.erpAdmin),
    clerk: await loginAs(h.core, SEED_ACCOUNTS.erpClerk),
  };
}

const code = (r: { body?: { code: number } }): number | undefined => r.body?.code;
const ids = (rows: unknown): string[] => (rows as { id: string }[]).map((r) => r.id);
const list = async (s: Session, token: string, resource: string): Promise<Record<string, unknown>[]> =>
  (await callAs(s.h.core, token, "query.list", { resource })).body!.data as Record<string, unknown>[];
const rolePerms = (s: Session, id: string): string[] =>
  (readDataDb(s.h.storage).roles as { id: string; permissions: string[] }[]).find((r) => r.id === id)!.permissions;
const ownPerms = async (s: Session, token: string): Promise<string[]> =>
  ((await callAs(s.h.core, token, "auth.currentUser")).body!.data as { permissions: string[] }).permissions;

const newUser = { username: "newbie", password: "123456", displayName: "新人", phone: "13900000001", roleIds: ["role-erp-clerk"] };
const clerkLike = { name: "采购员", level: 1, dataScope: "own", permissions: ["menu:erp", "menu:erp-purchase", "po:list", "po:create"] };

describe("查询资源 accounts / roles / permissions（D32 全覆盖规则 / D35）", () => {
  it("管理类资源要求页面访问点：非管理层 → 1001；其余资源仍只需登录态", async () => {
    const s = await openSession();
    for (const resource of ["accounts", "roles", "permissions"]) {
      expect(code(await callAs(s.h.core, s.clerk, "query.list", { resource }))).toBe(ERROR_CODE.FORBIDDEN);
    }
    expect(code(await callAs(s.h.core, s.clerk, "query.list", { resource: "materials" }))).toBe(OK);
  });

  it("accounts / roles 只返回可管理对象：ERP 管理员只见本系统下级，业务经理见全部下级（D10 例外：职责分离后不含人事管理员）", async () => {
    const s = await openSession();
    expect(ids(await list(s, s.erp, "accounts"))).toEqual(["U-007", "U-011"]); // 张三 + 人事专员（H1：基层角色权限 ⊆ ERP 管理员，可管）
    expect(ids(await list(s, s.erp, "roles"))).toEqual(["role-erp-clerk", "role-hr-assistant"]);
    expect(ids(await list(s, s.ops, "accounts"))).toEqual([
      "U-003", "U-004", "U-005", "U-006", "U-007", "U-008", "U-009", "U-011",
    ]); // 管不了超管与自己；D10 决议 #2：缺 emp:edit/emp:dismiss → 人事管理员（U-010）归超管直管
    expect(await list(s, s.ops, "roles")).toHaveLength(8); // 同上：role-hr-admin 不再可管
    expect(await list(s, s.admin, "accounts")).toHaveLength(10);
    expect(ids(await list(s, s.admin, "roles"))).toContain("role-superadmin"); // D12 修订：超管可见自身角色（用于切换关联职位）
    expect(await list(s, s.admin, "roles")).toHaveLength(11);
    // roleNames 登录态名字字典（不依赖 role:list）：任意登录账号可取全部未删除角色名
    const roleNames = await list(s, s.erp, "roleNames") as Array<{ id: string; name: string }>;
    expect(roleNames).toHaveLength(11);
    expect(roleNames.find((r) => r.id === "role-superadmin")?.name).toBe("超级管理员");
  });

  it("账户行不带 passwordHash 与 passwordCipher（密码只能经 user.revealPassword 取回）、带派生的账户层级；permissions 返回目录扁平数组（带 parent 与依赖权限）", async () => {
    const s = await openSession();
    const accounts = await list(s, s.ops, "accounts");
    expect(accounts.find((a) => a.id === "U-003")).toMatchObject({
      username: "sunqi", displayName: "孙七", level: 2, roleIds: ["role-erp-admin"],
    });
    expect(accounts.every((a) => !("passwordHash" in a) && !("passwordCipher" in a))).toBe(true);
    const catalog = await list(s, s.erp, "permissions"); // 管理层都能查目录：角色权限的显示与选择要用
    expect(catalog).toHaveLength(PERMISSION_CATALOG.length);
    expect(catalog.find((p) => p.code === "menu:sys-role")?.dependsOn).toEqual(["role:list", "permission:list"]);
    expect(catalog.find((p) => p.code === "menu:erp")?.parent).toBeNull();
  });
});

describe("user.* 账户管理命令（§3.9）", () => {
  it("功能权限先行（I13）：非管理层调用管理命令 → 1001", async () => {
    const s = await openSession();
    expect(code(await callAs(s.h.core, s.clerk, "user.create", newUser))).toBe(ERROR_CODE.FORBIDDEN);
    expect(code(await callAs(s.h.core, s.clerk, "user.delete", { id: "U-008" }))).toBe(ERROR_CODE.FORBIDDEN);
    expect(code(await callAs(s.h.core, s.clerk, "role.create", clerkLike))).toBe(ERROR_CODE.FORBIDDEN);
  });

  it("user.create：ERP 管理员建本系统下级 → 发号 U-012（H1 起种子占用 U-010/U-011）、落散列；校验失败逐项专用码且零副作用", async () => {
    const s = await openSession();
    const r = await callAs(s.h.core, s.erp, "user.create", newUser);
    expect(r.body).toMatchObject({ code: OK, data: { id: "U-012" } });
    const created = (readDataDb(s.h.storage).users as Record<string, unknown>[]).find((u) => u.id === "U-012");
    expect(created).toMatchObject({
      username: "newbie", displayName: "新人", phone: "13900000001", roleIds: ["role-erp-clerk"], deleted: false,
    });
    expect(created?.passwordHash).not.toBe("123456"); // 落库的是散列，明文不落盘

    const seqBefore = (readDataDb(s.h.storage).seq as Record<string, number>).u;
    const cases: Array<[Record<string, unknown>, number]> = [
      [{ ...newUser, username: "ab", phone: "13900000002" }, ERROR_CODE.USER_FIELDS_INVALID], // 账号不足 3 位
      [{ ...newUser, username: "ok_user", displayName: "  ", phone: "13900000002" }, ERROR_CODE.USER_FIELDS_INVALID], // 姓名必填
      [{ ...newUser, username: "ok_user", password: "12345", phone: "13900000002" }, ERROR_CODE.PASSWORD_POLICY], // 密码不足 6 位
      [{ ...newUser, username: "ok_user", password: "123 456", phone: "13900000002" }, ERROR_CODE.PASSWORD_POLICY], // 含空白字符
      [{ ...newUser, username: "ok_user", phone: "13900000" }, ERROR_CODE.PHONE_FORMAT_INVALID],
      [{ ...newUser, phone: "13900000002" }, ERROR_CODE.USER_USERNAME_TAKEN],
      [{ ...newUser, username: "ok_user" }, ERROR_CODE.USER_PHONE_TAKEN],
      [{ ...newUser, username: "ok_user", phone: "13900000002", roleIds: ["role-mes-operator"] }, ERROR_CODE.USER_ROLE_NOT_ASSIGNABLE], // 别的系统的角色
      [{ ...newUser, username: "ok_user", phone: "13900000002", roleIds: ["role-nope"] }, ERROR_CODE.USER_ROLE_NOT_ASSIGNABLE],
      [{ ...newUser, username: "ok_user", phone: "13900000002", roleIds: "role-erp-clerk" }, ERROR_CODE.USER_ROLE_NOT_ASSIGNABLE], // 不是字符串数组
    ];
    for (const [args, expected] of cases) {
      expect(code(await callAs(s.h.core, s.erp, "user.create", args))).toBe(expected);
    }
    expect((readDataDb(s.h.storage).seq as Record<string, number>).u).toBe(seqBefore);
    expect(readDataDb(s.h.storage).users).toHaveLength(12); // 11 种子账户 + 测试首段成功创建 1 个
  });

  it("user.update：改角色；已关联员工姓名/手机号不可改 8045；配不上别的系统的角色 8010、手机号被占用 8008、姓名必填 8006", async () => {
    const s = await openSession();
    const okUpdate = await callAs(s.h.core, s.erp, "user.update", {
      id: "U-007", displayName: "张三", phone: "18500000006", roleIds: ["role-erp-clerk"],
    });
    expect(okUpdate.body).toMatchObject({ code: OK, data: { id: "U-007" } });
    expect(code(await callAs(s.h.core, s.erp, "user.update", {
      id: "U-007", displayName: "张三丰", phone: "18500000006", roleIds: ["role-erp-clerk"],
    }))).toBe(ERROR_CODE.ACCOUNT_PROFILE_MASTERED); // D12 修订：员工档案为主
    expect(code(await callAs(s.h.core, s.erp, "user.update", {
      id: "U-007", displayName: "张三", phone: "18500000006", roleIds: ["role-plm-engineer"],
    }))).toBe(ERROR_CODE.USER_ROLE_NOT_ASSIGNABLE);
    expect(code(await callAs(s.h.core, s.erp, "user.update", {
      id: "U-007", displayName: "张三", phone: "18500000007", roleIds: [],
    }))).toBe(ERROR_CODE.USER_PHONE_TAKEN);
    expect(code(await callAs(s.h.core, s.erp, "user.update", {
      id: "U-007", displayName: "", phone: "18500000006", roleIds: [],
    }))).toBe(ERROR_CODE.USER_FIELDS_INVALID);
  });

  it("不越权（D32 全覆盖规则）：ERP 管理员动不了别的系统的账户、跨系统的车间主管、同级与上级 → 8009 / 8015", async () => {
    const s = await openSession();
    for (const id of ["U-008", "U-006", "U-004", "U-002", "U-001"]) {
      expect(code(await callAs(s.h.core, s.erp, "user.update", { id, displayName: "x", phone: "18500000006", roleIds: [] }))).toBe(ERROR_CODE.USER_OUT_OF_SCOPE);
      expect(code(await callAs(s.h.core, s.erp, "user.resetPassword", { id }))).toBe(ERROR_CODE.USER_OUT_OF_SCOPE);
      expect(code(await callAs(s.h.core, s.erp, "user.delete", { id }))).toBe(ERROR_CODE.USER_OUT_OF_SCOPE);
    }
    expect(code(await callAs(s.h.core, s.erp, "user.delete", { id: "U-003" }))).toBe(ERROR_CODE.USER_OUT_OF_SCOPE); // 自己也管不了
    for (const id of ["role-plm-engineer", "role-workshop-supervisor", "role-mes-admin", "role-ops-manager", "role-superadmin"]) {
      expect(code(await callAs(s.h.core, s.erp, "role.delete", { id }))).toBe(ERROR_CODE.ROLE_OUT_OF_SCOPE);
      expect(code(await callAs(s.h.core, s.erp, "role.update", { id, name: "x", level: 1, dataScope: "own", permissions: [] }))).toBe(ERROR_CODE.ROLE_OUT_OF_SCOPE);
    }
    // 业务经理拥有四个系统的全部权限：管得了跨系统的车间主管
    expect(code(await callAs(s.h.core, s.ops, "user.resetPassword", { id: "U-006" }))).toBe(OK);
    // 零副作用：被拒的删除都没生效
    expect((readDataDb(s.h.storage).users as { deleted: boolean }[]).every((u) => !u.deleted)).toBe(true);
    expect((readDataDb(s.h.storage).roles as { deleted: boolean }[]).every((r) => !r.deleted)).toBe(true);
  });

  it("user.resetPassword：返回随机 6 位数字密码；旧密码失效、该账户的会话被吊销（D36）", async () => {
    const s = await openSession();
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(OK); // 张三在线
    const r = await callAs(s.h.core, s.erp, "user.resetPassword", { id: "U-007" });
    expect(r.body?.code).toBe(OK);
    const { password } = r.body!.data as { id: string; password: string };
    expect(password).toMatch(/^\d{6}$/);
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(ERROR_CODE.FORBIDDEN); // 旧会话立即失效
    s.h.clock.advance(60_000); // 同手机号 60 秒冷却
    const send = await callAs(s.h.core, undefined, "sms.send", { phone: SEED_ACCOUNTS.erpClerk.phone });
    const { smsCode, uuid } = send.body!.data as { smsCode: string; uuid: string };
    const stale = await callAs(s.h.core, undefined, "auth.login", {
      username: "zhangsan", password: "123456", phone: SEED_ACCOUNTS.erpClerk.phone, smsCode, uuid,
    });
    expect(stale.body?.code).toBe(ERROR_CODE.AUTH_FAILED); // 旧密码失效
    const fresh = await callAs(s.h.core, undefined, "auth.login", {
      username: "zhangsan", password, phone: SEED_ACCOUNTS.erpClerk.phone, smsCode, uuid,
    });
    expect(fresh.body?.code).toBe(OK); // 新密码可登录（登录信息错误不消耗验证码）
  });

  it("user.delete：软删除后不可登录、不可发验证码（9003）、会话失效、命令不可达（1004）；名字字典仍保留其姓名", async () => {
    const s = await openSession();
    expect(code(await callAs(s.h.core, s.erp, "user.delete", { id: "U-007" }))).toBe(OK);
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(ERROR_CODE.FORBIDDEN); // 张三的会话被吊销
    expect(code(await callAs(s.h.core, undefined, "sms.send", { phone: SEED_ACCOUNTS.erpClerk.phone }))).toBe(ERROR_CODE.PHONE_NOT_BOUND);
    expect(code(await callAs(s.h.core, s.erp, "user.update", { id: "U-007", displayName: "x", phone: "18500000006", roleIds: [] }))).toBe(ERROR_CODE.NOT_FOUND);
    expect(code(await callAs(s.h.core, s.erp, "user.resetPassword", { id: "U-007" }))).toBe(ERROR_CODE.NOT_FOUND);
    expect(ids(await list(s, s.erp, "accounts"))).not.toContain("U-007");
    // D25 成文例外：名字字典包含已删除账户（历史单据的责任人仍能显示姓名）
    const names = await list(s, s.erp, "users");
    expect(names.find((u) => u.id === "U-007")?.displayName).toBe("张三");
    // 账号与手机号删除后可被新账户复用
    expect(code(await callAs(s.h.core, s.erp, "user.create", { ...newUser, username: "zhangsan", phone: "18500000006" }))).toBe(OK);
  });
});

describe("user.revealPassword 查看密码（D39，仅演示环境）", () => {
  const reveal = async (s: Session, token: string, id: string) =>
    (await callAs(s.h.core, token, "user.revealPassword", { id })).body;
  const userRow = (s: Session, id: string) =>
    (readDataDb(s.h.storage).users as { id: string; passwordHash: string; passwordCipher: string; updatedAt: number }[])
      .find((u) => u.id === id)!;
  // I19：库里的密文解密后的明文，其散列恒等于库里的 passwordHash
  const cipherConsistent = async (s: Session, id: string): Promise<boolean> => {
    const row = userRow(s, id);
    return (await sha256Hash.digest(await createPasswordVault().open(row.passwordCipher))) === row.passwordHash;
  };

  it("超管可查看下级账户的密码；只读——不改状态、不吊销该账户的会话", async () => {
    const s = await openSession();
    expect(await reveal(s, s.admin, "U-007")).toMatchObject({ code: OK, data: { id: "U-007", password: "123456" } }); // 种子账户
    const before = userRow(s, "U-007").updatedAt;
    expect(await reveal(s, s.admin, "U-003")).toMatchObject({ code: OK, data: { id: "U-003", password: SEED_ACCOUNTS.erpAdmin.password } });
    expect(userRow(s, "U-007").updatedAt).toBe(before);
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(OK); // 张三仍在线
  });

  it("仅超管可用：业务经理、系统管理员、非管理层调用 → 1001；未登录 → 1001（user:reveal 超管专属，不可授予）", async () => {
    const s = await openSession();
    for (const token of [s.ops, s.erp, s.clerk]) {
      expect(code(await callAs(s.h.core, token, "user.revealPassword", { id: "U-007" }))).toBe(ERROR_CODE.FORBIDDEN);
    }
    expect(code(await callAs(s.h.core, undefined, "user.revealPassword", { id: "U-007" }))).toBe(ERROR_CODE.FORBIDDEN);
  });

  it("管理范围同其它账户命令（D32）：超管查看自己 → 8009；目标不存在 → 1004；已删除账户命令不可达 → 1004", async () => {
    const s = await openSession();
    expect(code(await callAs(s.h.core, s.admin, "user.revealPassword", { id: "U-001" }))).toBe(ERROR_CODE.USER_OUT_OF_SCOPE);
    expect(code(await callAs(s.h.core, s.admin, "user.revealPassword", { id: "U-999" }))).toBe(ERROR_CODE.NOT_FOUND);
    await callAs(s.h.core, s.erp, "user.delete", { id: "U-007" });
    expect(code(await callAs(s.h.core, s.admin, "user.revealPassword", { id: "U-007" }))).toBe(ERROR_CODE.NOT_FOUND);
  });

  it("I19：新建与重置密码后密文同步——查看到的明文与设置的密码一致，库里存的是密文而非明文", async () => {
    const s = await openSession();
    const created = await callAs(s.h.core, s.erp, "user.create", { ...newUser, password: "abc123" }); // 本人创建的密码
    expect(code(created)).toBe(OK);
    const newId = (created.body!.data as { id: string }).id;
    expect(await reveal(s, s.admin, newId)).toMatchObject({ code: OK, data: { id: newId, password: "abc123" } });
    expect(userRow(s, newId).passwordCipher).not.toContain("abc123");
    expect(await cipherConsistent(s, newId)).toBe(true);

    const reset = await callAs(s.h.core, s.erp, "user.resetPassword", { id: "U-007" }); // 上级重置的随机密码
    const { password: random } = reset.body!.data as { id: string; password: string };
    expect(await reveal(s, s.admin, "U-007")).toMatchObject({ code: OK, data: { id: "U-007", password: random } }); // 重置后仍可查看
    expect(await cipherConsistent(s, "U-007")).toBe(true);
  });

  it("密文无法解读 → 8023；重置密码会重写密文，恢复可查看", async () => {
    const h = createTestCore(); // 先落盘种子
    const raw = readDataDb(h.storage);
    (raw.users as { id: string; passwordCipher: string }[]).find((u) => u.id === "U-007")!.passwordCipher = "corrupted";
    h.storage.set(STORAGE_KEYS.data, JSON.stringify(raw));
    const revived = createCore({ storage: h.storage, random: seqRandom(), now: h.clock.now }); // 同一存储重新启动
    const admin = await loginAs(revived, SEED_ACCOUNTS.admin);
    expect(code(await callAs(revived, admin, "user.revealPassword", { id: "U-007" }))).toBe(ERROR_CODE.PASSWORD_CIPHER_UNREADABLE);
    expect(code(await callAs(revived, admin, "user.resetPassword", { id: "U-007" }))).toBe(OK);
    expect(code(await callAs(revived, admin, "user.revealPassword", { id: "U-007" }))).toBe(OK);
  });
});

describe("auth.changePassword 自助修改密码（D41，v2.7）", () => {
  const userRow = (s: Session, id: string) =>
    (readDataDb(s.h.storage).users as { id: string; passwordHash: string; passwordCipher: string; updatedAt: number }[])
      .find((u) => u.id === id)!;

  it("改密成功：旧密码验证 → 新密码可登录、旧密码失效；该账户会话被吊销（本人重新登录）", async () => {
    const s = await openSession();
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(OK); // 张三在线
    const r = await callAs(s.h.core, s.clerk, "auth.changePassword", { oldPassword: "123456", newPassword: "abc123" });
    expect(r.body?.code).toBe(OK);
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(ERROR_CODE.FORBIDDEN); // 会话被吊销
    s.h.clock.advance(60_000); // 同手机号 60 秒冷却
    const send = await callAs(s.h.core, undefined, "sms.send", { phone: SEED_ACCOUNTS.erpClerk.phone });
    const { smsCode, uuid } = send.body!.data as { smsCode: string; uuid: string };
    const oldLogin = await callAs(s.h.core, undefined, "auth.login", {
      username: "zhangsan", password: "123456", phone: SEED_ACCOUNTS.erpClerk.phone, smsCode, uuid,
    });
    expect(oldLogin.body?.code).toBe(ERROR_CODE.AUTH_FAILED); // 旧密码失效
    const fresh = await callAs(s.h.core, undefined, "auth.login", {
      username: "zhangsan", password: "abc123", phone: SEED_ACCOUNTS.erpClerk.phone, smsCode, uuid,
    });
    expect(fresh.body?.code).toBe(OK); // 新密码可登录
  });

  it("逐项专用码：原密码不正确 → 8024（不改任何状态）；新密码策略不过 → 8011；字段缺失 → 1005；超管同样只能改自己", async () => {
    const s = await openSession();
    const before = userRow(s, "U-007");
    expect(code(await callAs(s.h.core, s.clerk, "auth.changePassword", { oldPassword: "wrong!", newPassword: "abc123" }))).toBe(ERROR_CODE.PASSWORD_WRONG);
    expect(code(await callAs(s.h.core, s.clerk, "auth.changePassword", { oldPassword: "123456", newPassword: "a b" }))).toBe(ERROR_CODE.PASSWORD_POLICY); // 含空白
    expect(code(await callAs(s.h.core, s.clerk, "auth.changePassword", { oldPassword: "123456" }))).toBe(ERROR_CODE.VALIDATION);
    expect(userRow(s, "U-007").passwordHash).toBe(before.passwordHash); // 失败零副作用
    // 别人的会话改不了别人：命令只作用于会话本人（admin 会话改的是 admin 自己）
    expect(code(await callAs(s.h.core, s.admin, "auth.changePassword", { oldPassword: "88888888", newPassword: "abc123" }))).toBe(OK);
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(OK); // 张三不受影响
  });

  it("I19：改密后密文同步——解密新密文的散列等于新散列字段；列表资源仍不含散列与密文", async () => {
    const s = await openSession();
    await callAs(s.h.core, s.clerk, "auth.changePassword", { oldPassword: "123456", newPassword: "abc123" });
    const row = userRow(s, "U-007");
    expect(await sha256Hash.digest(await createPasswordVault().open(row.passwordCipher))).toBe(row.passwordHash);
    const accounts = await list(s, s.admin, "accounts");
    expect(accounts.every((a) => !("passwordHash" in a) && !("passwordCipher" in a))).toBe(true);
  });
});

describe("role.* 角色管理命令（§3.9，I16~I18）", () => {
  it("role.create：建本系统下级 → 发号 ROLE-0001；守卫逐项专用码且零副作用", async () => {
    const s = await openSession();
    expect((await callAs(s.h.core, s.erp, "role.create", clerkLike)).body).toMatchObject({ code: OK, data: { id: "ROLE-0001" } });
    const seqBefore = (readDataDb(s.h.storage).seq as Record<string, number>).role;
    const cases: Array<[Record<string, unknown>, number]> = [
      [{ ...clerkLike, name: "  " }, ERROR_CODE.ROLE_FIELDS_INVALID],
      [{ ...clerkLike, name: "ERP 专员" }, ERROR_CODE.ROLE_NAME_TAKEN],
      [{ ...clerkLike, name: "a1", level: 2 }, ERROR_CODE.ROLE_LEVEL_INVALID], // 不得高于等于自己（层级 2）
      [{ ...clerkLike, name: "a2", level: 0 }, ERROR_CODE.ROLE_LEVEL_INVALID],
      [{ ...clerkLike, name: "a3", level: 1.5 }, ERROR_CODE.ROLE_LEVEL_INVALID],
      [{ ...clerkLike, name: "a4", dataScope: "team" }, ERROR_CODE.ROLE_FIELDS_INVALID],
      [{ ...clerkLike, name: "a5", permissions: ["erp:list"] }, ERROR_CODE.PERMISSION_UNKNOWN], // 不在权限目录内
      [{ ...clerkLike, name: "a6", permissions: ["menu:plm"] }, ERROR_CODE.ROLE_PERMISSION_DENIED], // 自己没有的权限授不出
      [{ ...clerkLike, name: "a7", permissions: ["menu:sys", "menu:sys-role", "role:list", "permission:list"] }, ERROR_CODE.ROLE_MANAGEMENT_LEVEL_REQUIRED], // I17：管理类只授层级 ≥ 2
      [{ ...clerkLike, name: "a8", permissions: ["*"] }, ERROR_CODE.ROLE_SUPERADMIN_ONLY], // I16：通配不可授予
      [{ ...clerkLike, name: "a10", permissions: ["menu:erp", "menu:erp-purchase"] }, ERROR_CODE.ROLE_PERMISSION_DEPENDENCY], // I18：菜单组依赖列表页
      [{ ...clerkLike, name: "a11", permissions: ["menu:erp", "menu:erp-production", "mo:create"] }, ERROR_CODE.ROLE_PERMISSION_DEPENDENCY],
    ];
    for (const [args, expected] of cases) {
      expect(code(await callAs(s.h.core, s.erp, "role.create", args))).toBe(expected);
    }
    // 超管专属由目录数据标出（I16）：非超管本就不持有这些权限，先撞授权上限 8016；超管经通配持有，授予时被 8018 拦下
    const withSysReset = { ...clerkLike, name: "a9", permissions: [...clerkLike.permissions, "sys:reset"] };
    expect(code(await callAs(s.h.core, s.erp, "role.create", withSysReset))).toBe(ERROR_CODE.ROLE_PERMISSION_DENIED);
    expect(code(await callAs(s.h.core, s.admin, "role.create", withSysReset))).toBe(ERROR_CODE.ROLE_SUPERADMIN_ONLY);
    expect(code(await callAs(s.h.core, s.admin, "role.create", {
      ...clerkLike, name: "a9", permissions: [...clerkLike.permissions, "menu:sys-permission"],
    }))).toBe(ERROR_CODE.ROLE_SUPERADMIN_ONLY);
    expect((readDataDb(s.h.storage).seq as Record<string, number>).role).toBe(seqBefore);
    expect(readDataDb(s.h.storage).roles).toHaveLength(12); // 11 种子角色 + 测试首段成功创建 1 个
  });

  it("权限依赖（I18）：角色管理菜单依赖 role:list 与 permission:list，缺一即 8022；补齐则可建", async () => {
    const s = await openSession();
    const role = { name: "角色查看员", level: 2, dataScope: "all" };
    expect(code(await callAs(s.h.core, s.ops, "role.create", { ...role, permissions: ["menu:sys", "menu:sys-role", "role:list"] }))).toBe(ERROR_CODE.ROLE_PERMISSION_DEPENDENCY);
    expect(code(await callAs(s.h.core, s.ops, "role.create", {
      ...role, permissions: ["menu:sys", "menu:sys-role", "role:list", "permission:list"],
    }))).toBe(OK);
  });

  it("克隆规则：业务经理建不出与自己权限完全相同的角色（8020）；少一个权限点则可以", async () => {
    const s = await openSession();
    const own = await ownPerms(s, s.ops);
    const clone = { name: "复制品", level: 2, dataScope: "all", permissions: own };
    expect(code(await callAs(s.h.core, s.ops, "role.create", clone))).toBe(ERROR_CODE.ROLE_CLONE_FORBIDDEN);
    expect(code(await callAs(s.h.core, s.ops, "role.create", {
      ...clone, permissions: own.filter((p) => p !== "po:archive"),
    }))).toBe(OK);
  });

  it("role.update：仅改名不动权限 → 不吊销会话；越权授予 8016、抬到自己同级 8014、缺依赖 8022、改成克隆 8020", async () => {
    const s = await openSession();
    const before = rolePerms(s, "role-erp-clerk");
    const renamed = await callAs(s.h.core, s.erp, "role.update", { id: "role-erp-clerk", name: "ERP 业务员", level: 1, dataScope: "own", permissions: before });
    expect(renamed.body?.code).toBe(OK);
    expect(code(await callAs(s.h.core, s.clerk, "auth.currentUser"))).toBe(OK); // 张三的会话不受影响（快照里没有角色名）
    const save = (patch: Record<string, unknown>) => callAs(s.h.core, s.erp, "role.update", { id: "role-erp-clerk", name: "ERP 业务员", level: 1, dataScope: "own", permissions: before, ...patch });
    expect(code(await save({ permissions: [...before, "menu:plm"] }))).toBe(ERROR_CODE.ROLE_PERMISSION_DENIED);
    expect(code(await save({ level: 2 }))).toBe(ERROR_CODE.ROLE_LEVEL_INVALID);
    expect(code(await save({ permissions: before.filter((p) => p !== "so:list") }))).toBe(ERROR_CODE.ROLE_PERMISSION_DEPENDENCY);
    expect(rolePerms(s, "role-erp-clerk")).toEqual(before); // 被拒的更新零副作用
    // 克隆规则对编辑同样生效：业务经理把 ERP 管理员改成与自己权限完全相同
    const opsOwn = await ownPerms(s, s.ops);
    expect(code(await callAs(s.h.core, s.ops, "role.update", {
      id: "role-erp-admin", name: "ERP 管理员", level: 2, dataScope: "all", permissions: opsOwn,
    }))).toBe(ERROR_CODE.ROLE_CLONE_FORBIDDEN);
  });

  it("role.update 改了数据范围 → 全部持有者的会话被吊销（D36）", async () => {
    const s = await openSession();
    const r = await callAs(s.h.core, s.ops, "role.update", {
      id: "role-erp-admin", name: "ERP 管理员", level: 2, dataScope: "own", permissions: rolePerms(s, "role-erp-admin"),
    });
    expect(r.body?.code).toBe(OK);
    expect(code(await callAs(s.h.core, s.erp, "auth.currentUser"))).toBe(ERROR_CODE.FORBIDDEN); // 孙七持有该角色
    expect(code(await callAs(s.h.core, s.ops, "auth.currentUser"))).toBe(OK); // 操作者自己不受影响
  });

  it("role.delete：被账户引用 → 8019；未被引用的可删，名称可复用，已删除的角色命令不可达", async () => {
    const s = await openSession();
    expect(code(await callAs(s.h.core, s.erp, "role.delete", { id: "role-erp-clerk" }))).toBe(ERROR_CODE.ROLE_IN_USE);
    expect((await callAs(s.h.core, s.erp, "role.create", clerkLike)).body).toMatchObject({ code: OK, data: { id: "ROLE-0001" } });
    expect(code(await callAs(s.h.core, s.erp, "role.delete", { id: "ROLE-0001" }))).toBe(OK);
    expect(ids(await list(s, s.erp, "roles"))).not.toContain("ROLE-0001");
    expect((await callAs(s.h.core, s.erp, "role.create", clerkLike)).body).toMatchObject({ code: OK, data: { id: "ROLE-0002" } }); // 名称可复用
    expect(code(await callAs(s.h.core, s.erp, "role.delete", { id: "ROLE-0001" }))).toBe(ERROR_CODE.NOT_FOUND);
  });
});
