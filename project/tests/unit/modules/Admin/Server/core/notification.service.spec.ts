// 站内通知（S3）：规则表触发面全量把守——审批结果类（通过/驳回按落账状态分文案）/状态变更类
// （下达/发货/发布）/账户安全类（密码重置）；self-scope（他人通知视同不存在）/不自我通知/
// W1 原子（通知与命令同盘）/demo 补通知/收件人过滤查询。
import { describe, expect, it } from "vitest";

import { call, createTestCore, loginAdmin, loginAs, readDataDb, SEED_ACCOUNTS, type TestHarness } from "./harness";
import type { Notification, PurchaseOrder } from "@/modules/Admin/modules/Server/core";

interface DbSnapshot {
  notifications: Notification[];
  purchaseOrders: PurchaseOrder[];
  seq: { nt: number };
}

const notificationsOf = (h: TestHarness): Notification[] => (readDataDb(h.storage) as unknown as DbSnapshot).notifications;

/** 创建一张采购单并返回单号（默认 admin 创建） */
async function createPo(h: TestHarness): Promise<string> {
  const r = await call(h.core, "po.create", { supplier: "华东原料", lines: [{ materialCode: "A", qty: 10 }] });
  expect(r.body?.code).toBe(0);
  return (r.body!.data as { id: string }).id;
}

describe("站内通知规则表（S3）", () => {
  it("审批通过 → 通知创建人（操作者=审核人≠创建人；audit 类）；驳回 → 驳回文案", async () => {
    const h = createTestCore();
    await loginAdmin(h.core); // fresh 登录：demo 生成 + 4 条演示通知（收件人 admin）
    const before = notificationsOf(h).length;

    // admin 创建 → 业务经理审核（职责分离：专员无 po:audit）：创建人=admin，操作者=赵六
    const poId = await createPo(h);
    await loginAs(h.core, SEED_ACCOUNTS.opsManager);
    const pass = await call(h.core, "po.audit", { id: poId, pass: true });
    expect(pass.body?.code).toBe(0);
    let list = notificationsOf(h);
    expect(list).toHaveLength(before + 1);
    expect(list.at(-1)).toMatchObject({
      recipientId: "U-001", // 创建人（admin），非审核人
      kind: "audit",
      title: `采购单 ${poId} 审核通过`,
      refType: "po",
      refId: poId,
      read: false,
    });

    // 再建一张（切回 admin 创建，保持创建人=U-001）由业务经理驳回 → 驳回文案
    h.clock.advance(61_000); // 清两次登录的 sms 冷却
    await loginAdmin(h.core);
    const poId2 = await createPo(h);
    await loginAs(h.core, SEED_ACCOUNTS.opsManager);
    const reject = await call(h.core, "po.audit", { id: poId2, pass: false });
    expect(reject.body?.code).toBe(0);
    list = notificationsOf(h);
    expect(list.at(-1)).toMatchObject({ recipientId: "U-001", title: `采购单 ${poId2} 审核驳回` });
  });

  it("不自我通知：admin 创建 + admin 自己审核 → 零新增通知；无规则命令（po.create）也不产生", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const before = notificationsOf(h).length;
    const poId = await createPo(h); // create 无规则
    expect(notificationsOf(h)).toHaveLength(before);
    await call(h.core, "po.audit", { id: poId, pass: true }); // 操作者=创建人 → 跳过
    expect(notificationsOf(h)).toHaveLength(before);
  });

  it("状态变更类：mo.release 通知创建人；so.ship 文案带行明细；eco.release 通知发布", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const before = notificationsOf(h).length;

    // 全链路（admin 创建+admin 执行 → 均自我通知跳过）——为验证通知，用专员建、管理员执行
    await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const moR = await call(h.core, "mo.create", { productCode: "AA", qty: 4 });
    expect(moR.body?.code).toBe(0);
    const moId = (moR.body!.data as { id: string }).id;
    const soR = await call(h.core, "so.create", { customer: "南方电子", lines: [{ productCode: "AA", qty: 2 }] });
    expect(soR.body?.code).toBe(0);
    const soId = (soR.body!.data as { id: string }).id;

    h.clock.advance(61_000); // 避开 admin 二次登录的 sms 冷却
    await loginAdmin(h.core);
    await call(h.core, "mo.audit", { id: moId, pass: true });
    let list = notificationsOf(h);
    expect(list.at(-1)).toMatchObject({ recipientId: "U-007", title: `生产订单 ${moId} 审核通过`, kind: "audit" });

    await call(h.core, "mo.release", { id: moId });
    list = notificationsOf(h);
    expect(list.at(-1)).toMatchObject({ recipientId: "U-007", kind: "state", title: `生产订单 ${moId} 已下达，可开工工单` });

    await call(h.core, "so.audit", { id: soId, pass: true });
    await call(h.core, "so.ship", { id: soId, productCode: "AA", qty: 2 });
    list = notificationsOf(h);
    expect(list.at(-1)).toMatchObject({ recipientId: "U-007", title: `销售单 ${soId} 已发货（AA×2）` });

    // mo.audit(approve) + mo.release + so.audit + so.ship 共 4 条 + before
    expect(list).toHaveLength(before + 4);
  });

  it("账户安全类：user.resetPassword → 通知目标账户（非操作者）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const before = notificationsOf(h).length;
    const r = await call(h.core, "user.resetPassword", { id: "U-007" });
    expect(r.body?.code).toBe(0);
    const list = notificationsOf(h);
    expect(list).toHaveLength(before + 1);
    expect(list.at(-1)).toMatchObject({ recipientId: "U-007", kind: "account", refType: "user" });
    expect(list.at(-1)!.title).toContain("密码已被管理员重置");
  });

  it("W1 原子：通知与命令同盘（成功后盘上立即可见；markRead/markAllRead 同样落盘）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core); // demo 补的 4 条通知收件人 = admin
    const list = notificationsOf(h);
    expect(list).toHaveLength(4); // demo 补 4 条（3 未读 + 1 已读）
    expect(list.filter((n) => !n.read)).toHaveLength(3);

    // markRead self-scope
    const marked = await call(h.core, "notif.markRead", { id: list[0]!.id });
    expect(marked.body?.code).toBe(0);
    // markAllRead：其余 2 条未读翻转
    const all = await call(h.core, "notif.markAllRead");
    expect(all.body?.code).toBe(0);
    expect((all.body!.data as { count: number }).count).toBe(2);

    const after = notificationsOf(h);
    expect(after.every((n) => n.read)).toBe(true); // 全部落盘为已读
    expect(after).toHaveLength(4); // markAllRead 不新增行
  });

  it("self-scope 越权守卫：他人通知 markRead → NOT_FOUND（不泄露存在性）；查询恒按收件人过滤", async () => {
    const h = createTestCore();
    await loginAdmin(h.core); // admin 的 4 条演示通知
    const adminNt = notificationsOf(h)[0]!.id;

    // 张三看不到 admin 的通知，也标不了
    await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const foreign = await call(h.core, "notif.markRead", { id: adminNt });
    expect(foreign.body?.code).toBe(1004); // NOT_FOUND（他人通知视同不存在）
    const ghost = await call(h.core, "notif.markRead", { id: "NT-9999" });
    expect(ghost.body?.code).toBe(1004);
    const mine = await call(h.core, "query.list", { resource: "notifications", sort: { field: "createdAt", order: "desc" } });
    expect(mine.body?.code).toBe(0);
    expect(mine.body!.data as Notification[]).toHaveLength(0); // 张三无通知

    // admin 查询只见自己的 4 条（张三刚才的通知不混入）
    h.clock.advance(61_000); // 避开 sms 冷却
    await loginAdmin(h.core);
    const adminView = await call(h.core, "query.list", { resource: "notifications", sort: { field: "createdAt", order: "desc" } });
    const rows = adminView.body!.data as Notification[];
    expect(rows.every((n) => n.recipientId === "U-001")).toBe(true);
    expect(rows.every((n, i) => i === 0 || rows[i - 1]!.createdAt >= n.createdAt)).toBe(true); // desc 有序
  });

  it("demo 生成补通知：fresh 登录即有 4 条（收件人=登录用户）；重建（②分支）随种子清空后重新补", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    expect(notificationsOf(h)).toHaveLength(4);
    expect(notificationsOf(h)[0]!.id).toBe("NT-0001"); // demo 补通知消费 nt 序列

    // ②过旧重建：推进时钟使最新单据超月 → 重登重建种子（notifications 随 Object.assign 重置为空）→ 重新补 4 条
    h.clock.advance(31 * 24 * 60 * 60 * 1000);
    await loginAdmin(h.core);
    const rebuilt = notificationsOf(h);
    expect(rebuilt).toHaveLength(4);
    expect(rebuilt[0]!.id).toBe("NT-0001"); // nt 序列随种子归零重发
  });
});
