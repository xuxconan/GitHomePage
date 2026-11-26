// 客户端桩烟测（架构文档 §4.5/§6 Phase B）：加密往返、透明重握手重放一次、会话缓存、登出清理。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { createMemoryStorage } from "@/modules/Admin/modules/Server/core/data/storage";
import { createTransportStub, StubTransportError } from "@/modules/Admin/stub";
import { createClock, seqRandom } from "./Server/core/harness";

function freshStub() {
  const clock = createClock();
  const storage = createMemoryStorage();
  const stub = createTransportStub(createCore({ storage, random: seqRandom(), now: clock.now }));
  return { stub, clock, storage };
}

describe("transportStub 客户端桩", () => {
  it("登录往返：错密 1009 不建会话；正确 0 且 hasSession 同步为真", async () => {
    const { stub } = freshStub();
    expect(stub.hasSession()).toBe(false);
    const bad = await stub.login("admin", "wrong");
    expect(bad.code).toBe(1009);
    expect(stub.hasSession()).toBe(false);
    const good = await stub.login("admin", "88888888");
    expect(good.code).toBe(0);
    expect(good.data?.username).toBe("admin");
    expect(stub.hasSession()).toBe(true);
  });

  it("透明重握手：密钥 TTL 过期后业务命令仍成功（401 → 重握手重放一次，对调用方透明）", async () => {
    const { stub, clock } = freshStub();
    await stub.login("admin", "88888888");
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
    await stub.login("admin", "88888888");
    await stub.command("po.create", {
      supplier: "宝山钢铁",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(storage.get("factory-sim:data:v1")).not.toBeNull();
  });

  it("登出：会话清空 + hasSession 同步为假；登出后业务命令 → 1001", async () => {
    const { stub, clock } = freshStub();
    await stub.login("admin", "88888888");
    const out = await stub.logout();
    expect(out.code).toBe(0);
    expect(stub.hasSession()).toBe(false);
    const r = await stub.command("po.create", {
      supplier: "任意",
      lines: [{ materialCode: "A", qty: 1 }],
    });
    expect(r.code).toBe(1001);
  });

  it("短信链路：smsSend 回显验证码 → loginBySms 建会话", async () => {
    const { stub } = freshStub();
    const send = await stub.smsSend("18500000000");
    expect(send.code).toBe(0);
    const smsCode = (send.data as { smsCode: string }).smsCode;
    const login = await stub.loginBySms("18500000000", smsCode);
    expect(login.code).toBe(0);
    expect(stub.hasSession()).toBe(true);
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
