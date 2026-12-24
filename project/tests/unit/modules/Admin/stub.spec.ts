// 客户端桩烟测（C15：stub 只做连接）：通用加密 request 往返、业务码透传、透明重握手重放、
// 会话存储透传 read/clear、网络波动（v1.2-r7：200~500ms + 5% 尖峰，测试注入零延迟）。
import { describe, expect, it } from "vitest";

import { createCore } from "@/modules/Admin/modules/Server/core";
import { createMemoryStorage } from "@/modules/Admin/modules/Server/core/data/storage";
import { createTransportStub, StubTransportError } from "@/modules/Admin/stub";
import { createClock, seqRandom } from "./Server/core/harness";

const ADMIN_PHONE = "18500000000";

function freshStub() {
  const clock = createClock();
  const storage = createMemoryStorage();
  const waits: number[] = [];
  // 注入确定性随机与零延迟（连接层网络波动默认开启，测试关闭以保持确定性）；ticker 手动（运货单走表不入连接层用例）
  const stub = createTransportStub(
    createCore({ storage, random: seqRandom(), now: clock.now, ticker: { set: () => () => {} } }),
    { delay: async (ms) => void waits.push(ms) },
  );
  return { stub, clock, storage, waits };
}

/** 四要素登录辅助：短信通道取码+uuid → 经通用 request 登录 */
async function loginViaRequest(
  stub: ReturnType<typeof createTransportStub>,
  password = "88888888",
): Promise<{ code: number; data?: unknown }> {
  const send = await stub.request<{ smsCode: string; uuid: string }>("sms.send", { phone: ADMIN_PHONE });
  if (send.code !== 0) return { code: send.code };
  return stub.request("auth.login", {
    username: "admin",
    password,
    phone: ADMIN_PHONE,
    smsCode: send.data!.smsCode,
    uuid: send.data!.uuid,
  });
}

describe("transportStub 连接层（C15）", () => {
  it("通用 request 加密往返：auth.login 四要素成功返回会话；业务码透传（错密 8001）", async () => {
    const { stub, clock } = freshStub();
    const bad = await loginViaRequest(stub, "wrong");
    expect(bad.code).toBe(8001); // 业务错误在 200 信封里透传，不抛异常
    clock.advance(61_000); // 避开发送冷却
    const good = await loginViaRequest(stub);
    expect(good.code).toBe(0);
    expect((good.data as { user: { username: string } }).user.username).toBe("admin");
  });

  it("透明重握手：密钥 TTL 过期后 request 仍成功（401 → 重握手重放一次，对调用方透明）", async () => {
    const { stub, clock } = freshStub();
    await loginViaRequest(stub);
    clock.advance(30 * 60_000 + 1_000); // 密钥过期
    const r = await stub.request<{ id: string }>("po.create", {
      supplier: "吴淞冶金",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(r.code).toBe(0);
    expect((r.data as { id: string }).id).toBe("PO-0003"); // 登录时 demo 已生成 PO-0001/PO-0002（C1，d9 起两张），重放成功且仅落一单
  });

  it("会话存储透传：登录后 read 返回会话、clear 后返回 null", async () => {
    const { stub, clock } = freshStub();
    expect(stub.session.read()).toBeNull();
    clock.advance(0);
    await loginViaRequest(stub);
    const session = stub.session.read();
    expect(session?.user.username).toBe("admin");
    expect(typeof session?.token).toBe("string");
    stub.session.clear();
    expect(stub.session.read()).toBeNull();
  });

  it("1001 会话失效出口拦截（A10）：清本地会话并广播 stub:unauthorized（装配层据此回登录页）", async () => {
    const { stub, clock } = freshStub();
    clock.advance(0);
    await loginViaRequest(stub);
    expect(stub.session.read()).not.toBeNull();

    const fired: Event[] = [];
    const listener = (e: Event): void => { fired.push(e); };
    window.addEventListener("stub:unauthorized", listener);
    try {
      // 模拟 token 失效路径：无 token 调业务命令 → 服务端 1001（v1.2-r8 起无会话统一 1001）
      stub.session.clear();
      const r = await stub.request("po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] });
      expect(r.code).toBe(1001);
    } finally {
      window.removeEventListener("stub:unauthorized", listener);
    }
    expect(fired).toHaveLength(1); // 出口拦截广播一次
  });

  it("业务数据落盘：po.create 经连接层写入持久化存储", async () => {
    const { stub, storage } = freshStub();
    await loginViaRequest(stub);
    await stub.request("po.create", {
      supplier: "吴淞冶金",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(storage.get("factory-sim:data:v1")).not.toBeNull();
  });

  it("网络波动：每次请求等待 200~500ms，5% 概率叠加 800~1000ms 尖峰（v1.2-r7）", async () => {
    const { stub, waits } = freshStub();
    await loginViaRequest(stub); // sms.send + auth.login = 2 次 request（握手为独立明文端点，不经波动）
    expect(waits.length).toBe(2);
    for (const ms of waits) {
      // 注入 seqRandom 的首值 < 0.05 会触发尖峰——两种合法形态：纯基础（200~500）或含尖峰（1000~1500）
      const isBase = ms >= 200 && ms <= 500;
      const isSpike = ms >= 1000 && ms <= 1500;
      expect(isBase || isSpike).toBe(true);
    }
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
