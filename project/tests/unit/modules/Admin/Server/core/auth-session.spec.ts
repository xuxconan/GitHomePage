// 会话生命周期与数据范围端到端（B2/B5）：auth.logout 全链路（吊销 token → 旧凭证 1001 → 会话存储清空）、
// auth.login 手机号格式兜底 8003（B5.5）、query.list own 数据范围（B5.7，D14：单据按 createdBy 过滤、主数据不受限）、
// demo 重建与登录交互（A14：自建账户遇②重建分支诚实失败，不再产生幽灵会话）。
// 每条用例独立建台架，不依赖用例间顺序。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { call, callAs, createClock, createTestCore, loginAdmin, loginAs, readDataDb, SEED_ACCOUNTS, seqRandom, type TestHarness } from "./harness";

describe("auth.logout 全链路（B2：签发 → 吊销 → 旧凭证失效 → 会话存储清空）", () => {
  it("登录拿 token → auth.logout → 旧 token 调 auth.currentUser / query.list 均 1001；session 存储（STORAGE_KEYS.session）已清", async () => {
    const h: TestHarness = createTestCore();
    const token = await loginAs(h.core, SEED_ACCOUNTS.admin); // 四要素登录， harness 记录默认身份
    // 登录成功后会话落盘（{ token, user }，v1.2-r8）
    expect(h.storage.get(STORAGE_KEYS.session)).not.toBeNull();

    const out = await callAs(h.core, token, "auth.logout");
    expect(out.status).toBe(200);
    expect(out.body?.code).toBe(0);

    // 服务端吊销：旧 token 经 token 校验通道（verifyToken → KV 惰性过期）即被拒
    const stale = await callAs(h.core, token, "auth.currentUser");
    expect(stale.body?.code).toBe(ERROR_CODE.FORBIDDEN); // 1001：登录已失效
    const staleQuery = await callAs(h.core, token, "query.list", { resource: "purchaseOrders" });
    expect(staleQuery.body?.code).toBe(ERROR_CODE.FORBIDDEN); // 任一需鉴权命令同样 1001

    // 客户端会话存储已清（logout 服务端 remove STORAGE_KEYS.session；core.session.read 同源）
    expect(h.storage.get(STORAGE_KEYS.session)).toBeNull();
    expect(h.core.session.read()).toBeNull();
  });
});

describe("auth.login 手机号格式兜底（B5.5）", () => {
  it("四要素齐全但 phone 非 1[3-9]\\d{9} → 8003 PHONE_FORMAT_INVALID（格式校验先于验证码校验，验证码不消费）", async () => {
    const h = createTestCore();
    const send = await call(h.core, "sms.send", { phone: SEED_ACCOUNTS.admin.phone });
    const { smsCode, uuid } = send.body!.data as { smsCode: string; uuid: string };
    // 首位 1 后第二位 2（不在 [3-9]）：格式不合法
    const bad = await call(h.core, "auth.login", {
      username: SEED_ACCOUNTS.admin.username,
      password: SEED_ACCOUNTS.admin.password,
      phone: "12000000000",
      smsCode,
      uuid,
    });
    expect(bad.body?.code).toBe(ERROR_CODE.PHONE_FORMAT_INVALID);
  });
});

describe("query.list own 数据范围（B5.7，D14）", () => {
  it("own 专员查 purchaseOrders 只见 createdBy=本人；主数据 materials 无归属概念不受限全见；all 账户不受限", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin); // 首登触发演示数据生成
    const clerk = await loginAs(h.core, SEED_ACCOUNTS.erpClerk); // 张三：role-erp-clerk，dataScope=own
    // 双方登录完成后重置回纯种子（避免演示单据干扰断言；此后无新登录，ensure 不再生成）
    expect((await callAs(h.core, admin, "sys.reset", {})).body?.code).toBe(0);

    // 张三建一张（createdBy U-007）、admin 建一张（createdBy U-001）
    const mine = await callAs(h.core, clerk, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 5 }] });
    expect(mine.body?.code).toBe(0);
    const mineId = (mine.body!.data as { id: string }).id; // 重置后序号从 1 起发号
    const others = await callAs(h.core, admin, "po.create", { supplier: "吴淞冶金", lines: [{ materialCode: "B", qty: 2 }] });
    expect(others.body?.code).toBe(0);

    // own 专员：只见自己创建的采购单
    const clerkRows = (await callAs(h.core, clerk, "query.list", { resource: "purchaseOrders" })).body!.data as { id: string; createdBy: string }[];
    expect(clerkRows.map((r) => r.id)).toEqual([mineId]);
    expect(clerkRows.every((r) => r.createdBy === "U-007")).toBe(true);

    // all 账户（admin）：不受限，两张全见
    const adminRows = (await callAs(h.core, admin, "query.list", { resource: "purchaseOrders" })).body!.data as { id: string }[];
    expect(adminRows).toHaveLength(2);

    // 主数据（物料）无 createdBy 概念：own 专员同样全见种子 5 条
    const materials = (await callAs(h.core, clerk, "query.list", { resource: "materials" })).body!.data as { code: string }[];
    expect(materials.map((m) => m.code)).toEqual(["A", "B", "AA", "AB", "BB"]);
    // 种子态自建：此时库中恰好两张采购单（无演示数据残留）
    expect(readDataDb(h.storage).purchaseOrders).toHaveLength(2);
  });
});

describe("demo 重建与登录交互（A14）", () => {
  it("自建账户遇②重建分支 → 8001 诚实失败（此前先建会话再重建 = 幽灵账户：登录成功但下一请求即 1001 且永远 AUTH_FAILED）", async () => {
    const h: TestHarness = createTestCore();
    await loginAdmin(h.core); // 首登生成演示数据
    const created = await call(h.core, "user.create", {
      username: "newbie", password: "123456", displayName: "新人", phone: "13900000001", roleIds: ["role-erp-clerk"],
    });
    expect(created.body?.code).toBe(0); // 自建账户 U-010（种子重建后不存在）

    // 手工把全部单据/流水改老 40 天 → 下一次登录命中 ensure 分支②（就地重建种子）
    const age = 40 * 24 * 3600 * 1000;
    const raw = JSON.parse(h.storage.get(STORAGE_KEYS.data)!) as Record<string, unknown>;
    for (const key of ["purchaseOrders", "salesOrders", "productionOrders", "workOrders", "ecos"] as const) {
      for (const doc of raw[key] as Array<{ createdAt: number; updatedAt: number }>) {
        doc.createdAt -= age;
        doc.updatedAt -= age;
      }
    }
    for (const m of raw.movements as Array<{ at: number }>) m.at -= age;
    h.storage.set(STORAGE_KEYS.data, JSON.stringify(raw));

    // 重建 core（模拟重启，内存 KV 清空）→ 冷却后自建账户登录：ensure ②重建清除 U-010 → 8001（验证码不消费）
    h.clock.advance(61_000);
    const clock = createClock(h.clock.now());
    const core2 = createCore({ storage: h.storage, random: seqRandom(), now: clock.now, ticker: { set: () => () => {} } });
    await expect(loginAs(core2, { username: "newbie", password: "123456", phone: "13900000001" }))
      .rejects.toThrow(/登录失败/); // 修复前：登录成功返回 token，但账户已不存在 = 幽灵会话

    // 对照：种子账户在重建后正常登录（从新 db 重新解析引用，A14 主路径）
    await expect(loginAs(core2, SEED_ACCOUNTS.admin)).resolves.toBeTruthy();
  });
});
