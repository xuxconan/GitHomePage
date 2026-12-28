// 命令总线端到端烟测（架构文档 §4.2）：po:create 样例经完整加密管线打通——
// 权限三查（I13）→ 字段校验 → 发号落账 → 持久化；失败零副作用（事务性）。
// 业务码为分段制（领域文档 v1.6 §3.8：千位=业务域）。
// 用例顺序有依赖：未登录断言 → 四要素登录（会话落盘供后续用例复用）→ 业务流程。
import { beforeAll, describe, expect, it } from "vitest";

import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { STORAGE_KEYS } from "@/modules/Admin/modules/Server/core/data/storage";
import { TARGET_RESOURCE } from "@/modules/Admin/modules/Server/core/services/engine.service";
import type { CommandType } from "@/modules/Admin/modules/Server/core/dtos";
import { call, createTestCore, readDataDb, type TestHarness } from "./harness";

/** 全部 CommandType 清单（与 permissions.spec 的 COMMAND_PERMISSION meta-test 同源口径） */
const ALL_COMMANDS: CommandType[] = [
  "po.create", "po.update", "po.audit", "po.delete", "po.receive", "po.archive",
  "so.create", "so.update", "so.audit", "so.delete", "so.ship", "so.archive",
  "mo.create", "mo.update", "mo.audit", "mo.delete", "mo.release", "mo.cancel", "mo.archive",
  "wo.create", "wo.pick", "wo.start", "wo.report", "wo.cancel",
  "eco.create", "eco.submit", "eco.approve", "eco.reject", "eco.release", "eco.cancel",
  "eq.maintain", "eq.resume", "sys.reset",
  "user.create", "user.update", "user.resetPassword", "user.delete", "user.revealPassword",
  "role.create", "role.update", "role.delete",
  "emp.create", "emp.update", "emp.dismiss", "emp.audit", // D10：编辑/辞退提案 + 审批裁决
  "leave.apply", "leave.audit", // D11：请假申请 / 直属领导审批
  "dept.create", "dept.update", "dept.delete", "pos.create", "pos.update", "pos.delete", // D12：部门/职位 CRUD
  "pos.bindRole", "role.bindPosition", // D12：职位↔角色关联
];

describe("TARGET_RESOURCE 登记覆盖（越权防御 meta-test）", () => {
  it("全部需要目标校验的写命令都已登记——漏登记将跳过目标定位/own 数据权限/管理范围校验（横向越权风险）", () => {
    // 无目标的例外：create 类（发号即建，无既有目标）与 sys.reset（面向全库，无单一目标）
    const noTarget: readonly CommandType[] = [
      "po.create", "so.create", "mo.create", "wo.create", "eco.create", "user.create", "role.create",
      "emp.create", // H1：人事录入（发号即建，无既有目标）
      "leave.apply", // D11：请假申请（发号即建，无既有目标）
      "dept.create", "pos.create", // D12：部门/职位新建（发号即建，无既有目标）
      "sys.reset",
    ];
    const missing = ALL_COMMANDS.filter((cmd) => !noTarget.includes(cmd) && !(cmd in TARGET_RESOURCE));
    expect(missing).toEqual([]);
    // 反向：登记表不得残留未知命令（命令重命名/删除后的陈旧条目）
    const stale = Object.keys(TARGET_RESOURCE).filter((cmd) => !ALL_COMMANDS.includes(cmd as CommandType));
    expect(stale).toEqual([]);
    // 管理类命令必须声明 manage（账户/角色的写命令缺 manage = 跳过全覆盖规则校验）
    // role.bindPosition 例外（D12）：角色侧关联不走 canManageRole（超管需能移动自身角色关联），
    // 范围与超管保护由 org.service 的 handler 自行校验
    const manageMissing = Object.entries(TARGET_RESOURCE)
      .filter(([cmd]) => (cmd.startsWith("user.") || cmd.startsWith("role.")) && cmd !== "role.bindPosition")
      .filter(([, spec]) => spec.manage !== "user" && spec.manage !== "role")
      .map(([cmd]) => cmd);
    expect(manageMissing).toEqual([]);
  });
});

describe("dispatch 命令总线（po:create 端到端）", () => {
  let h: TestHarness;
  beforeAll(async () => {
    h = createTestCore();
  });

  it("未登录 → 1001 FORBIDDEN 且零副作用（I13，v1.2-r8 起无会话统一 1001）；匿名 query.list 同码", async () => {
    const r = await call(h.core, "po.create", {
      supplier: "吴淞冶金",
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
    const empty = await call(h.core, "po.create", { supplier: "吴淞冶金", lines: [] });
    expect(empty.body?.code).toBe(ERROR_CODE.PO_LINES_EMPTY);
    const unknown = await call(h.core, "po.create", {
      supplier: "吴淞冶金",
      lines: [{ materialCode: "XX", qty: 1 }],
    });
    expect(unknown.body?.code).toBe(ERROR_CODE.PO_MATERIAL_NOT_FOUND);
    const finished = await call(h.core, "po.create", {
      supplier: "吴淞冶金",
      lines: [{ materialCode: "AA", qty: 1 }],
    });
    expect(finished.body?.code).toBe(ERROR_CODE.PO_MATERIAL_NOT_RAW); // 采购单仅采原料（§3 create 约定）
  });

  it("成功路径：发号 PO-0001 → PO-0002（多行可同采 A+B），draft 价格恒 0", async () => {
    const r1 = await call(h.core, "po.create", {
      supplier: "吴淞冶金",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ code: 0, data: { id: "PO-0001" } });
    const r2 = await call(h.core, "po.create", {
      supplier: "通州建材",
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
      supplier: "华东原料",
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
      supplier: "姑苏化工",
      lines: [{ materialCode: "A", qty: 80 }],
    });
    expect(r2.body?.code).toBe(0);
    const afterUpdate = (readDataDb(h.storage).purchaseOrders as { id: string; status: string; supplier: string; reviewedBy: string | null }[]).find((o) => o.id === "PO-0001");
    expect(afterUpdate?.status).toBe("pending"); // v1.2-r13 回归：编辑后重归待审核（handler 须自行落状态）
    expect(afterUpdate?.supplier).toBe("姑苏化工");
    expect(afterUpdate?.reviewedBy).toBeNull(); // 重归待审核：审核人一并清空（A9 字段契约——此前只清 approvedAt）
  });

  it("po.delete（D22 修订/D25 软删除）：pending 置 deleted 标记且查询不可见；approved → 2008 专用码（不走转移表）", async () => {
    // 现有 PO-0002（前例创建，pending）可软删除：行保留、标记置位
    const r1 = await call(h.core, "po.delete", { id: "PO-0002" });
    expect(r1.body?.code).toBe(0);
    const dbAfterDelete = readDataDb(h.storage).purchaseOrders as { id: string; deleted: boolean }[];
    expect(dbAfterDelete.find((o) => o.id === "PO-0002")?.deleted).toBe(true); // 标记置位、数据保留

    // 接口层恒不返回已删除数据（D25）
    const listed = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect((listed.body?.data as { id: string }[]).some((o) => o.id === "PO-0002")).toBe(false);

    // PO-0001 审核通过 → 已审核后删除被专用码拦截（而非转移表 1002）
    await call(h.core, "po.audit", { id: "PO-0001", pass: true });
    const r2 = await call(h.core, "po.delete", { id: "PO-0001" });
    expect(r2.body?.code).toBe(ERROR_CODE.PO_NOT_DELETABLE); // D22 手动守卫
    expect((readDataDb(h.storage).purchaseOrders as { id: string }[]).some((o) => o.id === "PO-0001")).toBe(true);
  });

  it("软删除数据命令不可达（D25）：deleted 行 audit/receive → 1004 NOT_FOUND（防复活）", async () => {
    // PO-0002 已软删除：audit / receive 均按 NOT_FOUND 拒绝（数据本体保留但不可达）
    const r1 = await call(h.core, "po.audit", { id: "PO-0002", pass: true });
    expect(r1.body?.code).toBe(ERROR_CODE.NOT_FOUND);
    const r2 = await call(h.core, "po.receive", { id: "PO-0002", materialCode: "B", qty: 1 });
    expect(r2.body?.code).toBe(ERROR_CODE.NOT_FOUND);
  });

  it("query.list 排序（D24）：createdAt desc 最近在前；approvedAt 缺失（未审核）恒排最后；非法 field → 1005", async () => {
    // 造数据：PO-0001 审核通过（approvedAt=当前时钟）；推进时钟再造 PO-0003 pending（createdAt 更晚）
    await call(h.core, "po.audit", { id: "PO-0001", pass: true });
    h.clock.advance(60_000);
    await call(h.core, "po.create", { supplier: "昆山精密", lines: [{ materialCode: "A", qty: 5 }] }); // PO-0003 pending

    // approvedAt 升序：pending（无键）排最后
    const asc = await call(h.core, "query.list", { resource: "purchaseOrders", sort: { field: "approvedAt", order: "asc" } });
    const ascRows = asc.body?.data as { id: string; approvedAt: number | null }[];
    expect(ascRows[0]!.id).toBe("PO-0001"); // 唯一有 approvedAt 的在前
    expect(ascRows[ascRows.length - 1]!.approvedAt).toBeNull(); // pending 恒最后

    // 非法 field → 1005
    const bad = await call(h.core, "query.list", { resource: "purchaseOrders", sort: { field: "supplier", order: "asc" } });
    expect(bad.body?.code).toBe(ERROR_CODE.VALIDATION);

    // createdAt desc：PO-0003（最新 create）在前
    const desc = await call(h.core, "query.list", { resource: "purchaseOrders", sort: { field: "createdAt", order: "desc" } });
    const descRows = desc.body?.data as { id: string }[];
    expect(descRows[0]!.id).toBe("PO-0003");
  });

  it("软删除过滤（D25）：deleted 行接口恒不可见（与 D22 用例互补，验证排序/过滤共存）", async () => {
    const listed = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect((listed.body?.data as { id: string; deleted: boolean }[]).every((o) => !o.deleted)).toBe(true);
  });

  it("未知命令 → 1006 UNKNOWN_COMMAND 兜底（防御性，正常不可达）", async () => {
    const r = await call(h.core, "nope.nope", {});
    expect(r.body?.code).toBe(ERROR_CODE.UNKNOWN_COMMAND);
  });

  it("query.list（免权限点需登录态）：已登录可查到采购单；非法资源 → 8005", async () => {
    const r = await call(h.core, "query.list", { resource: "purchaseOrders" });
    expect(r.body?.code).toBe(0);
    expect(r.body?.data).toHaveLength(2); // 顺序依赖：PO-0002 已删（软标记不返回）；PO-0003 为排序用例所建
    const badResource = await call(h.core, "query.list", { resource: "nope" });
    expect(badResource.body?.code).toBe(ERROR_CODE.UNKNOWN_RESOURCE);
  });

  it("users 查询收紧为名字字典（v1.2-r23，D35）：只回 id 与姓名——凭据、手机号都不外泄", async () => {
    const r = await call(h.core, "query.list", { resource: "users" });
    expect(r.body?.code).toBe(0);
    const users = r.body?.data as Record<string, unknown>[];
    expect(users.length).toBeGreaterThan(0);
    for (const user of users) {
      expect(Object.keys(user).sort()).toEqual(["displayName", "id"]);
    }
  });

  it("供应商字典化（2026-12-22）：未知供应商 2009 专用码且零副作用；shipFrom 按字典随单快照；编辑重快照；suppliers 查询资源可查", async () => {
    // 字典资源（免权限点需登录态，同 employees 先例）
    const dict = await call(h.core, "query.list", { resource: "suppliers" });
    expect(dict.body?.code).toBe(0);
    const suppliers = dict.body?.data as { name: string; address: { text: string; lng: number; lat: number } }[];
    expect(suppliers.length).toBeGreaterThanOrEqual(8); // 种子字典 8 家

    // 未知供应商 → 2009，序号不推进（事务性）
    const seqBefore = (readDataDb(h.storage).seq as Record<string, number>).po;
    const unknown = await call(h.core, "po.create", { supplier: "不存在的供应商", lines: [{ materialCode: "A", qty: 1 }] });
    expect(unknown.body?.code).toBe(ERROR_CODE.PO_SUPPLIER_NOT_FOUND);
    expect((readDataDb(h.storage).seq as Record<string, number>).po).toBe(seqBefore);

    // 命中字典 → 坐标由服务端快照落账（客户端不传地址），随单冻结
    const picked = suppliers[0]!;
    const r = await call(h.core, "po.create", { supplier: picked.name, lines: [{ materialCode: "A", qty: 1 }] });
    expect(r.body?.code).toBe(0);
    const createdId = (r.body!.data as { id: string }).id;
    const created = (readDataDb(h.storage).purchaseOrders as { id: string; supplier: string; shipFrom: { text: string; lng: number; lat: number } }[])
      .find((o) => o.id === createdId);
    expect(created?.supplier).toBe(picked.name);
    expect(created?.shipFrom).toEqual(picked.address);

    // 编辑改选他供应商 → 按新字典项重新快照（重归待审核语义不变，D21）
    const other = suppliers[1]!;
    const upd = await call(h.core, "po.update", { id: createdId, supplier: other.name, lines: [{ materialCode: "A", qty: 1 }] });
    expect(upd.body?.code).toBe(0);
    const afterUpdate = (readDataDb(h.storage).purchaseOrders as { id: string; supplier: string; shipFrom: { text: string; lng: number; lat: number } }[])
      .find((o) => o.id === createdId);
    expect(afterUpdate?.supplier).toBe(other.name);
    expect(afterUpdate?.shipFrom).toEqual(other.address);
  });

  it("运货单联动（d9 G4b）：po.audit(pass) 生成 in_transit 运货单；po.receive 结单（GIS 停画）；编辑重审重置进度", async () => {
    // 新建一张 PO 走全流程（seq 顺序依赖：此时已推进至后续号段）
    const r = await call(h.core, "po.create", { supplier: "锡澄电子", lines: [{ materialCode: "A", qty: 5 }] });
    const id = (r.body!.data as { id: string }).id;
    await call(h.core, "po.audit", { id, pass: true });

    const readShipments = () =>
      readDataDb(h.storage).shipments as Array<{
        poId: string;
        status: string;
        progressKm: number;
        departedAt: number;
        route: { points: unknown[]; totalKm: number };
      }>;
    const sh = readShipments().find((x) => x.poId === id)!;
    expect(sh.status).toBe("in_transit"); // 审批通过即发运
    expect(sh.progressKm).toBe(0);
    expect(sh.route.points.length).toBeGreaterThanOrEqual(2); // 路线一次成型（未注入路网 = 直线兜底两点）
    expect(sh.route.totalKm).toBeGreaterThan(0);
    expect(sh.departedAt).toBeGreaterThan(0);

    // 点收货 → 运货单结单（用户裁决：GIS 停止绘制、计时自然跳过，不影响其他系统）
    await call(h.core, "po.receive", { id, materialCode: "A", qty: 5 });
    expect(readShipments().find((x) => x.poId === id)!.status).toBe("completed");
  });
});
