// 客户端桩烟测（架构文档 §4.5/§6 Phase B）：加密往返、四要素登录、透明重握手重放一次、会话缓存、登出清理。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { createMemoryStorage } from "@/modules/Admin/modules/Server/core/data/storage";
import { createTransportStub, StubTransportError } from "@/modules/Admin/stub";
import { createClock, seqRandom } from "./Server/core/harness";

const ADMIN_PHONE = "18500000000";

function freshStub() {
  const clock = createClock();
  const storage = createMemoryStorage();
  const stub = createTransportStub(createCore({ storage, random: seqRandom(), now: clock.now }));
  return { stub, clock, storage };
}

/** 四要素登录辅助：短信通道取码 → 登录（password 可注入错误值做失败用例） */
async function loginViaSms(
  stub: ReturnType<typeof createTransportStub>,
  password = "88888888",
): Promise<{ code: number; data?: unknown }> {
  const send = await stub.smsSend(ADMIN_PHONE);
  if (send.code !== 0) return { code: send.code };
  const smsCode = (send.data as { smsCode: string }).smsCode;
  return stub.login({ username: "admin", password, phone: ADMIN_PHONE, smsCode });
}

describe("transportStub 客户端桩", () => {
  it("四要素登录：错密 1009 不建会话；正确 0 且 hasSession 同步为真", async () => {
    const { stub, clock } = freshStub();
    expect(stub.hasSession()).toBe(false);
    const bad = await loginViaSms(stub, "wrong");
    expect(bad.code).toBe(1009);
    expect(stub.hasSession()).toBe(false);
    clock.advance(61_000); // 避开发送冷却
    const good = await loginViaSms(stub);
    expect(good.code).toBe(0);
    expect((good.data as { username: string })?.username).toBe("admin");
    expect(stub.hasSession()).toBe(true);
  });

  it("uuid 绑定发送会话：他人页面（无 uuid）用截获的验证码登录 → 1007；发起页面 → 0", async () => {
    const core = createCore({ storage: createMemoryStorage(), random: seqRandom(), now: createClock().now });
    const pageA = createTransportStub(core); // 发起发送的页面（持 uuid）
    const pageB = createTransportStub(core); // 截获验证码的他人页面（无 uuid）
    const send = await pageA.smsSend(ADMIN_PHONE);
    const smsCode = (send.data as { smsCode: string }).smsCode;
    const hijack = await pageB.login({ username: "admin", password: "88888888", phone: ADMIN_PHONE, smsCode });
    expect(hijack.code).toBe(1007); // 无 uuid → 验证码错误（D17 v1.5）
    expect(pageB.hasSession()).toBe(false);
    const okLogin = await pageA.login({ username: "admin", password: "88888888", phone: ADMIN_PHONE, smsCode });
    expect(okLogin.code).toBe(0); // 发起页面 uuid 匹配 → 成功
    expect(pageA.hasSession()).toBe(true);
  });

  it("透明重握手：密钥 TTL 过期后业务命令仍成功（401 → 重握手重放一次，对调用方透明）", async () => {
    const { stub, clock } = freshStub();
    await loginViaSms(stub);
    clock.advance(30 * 60_000 + 1_000); // 密钥过期
    const r = await stub.command("po.create", {
      supplier: "宝山钢铁",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(r.code).toBe(0);
    expect((r.data as { id: string }).id).toBe("PO-0001"); // 重放成功且仅落一单
  });

  it("业务数据落盘：po.create 经 stub 加密链路写入持久化存储", async () => {
    const { stub, storage } = freshStub();
    await loginViaSms(stub);
    await stub.command("po.create", {
      supplier: "宝山钢铁",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(storage.get("factory-sim:data:v1")).not.toBeNull();
  });

  it("登出：会话清空 + hasSession 同步为假；登出后业务命令 → 1001", async () => {
    const { stub, clock } = freshStub();
    await loginViaSms(stub);
    const out = await stub.logout();
    expect(out.code).toBe(0);
    expect(stub.hasSession()).toBe(false);
    clock.advance(0);
    const r = await stub.command("po.create", {
      supplier: "任意",
      lines: [{ materialCode: "A", qty: 1 }],
    });
    expect(r.code).toBe(1001);
  });

  it("StubTransportError：携带网络状态与用户可读文案（读自 STATUS_MESSAGES）", () => {
    const err500 = new StubTransportError(500);
    expect(err500.status).toBe(500);
    expect(err500.message).toContain("模拟服务端");
    const err401 = new StubTransportError(401);
    expect(err401.status).toBe(401);
    expect(err401.message.length).toBeGreaterThan(0);
  });
});
