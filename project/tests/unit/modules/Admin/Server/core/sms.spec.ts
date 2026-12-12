// 短信验证码烟测（D17 全语义）：回显、60s 冷却（服务端强制）、一次性、5 次尝试作废、TTL 过期、未注册手机号。
import { beforeAll, describe, expect, it } from "vitest";

import { STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";

import { call, createTestCore, loginAdmin, type TestHarness } from "./harness";

const ADMIN_PHONE = "18500000000";

interface SmsData {
  smsCode: string;
  uuid: string;
  expiresAt: number;
  cooldownSeconds: number;
  simulated: boolean;
}

describe("sms 验证码（模拟通道）", () => {
  let h: TestHarness;
  beforeAll(async () => {
    h = createTestCore();
  });

  it("未注册手机号 → 9003 PHONE_NOT_BOUND（真实系统应静默防枚举，demo 明确报错）", async () => {
    const r = await call(h.core, "sms.send", { phone: "13000000000" });
    expect(r.body?.code).toBe(9003);
  });

  it("发送 → 回显 6 位验证码 + simulated 标记；冷却期内重发 → 9001 且 data 携带剩余冷却秒数（v2.8/D42）", async () => {
    const r1 = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    expect(r1.body?.code).toBe(0);
    const data = r1.body?.data as SmsData;
    expect(data.smsCode).toMatch(/^\d{6}$/);
    expect(data.simulated).toBe(true);
    expect(data.cooldownSeconds).toBe(60);
    const r2 = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    expect(r2.body?.code).toBe(9001);
    const remain = (r2.body?.data as { cooldownSeconds: number }).cooldownSeconds;
    expect(remain).toBeGreaterThan(0);
    expect(remain).toBeLessThanOrEqual(60);
    // 剩余秒随注入时钟递减：推进 30s 后恰好剩 30
    h.clock.advance(30_000);
    const r3 = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    expect(r3.body?.code).toBe(9001);
    expect((r3.body?.data as { cooldownSeconds: number }).cooldownSeconds).toBe(30);
  });

  it("冷却过期（注入时钟 +61s）后可再次发送", async () => {
    h.clock.advance(61_000);
    const r = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    expect(r.body?.code).toBe(0);
  });

  it("验证码 TTL 5 分钟（注入时钟）过期 → 登录 9002", async () => {
    h.clock.advance(61_000); // 重新发一码避开冷却
    const send = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    const { smsCode, uuid } = (send.body?.data as SmsData) ?? { smsCode: "", uuid: "" };
    h.clock.advance(5 * 60_000 + 1_000);
    const r = await call(h.core, "auth.login", {
      username: "admin",
      password: "88888888",
      phone: ADMIN_PHONE,
      smsCode,
      uuid,
    });
    expect(r.body?.code).toBe(9002);
  });

  it("一次性 + 5 次尝试作废：连错 5 次后正确码也失效；重发后四要素登录成功", async () => {
    h.clock.advance(61_000);
    const send = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    const { smsCode, uuid } = (send.body?.data as SmsData) ?? { smsCode: "", uuid: "" };
    const wrongLogin = (code: string, testUuid = uuid) =>
      call(h.core, "auth.login", {
        username: "admin",
        password: "88888888",
        phone: ADMIN_PHONE,
        smsCode: code,
        uuid: testUuid,
      });
    for (let i = 0; i < 5; i += 1) {
      const wrong = await wrongLogin("000000");
      expect(wrong.body?.code).toBe(9002);
    }
    const afterInvalid = await wrongLogin(smsCode);
    expect(afterInvalid.body?.code).toBe(9002); // 已作废
    h.clock.advance(61_000);
    const resend = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    const fresh = (resend.body?.data as SmsData) ?? { smsCode: "", uuid: "" };
    const okLogin = await wrongLogin(fresh.smsCode, fresh.uuid);
    expect(okLogin.body?.code).toBe(0);
    // 一次性：同码再次登录 → 9002
    const replay = await wrongLogin(fresh.smsCode, fresh.uuid);
    expect(replay.body?.code).toBe(9002);
  });

  it("uuid 绑定发送会话：uuid 不匹配 → 9002（D17 v1.5，防截获验证码异地登录）", async () => {
    h.clock.advance(61_000);
    const send = await call(h.core, "sms.send", { phone: ADMIN_PHONE });
    const { smsCode } = (send.body?.data as SmsData) ?? { smsCode: "" };
    const r = await call(h.core, "auth.login", {
      username: "admin",
      password: "88888888",
      phone: ADMIN_PHONE,
      smsCode,
      uuid: "uuid-from-another-page", // 他人页面的 uuid
    });
    expect(r.body?.code).toBe(9002);
  });

  it("四要素登录成功后会话落盘（含 token），可执行业务查询（免权限分级②打通）", async () => {
    const { core, storage } = createTestCore();
    await loginAdmin(core); // harness 自动记录 token 并随后续 call 携带
    const session = JSON.parse(storage.get(STORAGE_KEYS.session)!) as { token: string; user: { username: string } };
    expect(session.user.username).toBe("admin");
    expect(session.token.length).toBeGreaterThan(0);
    const list = await call(core, "query.list", { resource: "materials" });
    expect(list.body?.code).toBe(0);
    expect(list.body?.data).toHaveLength(5);
  });
});
