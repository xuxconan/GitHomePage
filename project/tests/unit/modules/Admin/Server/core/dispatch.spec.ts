// 命令总线端到端烟测（架构文档 §4.2）：po:create 样例经完整加密管线打通——
// 权限三查（I13）→ 字段校验 → 发号落账 → 持久化；失败零副作用（事务性）。
// 业务码为分段制（领域文档 v1.6 §3.8：千位=业务域）。
// 用例顺序有依赖：未登录断言 → 四要素登录（会话落盘供后续用例复用）→ 业务流程。
import { beforeAll, describe, expect, it } from "vitest";

import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";
import { call, createTestCore, readDataDb, type TestHarness } from "./harness";

describe("dispatch 命令总线（po:create 端到端）", () => {
  let h: TestHarness;
  beforeAll(async () => {
    h = createTestCore();
  });

  it("未登录 → 1001 FORBIDDEN 且零副作用（I13）；匿名 query.list → 8004 NO_SESSION", async () => {
    const r = await call(h.core, "po.create", {
      supplier: "宝山钢铁",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(r.status).toBe(200);
    expect(r.body?.code).toBe(ERROR_CODE.FORBIDDEN);
    const anon = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect(anon.body?.code).toBe(ERROR_CODE.FORBIDDEN); // 无 token → 会话失效（v1.2-r8 统一 1001）
    expect(readDataDb(h.storage).purchaseOrders).toEqual([]);
  });

  it("四要素登录：字段缺 8002 → 错码 9002 → 错 uuid 9002 → 错账号/错密 8001（登录错误不消费验证码）→ 正确 0 且会话落盘", async () => {
    const incomplete = await call(h.core, "auth.login", { username: "admin", password: "88888888" });
    expect(incomplete.body?.code).toBe(ERROR_CODE.LOGIN_FIELDS_INCOMPLETE);
    const send = await call(h.core, "sms.send", { phone: "18500000000" });
    expect(send.body?.code).toBe(0);
    const { smsCode, uuid } = send.body!.data as { smsCode: string; uuid: string };
    const wrongCode = await call(h.core, "auth.login", {
      username: "admin",
      password: "88888888",
      phone: "18500000000",
      smsCode: "000000",
      uuid,
    });
    expect(wrongCode.body?.code).toBe(ERROR_CODE.SMS_INVALID);
    const wrongUuid = await call(h.core, "auth.login", {
      username: "admin",
      password: "88888888",
      phone: "18500000000",
      smsCode,
      uuid: "uuid-from-other-page", // 他人页面 uuid → 验证码错误（D17 v1.5）
    });
    expect(wrongUuid.body?.code).toBe(ERROR_CODE.SMS_INVALID);
    // 登录信息错误（8001）：不消费验证码、不计尝试次数——同码同 uuid 可继续尝试
    const wrongUser = await call(h.core, "auth.login", {
      username: "nope",
      password: "88888888",
      phone: "18500000000",
      smsCode,
      uuid,
    });
    expect(wrongUser.body?.code).toBe(ERROR_CODE.AUTH_FAILED);
    const wrongPwd = await call(h.core, "auth.login", {
      username: "admin",
      password: "wrong",
      phone: "18500000000",
      smsCode,
      uuid,
    });
    expect(wrongPwd.body?.code).toBe(ERROR_CODE.AUTH_FAILED);
    // 两类皆错 → 优先提示验证码错误（9002 先验，D17 v1.5）
    const bothWrong = await call(h.core, "auth.login", {
      username: "nope",
      password: "wrong",
      phone: "18500000000",
      smsCode: "999999",
      uuid,
    });
    expect(bothWrong.body?.code).toBe(ERROR_CODE.SMS_INVALID);
    // 全部正确（同码同 uuid 仍有效）→ 0 且会话落盘
    const good = await call(h.core, "auth.login", {
      username: "admin",
      password: "88888888",
      phone: "18500000000",
      smsCode,
      uuid,
    });
    expect(good.body?.code).toBe(0);
    expect(h.storage.get(STORAGE_KEYS.session)).not.toBeNull();
    // 登录成功已触发演示数据生成（Phase C/C1）——重置回种子态，保证后续用例在纯种子下验证命令行为
    const reset = await call(h.core, "sys.reset", {});
    expect(reset.body?.code).toBe(0);
    expect(readDataDb(h.storage).purchaseOrders).toEqual([]);
  });

  it("字段校验（2xxx 采购域）：空行 2002 / 未知物料 2004 / 成品物料 2005", async () => {
    const empty = await call(h.core, "po.create", { supplier: "宝钢", lines: [] });
    expect(empty.body?.code).toBe(ERROR_CODE.PO_LINES_EMPTY);
    const unknown = await call(h.core, "po.create", {
      supplier: "宝钢",
      lines: [{ materialCode: "XX", qty: 1 }],
    });
    expect(unknown.body?.code).toBe(ERROR_CODE.PO_MATERIAL_NOT_FOUND);
    const finished = await call(h.core, "po.create", {
      supplier: "宝钢",
      lines: [{ materialCode: "AA", qty: 1 }],
    });
    expect(finished.body?.code).toBe(ERROR_CODE.PO_MATERIAL_NOT_RAW); // 采购单仅采原料（§3 create 约定）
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
    expect(orders.every((o) => o.status === "pending")).toBe(true);
    expect(orders.every((o) => o.lines.every((l) => l.price === 0))).toBe(true);
  });

  it("校验失败零副作用：序号不推进、不产生单据（事务性）", async () => {
    const before = (readDataDb(h.storage).seq as Record<string, number>).po;
    const r = await call(h.core, "po.create", {
      supplier: "任意",
      lines: [{ materialCode: "NOPE", qty: 1 }],
    });
    expect(r.body?.code).toBe(ERROR_CODE.PO_MATERIAL_NOT_FOUND);
    const db = readDataDb(h.storage);
    expect((db.seq as Record<string, number>).po).toBe(before);
    expect(db.purchaseOrders).toHaveLength(2);
  });

  it("审核流闭环（D19~D21）：pending → 驳回 rejected → 编辑 update 重归 pending（v1.2-r13 回归：handler 须落状态）", async () => {
    const r1 = await call(h.core, "po.audit", { id: "PO-0001", pass: false });
    expect(r1.body?.code).toBe(0);
    const afterReject = (readDataDb(h.storage).purchaseOrders as { id: string; status: string; reviewedBy: string | null }[]).find((o) => o.id === "PO-0001");
    expect(afterReject?.status).toBe("rejected");
    expect(afterReject?.reviewedBy).toBe("U-001"); // 驳回也记录审核人（D20）

    const r2 = await call(h.core, "po.update", {
      id: "PO-0001",
      supplier: "修改后的供应商",
      lines: [{ materialCode: "A", qty: 80 }],
    });
    expect(r2.body?.code).toBe(0);
    const afterUpdate = (readDataDb(h.storage).purchaseOrders as { id: string; status: string; supplier: string }[]).find((o) => o.id === "PO-0001");
    expect(afterUpdate?.status).toBe("pending"); // v1.2-r13 回归：编辑后重归待审核（handler 须自行落状态）
    expect(afterUpdate?.supplier).toBe("修改后的供应商");
  });

  it("po.delete（D22）：pending 物理删除生效；approved → 2008 专用码（不走转移表，v1.2-r13 回归）", async () => {
    // 现有 PO-0002（前例创建，pending）可物理删除
    const r1 = await call(h.core, "po.delete", { id: "PO-0002" });
    expect(r1.body?.code).toBe(0);
    const dbAfterDelete = readDataDb(h.storage).purchaseOrders as { id: string }[];
    expect(dbAfterDelete.some((o) => o.id === "PO-0002")).toBe(false); // 物理移除

    // PO-0001 审核通过 → 已审核后删除被专用码拦截（而非转移表 1002）
    await call(h.core, "po.audit", { id: "PO-0001", pass: true });
    const r2 = await call(h.core, "po.delete", { id: "PO-0001" });
    expect(r2.body?.code).toBe(ERROR_CODE.PO_NOT_DELETABLE); // D22 手动守卫
    expect((readDataDb(h.storage).purchaseOrders as { id: string }[]).some((o) => o.id === "PO-0001")).toBe(true);
  });

  it("未知命令 → 1006 UNKNOWN_COMMAND 兜底（防御性，正常不可达）", async () => {
    const r = await call(h.core, "nope.nope", {});
    expect(r.body?.code).toBe(ERROR_CODE.UNKNOWN_COMMAND);
  });

  it("query.list（免权限点需登录态）：已登录可查到采购单；非法资源 → 8005", async () => {
    const r = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect(r.body?.code).toBe(0);
    expect(r.body?.data).toHaveLength(1); // 顺序依赖：PO-0002 已被 D22 删除用例物理移除
    const badResource = await call(h.core, "query.list", { resource: "nope" });
    expect(badResource.body?.code).toBe(ERROR_CODE.UNKNOWN_RESOURCE);
  });
});
