// 命令总线端到端烟测（架构文档 §4.2）：po:create 样例经完整加密管线打通——
// 权限三查（I13）→ 字段校验 → 发号落账 → 持久化；失败零副作用（事务性）。
// 用例顺序有依赖：未登录断言 → 四要素登录（会话落盘供后续用例复用）→ 业务流程。
import { beforeAll, describe, expect, it } from "vitest";

import { STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";
import { call, createTestCore, readDataDb, type TestHarness } from "./harness";

describe("dispatch 命令总线（po:create 端到端）", () => {
  let h: TestHarness;
  beforeAll(async () => {
    h = createTestCore();
  });

  it("未登录 → 业务码 1001 且零副作用（I13，全加密管线）；匿名 query.list 同拒", async () => {
    const r = await call(h.core, "po.create", {
      supplier: "宝山钢铁",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(r.status).toBe(200);
    expect(r.body?.code).toBe(1001);
    const anon = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect(anon.body?.code).toBe(1001); // query.list 免权限点但需登录态（分级②）
    expect(readDataDb(h.storage).purchaseOrders).toEqual([]);
  });

  it("四要素登录：字段缺 1005 → 验证码错 1007 → 错密 1009 → 正确 0 且会话落盘", async () => {
    const incomplete = await call(h.core, "auth.login", { username: "admin", password: "88888888" });
    expect(incomplete.body?.code).toBe(1005);
    const send = await call(h.core, "sms.send", { phone: "18500000000" });
    expect(send.body?.code).toBe(0);
    const smsCode = (send.body!.data as { smsCode: string }).smsCode;
    const wrongCode = await call(h.core, "auth.login", {
      username: "admin",
      password: "88888888",
      phone: "18500000000",
      smsCode: "000000",
    });
    expect(wrongCode.body?.code).toBe(1007);
    const wrongPwd = await call(h.core, "auth.login", {
      username: "admin",
      password: "wrong",
      phone: "18500000000",
      smsCode, // 错密尝试已消费验证码（一次性，防爆破复用）
    });
    expect(wrongPwd.body?.code).toBe(1009);
    h.clock.advance(61_000); // 避开发送冷却重发
    const resend = await call(h.core, "sms.send", { phone: "18500000000" });
    const freshCode = (resend.body!.data as { smsCode: string }).smsCode;
    const good = await call(h.core, "auth.login", {
      username: "admin",
      password: "88888888",
      phone: "18500000000",
      smsCode: freshCode,
    });
    expect(good.body?.code).toBe(0);
    expect(h.storage.get(STORAGE_KEYS.session)).not.toBeNull();
  });

  it("字段校验：空行 / 未知物料 / 成品物料 → 全部 1005", async () => {
    const empty = await call(h.core, "po.create", { supplier: "宝钢", lines: [] });
    expect(empty.body?.code).toBe(1005);
    const unknown = await call(h.core, "po.create", {
      supplier: "宝钢",
      lines: [{ materialCode: "XX", qty: 1 }],
    });
    expect(unknown.body?.code).toBe(1005);
    const finished = await call(h.core, "po.create", {
      supplier: "宝钢",
      lines: [{ materialCode: "AA", qty: 1 }],
    });
    expect(finished.body?.code).toBe(1005); // 采购单仅采原料（§3 create 约定）
  });

  it("成功路径：发号 PO-0001 → PO-0002（多行可同采 A+B），draft 价格恒 0", async () => {
    const r1 = await call(h.core, "po.create", {
      supplier: "宝山钢铁",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ code: 0, data: { id: "PO-0001" } });
    const r2 = await call(h.core, "po.create", {
      supplier: "武汉钢材",
      lines: [
        { materialCode: "A", qty: 30 },
        { materialCode: "B", qty: 20 },
      ],
    });
    expect(r2.body?.data).toMatchObject({ id: "PO-0002" });
    const db = readDataDb(h.storage);
    const orders = db.purchaseOrders as Array<{ id: string; status: string; lines: Array<{ price: number }> }>;
    expect(orders).toHaveLength(2);
    expect(orders.every((o) => o.status === "draft")).toBe(true);
    expect(orders.every((o) => o.lines.every((l) => l.price === 0))).toBe(true);
  });

  it("校验失败零副作用：序号不推进、不产生单据（事务性）", async () => {
    const before = (readDataDb(h.storage).seq as Record<string, number>).po;
    const r = await call(h.core, "po.create", {
      supplier: "任意",
      lines: [{ materialCode: "NOPE", qty: 1 }],
    });
    expect(r.body?.code).toBe(1005);
    const db = readDataDb(h.storage);
    expect((db.seq as Record<string, number>).po).toBe(before);
    expect(db.purchaseOrders).toHaveLength(2);
  });

  it("未注册命令 → 1005 兜底（引擎行为阶段交付前的防御）", async () => {
    const r = await call(h.core, "so.create", {});
    expect(r.body?.code).toBe(1005);
  });

  it("query.list（免权限点需登录态）：已登录可查到采购单；非法资源 → 1005", async () => {
    const r = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect(r.body?.code).toBe(0);
    expect(r.body?.data).toHaveLength(2);
    const badResource = await call(h.core, "query.list", { resource: "nope" });
    expect(badResource.body?.code).toBe(1005);
  });
});
