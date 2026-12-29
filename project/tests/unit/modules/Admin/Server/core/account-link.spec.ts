// D12 账号-员工联动（2026-12-28）：入职审批自动建号（拼音用户名+冲突追加序号+密码常量）/
// 职位未关联角色 → 领导链查找（跳过无账号/无 SYS 权限领导，兜底超管）+ 待办 + 通知/
// accountLinkRequests self-scope 投影 / user.create(employeeId) 关联并移除待办 / 员工手机号占用校验。
import { describe, expect, it } from "vitest";

import type { AccountLinkRequest, Employee, User } from "@/modules/Admin/modules/Server/core";
import { callAs, createTestCore, loginAs, readDataDb, SEED_ACCOUNTS, type TestHarness } from "./harness";

const snapshot = (h: TestHarness): {
  employees: Employee[];
  users: User[];
  accountLinkRequests: AccountLinkRequest[];
  notifications: Array<{ title: string; recipientId: string }>;
} => readDataDb(h.storage) as unknown as never;

const employeeOf = (h: TestHarness, id: string): Employee | undefined => snapshot(h).employees.find((e) => e.id === id);
const userByUsername = (h: TestHarness, username: string): User | undefined =>
  snapshot(h).users.find((u) => u.username === username);

const baseArgs = {
  address: "庐州市庐阳区工业南路 45 号",
  age: 30,
  gender: "male",
  salary: 6200,
  certificates: [] as string[],
  education: "专科",
};

describe("入职自动建号（职位已关联角色，D12）", () => {
  it("拼音用户名 + 冲突追加序号（seed 已有 zhangsan）：建号、角色、手机号、默认密码 123456 可登录", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    // 采购主任 POS-04 ↔ role-erp-clerk（已关联）；姓名拼音 zhangsan 与种子账户 zhangsan 冲突 → zhangsan2
    const r1 = await callAs(h.core, admin, "emp.create", {
      ...baseArgs, name: "张三丰", pinyin: "zhangsan", phone: "13900001111",
      deptId: "DEP-03", positionId: "POS-04", leaderId: "EE-0003",
    });
    expect(r1.body?.code).toBe(0);
    const audit = await callAs(h.core, admin, "emp.audit", { id: "EE-0019", pass: true });
    expect(audit.body?.code).toBe(0);
    expect(audit.body!.data).toMatchObject({ autoAccount: { userId: "U-012", username: "zhangsan2" } });

    const user = userByUsername(h, "zhangsan2")!;
    expect(user).toMatchObject({
      id: "U-012",
      displayName: "张三丰",
      phone: "13900001111",
      roleIds: ["role-erp-clerk"],
      deleted: false,
    });
    expect(employeeOf(h, "EE-0019")).toMatchObject({ userId: "U-012", pinyin: "zhangsan" });
    expect(snapshot(h).accountLinkRequests).toEqual([]);

    // 默认密码 123456 可登录
    const newToken = await loginAs(h.core, { username: "zhangsan2", password: "123456", phone: "13900001111" });
    expect(newToken).toBeTruthy();

    // 第二个同名拼音员工 → zhangsan3
    await callAs(h.core, admin, "emp.create", {
      ...baseArgs, name: "张三丰二号", pinyin: "zhangsan", phone: "13900002222",
      deptId: "DEP-03", positionId: "POS-04", leaderId: "EE-0003",
    });
    const audit2 = await callAs(h.core, admin, "emp.audit", { id: "EE-0020", pass: true });
    expect(audit2.body!.data).toMatchObject({ autoAccount: { userId: "U-013", username: "zhangsan3" } });
  });

  it("无冲突拼音直接作为用户名；角色名随职位关联", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    await callAs(h.core, admin, "emp.create", {
      ...baseArgs, name: "新员工", pinyin: "xinren", phone: "13900004444",
      deptId: "DEP-03", positionId: "POS-03", leaderId: "EE-0003", // 采购管理员 POS-03 ↔ role-erp-admin
    });
    const audit = await callAs(h.core, admin, "emp.audit", { id: "EE-0019", pass: true });
    expect(audit.body!.data).toMatchObject({ autoAccount: { username: "xinren" } });
    expect(userByUsername(h, "xinren")?.roleIds).toEqual(["role-erp-admin"]);
  });
});

describe("职位未关联角色 → 领导链查找 + 待办 + 通知（D12）", () => {
  it("跳过无 SYS 权限领导（刘洋→周八命中）；写待办/发通知；待办 self-scope 投影；user.create(employeeId) 关联并移除待办", async () => {
    const h = createTestCore();
    const hr = await loginAs(h.core, SEED_ACCOUNTS.hrAdmin); // U-010 人事管理员（提交人）
    const ops = await loginAs(h.core, SEED_ACCOUNTS.opsManager); // U-002 业务经理（审 emp:audit）
    const zhou = await loginAs(h.core, SEED_ACCOUNTS.mesAdmin); // U-004 周八（刘洋的上级，持 SYS 权限）
    const liu = await loginAs(h.core, SEED_ACCOUNTS.workshopSupervisor); // U-006 刘洋（直属领导但无 SYS 权限）
    const sun = await loginAs(h.core, SEED_ACCOUNTS.erpAdmin); // U-003 孙七（无关领导）

    // 一线操作工 POS-08 未关联角色；直属领导 EE-0006 刘洋（无 SYS 权限）→ 向上命中 EE-0004 周八（U-004）
    const created = await callAs(h.core, hr, "emp.create", {
      ...baseArgs, name: "新工人", pinyin: "xinren", phone: "13900003333",
      deptId: "DEP-04", positionId: "POS-08", leaderId: "EE-0006",
    });
    expect(created.body?.code).toBe(0);
    const audit = await callAs(h.core, ops, "emp.audit", { id: "EE-0019", pass: true });
    expect(audit.body?.code).toBe(0);
    expect(audit.body!.data).toMatchObject({ needAccountLink: { leaderUserId: "U-004", employeeId: "EE-0019" } });
    expect(employeeOf(h, "EE-0019")?.userId).toBeNull();
    expect(snapshot(h).accountLinkRequests).toEqual([
      expect.objectContaining({ id: "AL-0001", leaderUserId: "U-004", employeeId: "EE-0019" }),
    ]);

    // 通知：提交人（HR）收到入职审批通过；周八收到待建角色/账号通知；刘洋（无权限跳过）不收
    const notifsOf = async (token: string): Promise<Array<{ title: string }>> =>
      (await callAs(h.core, token, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect((await notifsOf(hr)).some((n) => n.title.includes("新工人 入职审批通过"))).toBe(true);
    const zhouNotifs = await notifsOf(zhou);
    expect(zhouNotifs.some((n) => n.title.includes("尚未关联角色") && n.title.includes("一线操作工"))).toBe(true);
    expect((await notifsOf(liu)).some((n) => n.title.includes("尚未关联角色"))).toBe(false);

    // 待办 self-scope：周八可见（投影含员工/职位/部门信息）；孙七不可见
    const listOf = async (token: string) => (await callAs(h.core, token, "query.list", { resource: "accountLinkRequests" })).body!.data as Array<Record<string, unknown>>;
    expect(await listOf(zhou)).toEqual([expect.objectContaining({
      id: "AL-0001", employeeId: "EE-0019", employeeName: "新工人", phone: "13900003333",
      positionName: "一线操作工", deptName: "制造部",
    })]);
    expect(await listOf(sun)).toEqual([]);

    // 非待办归属领导尝试关联 → 8042
    const denied = await callAs(h.core, sun, "user.create", {
      username: "opworker", password: "123456", displayName: "新工人", phone: "13900003333",
      roleIds: ["role-erp-clerk"], employeeId: "EE-0019",
    });
    expect(denied.body?.code).toBe(8042);

    // 周八（待办归属领导）创建账户并关联员工：回写 userId、移除待办、不新增待分配行
    const beforeCount = snapshot(h).employees.length;
    const linked = await callAs(h.core, zhou, "user.create", {
      username: "xinren", password: "123456", displayName: "新工人", phone: "13900003333",
      roleIds: ["role-mes-operator"], employeeId: "EE-0019",
    });
    expect(linked.body).toMatchObject({ code: 0, data: { id: "U-012" } });
    expect(employeeOf(h, "EE-0019")?.userId).toBe("U-012");
    expect(snapshot(h).employees).toHaveLength(beforeCount); // 未生成待分配雇员行
    expect(snapshot(h).accountLinkRequests).toEqual([]); // 关联成功移除待办

    // 已关联员工再次关联 → 8042
    const again = await callAs(h.core, zhou, "user.create", {
      username: "other", password: "123456", displayName: "其他", phone: "13900005555",
      roleIds: ["role-mes-operator"], employeeId: "EE-0019",
    });
    expect(again.body?.code).toBe(8042);
  });

  it("领导链上无 SYS 管理员 → 继续向上命中超管（兜底）；无效 employeeId → 8042", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    // DEP-08 新建未关联角色职位；何敏（人事管理员，无 SYS 建号权限）→ 其上级 EE-0001 超管命中（兜底）
    const pos = await callAs(h.core, admin, "pos.create", { name: "实习岗", deptId: "DEP-08", rank: 1 });
    expect(pos.body?.code).toBe(0);
    await callAs(h.core, admin, "emp.create", {
      ...baseArgs, name: "新实习生", pinyin: "xinshixi", phone: "13900006666",
      deptId: "DEP-08", positionId: "POS-15", leaderId: "EE-0010",
    });
    const audit = await callAs(h.core, admin, "emp.audit", { id: "EE-0019", pass: true });
    expect(audit.body!.data).toMatchObject({ needAccountLink: { leaderUserId: "U-001", employeeId: "EE-0019" } });
    expect(snapshot(h).accountLinkRequests[0]).toMatchObject({ leaderUserId: "U-001" });

    // 无待办/不存在员工 → 8042
    const bad = await callAs(h.core, admin, "user.create", {
      username: "ghostemp", password: "123456", displayName: "幽灵", phone: "13900007777",
      roleIds: [], employeeId: "EE-0099",
    });
    expect(bad.body?.code).toBe(8042);
  });
});

describe("新厂长入职不自动建号 + 不可新建超管账号（D12 修订）", () => {
  it("超管档职位（POS-01 厂长）入职审批通过：不自动建号、不写待办、不发建号通知；user.create 不可分配超管角色", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const created = await callAs(h.core, admin, "emp.create", {
      ...baseArgs, name: "新厂长", pinyin: "xinchangzhang", phone: "13900009999",
      deptId: "DEP-01", positionId: "POS-01", leaderId: null,
    });
    expect(created.body?.code).toBe(0);
    const audit = await callAs(h.core, admin, "emp.audit", { id: "EE-0019", pass: true });
    expect(audit.body?.code).toBe(0);
    const data = audit.body!.data as Record<string, unknown>;
    expect(data.autoAccount).toBeUndefined();
    expect(data.needAccountLink).toBeUndefined();
    expect(employeeOf(h, "EE-0019")).toMatchObject({ userId: null, positionId: "POS-01" });
    expect(snapshot(h).users).toHaveLength(11); // 未新增账户
    expect(snapshot(h).accountLinkRequests).toEqual([]); // 不写待办
    expect(snapshot(h).notifications.filter((n) => n.title.includes("尚未关联角色"))).toEqual([]);

    // 不可新建超管账号：user.create 带 role-superadmin → 8043
    const createSuper = await callAs(h.core, admin, "user.create", {
      username: "super2", password: "123456", displayName: "二号超管", phone: "13900008888",
      roleIds: ["role-superadmin"],
    });
    expect(createSuper.body?.code).toBe(8043);
    expect(snapshot(h).users).toHaveLength(11);
  });
});

describe("员工手机号占用前置校验（D12）", () => {
  it("emp.create / emp.update 手机号与未删除账户冲突 → 8008 零副作用", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const dup = await callAs(h.core, admin, "emp.create", {
      ...baseArgs, name: "撞号员工", pinyin: "zhuanghao", phone: "18500000000", // admin 账户手机号
      deptId: "DEP-03", positionId: "POS-04", leaderId: "EE-0003",
    });
    expect(dup.body?.code).toBe(8008); // USER_PHONE_TAKEN
    expect(snapshot(h).employees).toHaveLength(18);

    const upd = await callAs(h.core, admin, "emp.update", {
      id: "EE-0018", name: "郑小红", pinyin: "zhengxiaohong", phone: "18500000000",
      deptId: "DEP-07", positionId: "POS-12", address: "庐州市庐阳区工业南路 45 号",
      age: 25, gender: "female", salary: 6600, certificates: [], education: "本科", leaderId: "EE-0001",
    });
    expect(upd.body?.code).toBe(8008);
    expect(employeeOf(h, "EE-0018")?.approvalId).toBeNull();
  });
});

describe("D12 修订：user.delete 清理与待办改派", () => {
  it("删除领导账户：清理关联员工 userId、待审批请假单失效并通知、名下待办改派兜底超管", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    // 张三 pending 请假（直属领导 EE-0003 孙七 / U-003）
    expect((await callAs(h.core, zhang, "leave.apply", {
      type: "事假", startDate: "2026-12-28", startHalf: "am", days: 1, reason: "办事", useAnnualFirst: false,
    })).body?.code).toBe(0);
    // 新员工挂在孙七名下（新职位 DEP-03 未关联角色）→ accountLinkRequests 归属 U-003
    expect((await callAs(h.core, admin, "pos.create", { name: "采购助理", deptId: "DEP-03", rank: 1 })).body?.code).toBe(0);
    await callAs(h.core, admin, "emp.create", {
      ...baseArgs, name: "采购助理", pinyin: "caigouzhuli", phone: "13900006666",
      deptId: "DEP-03", positionId: "POS-15", leaderId: "EE-0003",
    });
    expect((await callAs(h.core, admin, "emp.audit", { id: "EE-0019", pass: true })).body?.code).toBe(0);
    expect(snapshot(h).accountLinkRequests[0]).toMatchObject({ leaderUserId: "U-003", employeeId: "EE-0019" });

    const del = await callAs(h.core, admin, "user.delete", { id: "U-003" });
    expect(del.body?.code).toBe(0);
    expect(employeeOf(h, "EE-0003")?.userId).toBeNull(); // 关联员工清理
    expect(snapshot(h).accountLinkRequests[0]).toMatchObject({ leaderUserId: "U-001" }); // 待办改派超管
    expect((snapshot(h) as unknown as { leaveRequests: Array<{ status: string }> }).leaveRequests[0]!.status).toBe("invalidated");
    const notifs = (await callAs(h.core, zhang, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(notifs.some((n) => n.title.includes("直属领导账户已停用"))).toBe(true);
    // 已失效账户员工不可再作为直属领导/审批人
    expect((await callAs(h.core, zhang, "leave.apply", {
      type: "事假", startDate: "2027-01-04", startHalf: "am", days: 1, reason: "再请", useAnnualFirst: false,
    })).body?.code).toBe(8030);
  });

  it("user.create(employeeId) 以员工档案为主：表单改过的姓名/手机号被员工档案覆盖", async () => {
    const h = createTestCore();
    const hr = await loginAs(h.core, SEED_ACCOUNTS.hrAdmin);
    const ops = await loginAs(h.core, SEED_ACCOUNTS.opsManager);
    const zhou = await loginAs(h.core, SEED_ACCOUNTS.mesAdmin);
    await callAs(h.core, hr, "emp.create", {
      ...baseArgs, name: "新工人", pinyin: "xinren", phone: "13900003333",
      deptId: "DEP-04", positionId: "POS-08", leaderId: "EE-0006",
    });
    await callAs(h.core, ops, "emp.audit", { id: "EE-0019", pass: true });
    const linkRes = await callAs(h.core, zhou, "user.create", {
      username: "xinren", password: "123456", displayName: "被改姓名", phone: "13900008888",
      roleIds: ["role-mes-operator"], employeeId: "EE-0019",
    });
    expect(linkRes.body).toMatchObject({ code: 0, data: { id: "U-012" } });
    const user = snapshot(h).users.find((u) => u.id === "U-012")!;
    expect(user).toMatchObject({ displayName: "新工人", phone: "13900003333", roleIds: ["role-mes-operator"] });
    expect(employeeOf(h, "EE-0019")?.userId).toBe("U-012");
  });
});
