// 操作日志审计（S1）：transport 后置勾点落账语义全量把守——
// ①写命令入账且与命令同盘（W1 原子）；②demo 生成不入账（直调 engine 不经勾点）；
// ③失败也记且记录即落盘（业务失败经 DomainError 转结果后勾点可见）；④查询/短信不记；
// ⑤登录成功记会话用户、登录失败记匿名；⑥登出/改密身份事件入账；⑦log:list 超管把守 + at 排序。
import { describe, expect, it } from "vitest";

import { call, callAs, createTestCore, loginAdmin, loginAs, readDataDb, SEED_ACCOUNTS, type TestHarness } from "./harness";
import type { OperationLog, PurchaseOrder } from "@/modules/Admin/modules/Server/core";

interface DbSnapshot {
  operationLogs: OperationLog[];
  purchaseOrders: PurchaseOrder[];
  seq: { log: number };
}

const logsOf = (h: TestHarness): OperationLog[] => (readDataDb(h.storage) as unknown as DbSnapshot).operationLogs;

describe("操作日志审计（S1 transport 后置勾点）", () => {
  it("写命令入账且与命令同盘（W1 原子）：po.create 成功 → 日志含操作者/方法/目标单号/码 0", async () => {
    const h = createTestCore();
    await loginAdmin(h.core); // fresh 登录触发 demo 生成（不入账）
    const before = logsOf(h).length; // = 1（仅 auth.login）

    const r = await call(h.core, "po.create", {
      supplier: "华东原料",
      lines: [{ materialCode: "A", qty: 10 }],
    });
    expect(r.body?.code).toBe(0);
    const poId = (r.body!.data as { id: string }).id;

    const logs = logsOf(h);
    expect(logs).toHaveLength(before + 1);
    const entry = logs[logs.length - 1]!;
    expect(entry.id).toBe(`LOG-${String(logs.length).padStart(4, "0")}`); // LOG- 递增（demo 不占号）
    expect(entry.userId).toBe("U-001");
    expect(entry.displayName).toBe("超级管理员");
    expect(entry.method).toBe("po.create");
    expect(entry.targetId).toBe(poId);
    expect(entry.code).toBe(0);
    expect(entry.at).toBeGreaterThan(0);
  });

  it("demo 生成不入账：fresh 登录整链路重建后，日志仅 auth.login 一条（单据已生成）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const db = readDataDb(h.storage) as unknown as DbSnapshot;
    expect(db.purchaseOrders.length).toBeGreaterThan(0); // demo 主链路已生成采购单
    expect(db.operationLogs).toHaveLength(1); // 引擎直调不经过 transport 勾点——不灌合成日志
    expect(db.operationLogs[0]).toMatchObject({ method: "auth.login", userId: "U-001", code: 0 });
  });

  it("失败也记且记录即落盘：无权限 po.audit / 无效 token 调用 → 匿名或本人 + 非 0 码入账", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const adminPo = await call(h.core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 5 }] });
    const poId = (adminPo.body!.data as { id: string }).id;
    const before = logsOf(h).length;

    // ① 无效 token（1001 匿名）：isWrite 命中审计清单，userId 空
    const bad = await callAs(h.core, "invalid-token", "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 1 }] });
    expect(bad.body?.code).not.toBe(0);
    let logs = logsOf(h);
    expect(logs).toHaveLength(before + 1); // 记录即落盘：失败命令的日志已持久化
    expect(logs[logs.length - 1]).toMatchObject({ method: "po.create", userId: "", code: bad.body!.code });

    // ② 越权失败：ERP 专员无 po:audit → 本人入账、非 0 码
    await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const denied = await call(h.core, "po.audit", { id: poId, pass: true });
    expect(denied.body?.code).not.toBe(0);
    logs = logsOf(h);
    expect(logs[logs.length - 1]).toMatchObject({ method: "po.audit", userId: "U-007", displayName: "张三", targetId: poId });
    expect(logs[logs.length - 1]!.code).toBe(denied.body!.code);
  });

  it("查询与短信不入账：query.list / sms.send 混在写命令之间，日志只增写命令一条", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const before = logsOf(h).length;

    await call(h.core, "query.list", { resource: "purchaseOrders" });
    await call(h.core, "query.list", { resource: "operationLogs" }); // 查询本身不记（超管可查）
    await call(h.core, "sms.send", { phone: SEED_ACCOUNTS.opsManager.phone });
    await call(h.core, "query.list", { resource: "no-such-resource" }); // 未知资源失败同样不记
    expect(logsOf(h)).toHaveLength(before);

    await call(h.core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 3 }] });
    expect(logsOf(h)).toHaveLength(before + 1);
  });

  it("登录成功记会话用户；登录失败记匿名（userId 空）——两者都落盘", async () => {
    const h = createTestCore();
    // 登录失败：uuid/验证码不符（未取真实短信回执）→ 匿名失败入账
    await call(h.core, "sms.send", { phone: SEED_ACCOUNTS.admin.phone });
    const bad = await call(h.core, "auth.login", {
      username: SEED_ACCOUNTS.admin.username,
      password: "wrong-password",
      phone: SEED_ACCOUNTS.admin.phone,
      smsCode: "000000", // 错误验证码（确定性随机下与真码不符）
      uuid: "test-uuid",
    });
    expect(bad.body?.code).not.toBe(0);
    const failed = logsOf(h);
    expect(failed).toHaveLength(1); // sms.send 不入账，仅登录失败一条
    expect(failed[0]).toMatchObject({ method: "auth.login", userId: "", code: bad.body!.code });

    // 登录成功：操作者 = 会话用户（结果内会话快照）；推进时钟避开 sms.send 60s 冷却
    h.clock.advance(61_000);
    await loginAdmin(h.core);
    const ok = logsOf(h);
    expect(ok).toHaveLength(2);
    expect(ok[1]).toMatchObject({ method: "auth.login", userId: "U-001", displayName: "超级管理员", code: 0 });
  });

  it("登出与自助改密入账（身份事件）：auth.logout / auth.changePassword 各记一条", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await call(h.core, "auth.logout"); // 先登出（改密会吊销本人全部 token，故 logout 在前）
    expect(logsOf(h).at(-1)).toMatchObject({ method: "auth.logout", userId: "U-001", code: 0 });
    h.clock.advance(61_000); // 避开 sms 冷却后重新登录（改密吊销会话是 D41 设计行为）
    await loginAdmin(h.core);
    await call(h.core, "auth.changePassword", { oldPassword: SEED_ACCOUNTS.admin.password, newPassword: "new-pass-888" });
    expect(logsOf(h).at(-1)).toMatchObject({ method: "auth.changePassword", userId: "U-001", code: 0 });
  });

  it("log:list 把守（仅超管）+ at 排序白名单：无权限拒绝，超管通配可查且 desc 有序", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await call(h.core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 2 }] });

    // 非超管：log:list 超管专属，角色授予面拿不到 → 接口拒绝
    await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const denied = await call(h.core, "query.list", { resource: "operationLogs" });
    expect(denied.body?.code).not.toBe(0);

    // 超管：通配可查；at desc 排序（最新在前）；推进时钟避开 admin 二次登录的 sms 冷却
    h.clock.advance(61_000);
    await loginAdmin(h.core);
    const sorted = await call(h.core, "query.list", { resource: "operationLogs", sort: { field: "at", order: "desc" } });
    expect(sorted.body?.code).toBe(0);
    const rows = sorted.body!.data as OperationLog[];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < rows.length; i += 1) expect(rows[i - 1]!.at).toBeGreaterThanOrEqual(rows[i]!.at);
    expect(rows[0]!.method).toBe("auth.login"); // 逐条登录追加，最后一条登录最新
  });
});
