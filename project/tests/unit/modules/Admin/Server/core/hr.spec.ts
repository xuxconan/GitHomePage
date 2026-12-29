// HRM 员工域（H1/H2 修订）：emp.create 全字段人工录入——逐项校验矩阵 + 全字段落档 + 权限 +
// W1 原子 + user.create 同步"待分配"行 + 查询面（employees 真实体投影/employee:list 把守/字典资源）。
// 随机生成仅属于种子初始数据（种子静态取位），业务录入不产生任何随机值（H2 用户裁决修订）。
import { describe, expect, it } from "vitest";

import { call, createTestCore, loginAdmin, loginAs, readDataDb, SEED_ACCOUNTS, type TestHarness } from "./harness";
import type { Employee } from "@/modules/Admin/modules/Server/core";

interface DbSnapshot {
  employees: Employee[];
  users: Array<{ id: string }>;
}

const employeesOf = (h: TestHarness): Employee[] => (readDataDb(h.storage) as unknown as DbSnapshot).employees;

/** 全字段合法入参（逐项校验用例在此基础上覆写目标字段） */
const HR_ARGS = {
  name: "测试员工", pinyin: "ceshi", phone: "13900001111", deptId: "DEP-04", positionId: "POS-08",
  address: "庐州市庐阳区工业南路 45 号", age: 30, gender: "male", salary: 6200,
  certificates: ["装配钳工职业资格证"], education: "专科",
  leaderId: "EE-0006", // D11：直属领导（刘洋，在职且已开通账户）
};

describe("emp.create（H1/H2 人事录入，全字段人工填写）", () => {
  it("逐项校验矩阵：姓名/电话/部门/职位/住址/年龄/性别/薪水/证书/学历非法各自专用码，零副作用", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const cases: Array<{ args: Record<string, unknown>; code: number }> = [
      { args: { ...HR_ARGS, name: "" }, code: 1005 }, // 姓名必填
      { args: { ...HR_ARGS, name: "一二三四五六七八九十一二三四五六七八九十①" }, code: 1005 }, // 超 20 字
      { args: { ...HR_ARGS, phone: "12345" }, code: 8003 }, // 手机号格式
      { args: { ...HR_ARGS, deptId: "DEP-99" }, code: 1004 }, // 部门不存在
      { args: { ...HR_ARGS, positionId: "POS-99" }, code: 1004 }, // 职位不存在
      { args: { ...HR_ARGS, positionId: "POS-13" }, code: 1005 }, // 人事管理员职位挂 DEP-08，跨部门
      { args: { ...HR_ARGS, address: "" }, code: 1005 }, // 住址必填
      { args: { ...HR_ARGS, age: 15 }, code: 1005 }, // 年龄下界
      { args: { ...HR_ARGS, age: 66 }, code: 1005 }, // 年龄上界
      { args: { ...HR_ARGS, age: 30.5 }, code: 1005 }, // 须整数
      { args: { ...HR_ARGS, gender: "unknown" }, code: 1005 }, // 性别枚举
      { args: { ...HR_ARGS, salary: 0 }, code: 1005 }, // 薪水须正整数
      { args: { ...HR_ARGS, salary: 8000.5 }, code: 1005 }, // 须整数
      { args: { ...HR_ARGS, certificates: ["电工证", "电工证"] }, code: 1005 }, // 证书去重
      { args: { ...HR_ARGS, certificates: ["一", "二", "三", "四", "五", "六"] }, code: 1005 }, // 上限 5 张
      { args: { ...HR_ARGS, education: "博士" }, code: 1005 }, // 学历枚举
      { args: { ...HR_ARGS, leaderId: "EE-9999" }, code: 8030 }, // 直属领导不存在（D11）
      { args: { ...HR_ARGS, leaderId: "EE-0012" }, code: 8030 }, // 直属领导无账户（工人不可登录审批）
      { args: { ...HR_ARGS, leaderId: 123 }, code: 8030 }, // 直属领导类型非法
      { args: { ...HR_ARGS, pinyin: "" }, code: 1005 }, // D12：拼音必填
      { args: { ...HR_ARGS, pinyin: "ab" }, code: 1005 }, // 拼音过短
      { args: { ...HR_ARGS, pinyin: "zhang san" }, code: 1005 }, // 拼音含空格/非法字符
      { args: { ...HR_ARGS, pinyin: "123456" }, code: 1005 }, // 拼音非字母
    ];
    for (const { args, code } of cases) {
      const r = await call(h.core, "emp.create", args);
      expect(r.body?.code).toBe(code);
    }
    expect(employeesOf(h)).toHaveLength(18); // 全部被拦：种子 18 雇员零新增
  });

  it("全字段人工落档（D10 空壳行→审批通过覆盖）：员工表只建 id+approvalId 空壳；提案在待审批表；通过后入参原样落档", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const r = await call(h.core, "emp.create", HR_ARGS);
    expect(r.body?.code).toBe(0);
    const rows = employeesOf(h);
    expect(rows).toHaveLength(19);
    const shell = rows.at(-1)!;
    expect(shell.id).toBe("EE-0019");
    // D10 用户口径（空壳行）：仅 id + 关联待审批 id，其余字段占位空值——展示时以待审批表数据为准
    expect(shell).toMatchObject({
      name: "", phone: "", deptId: "", positionId: "", age: 0, salary: 0,
      workStatus: "on_duty", approvalId: "EA-0001",
      userId: null, // emp.create 恒建无账户档案
      createdBy: "U-001",
    });
    expect(shell.employeeNo).toMatch(/^EMP\d{12}$/);
    expect(shell.employeeNo.endsWith("0019")).toBe(true); // id 序号对齐
    const audits = (readDataDb(h.storage) as unknown as { employeeAudits: Array<{ op: string; data: Record<string, unknown> | null }> }).employeeAudits;
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ op: "create", data: { name: "测试员工", deptId: "DEP-04" } }); // 提案全量在待审批表

    // 审批通过：提案覆盖员工行（入参原样落档）
    expect((await call(h.core, "emp.audit", { id: "EE-0019", pass: true })).body?.code).toBe(0);
    const row = employeesOf(h).find((e) => e.id === "EE-0019")!;
    expect(row).toMatchObject({
      name: "测试员工",
      pinyin: "ceshi",
      phone: "13900001111",
      photo: "", // 占位字段恒空串
      deptId: "DEP-04",
      positionId: "POS-08",
      address: { text: "庐州市庐阳区工业南路 45 号", lng: 0, lat: 0 }, // 雇员不参与地图动线，坐标置 0
      age: 30,
      gender: "male",
      salary: 6200,
      certificates: ["装配钳工职业资格证"],
      education: "专科",
      userId: null,
      workStatus: "on_duty",
      annualLeaveDays: 10, // D11：每员工初始 10 天年假
      leaderId: "EE-0006", // D11：提案里的直属领导随审批通过落账
      approvalId: null,
      createdBy: "U-001",
    });
    expect(row.employeeNo).toMatch(/^EMP\d{12}$/);
  });

  it("权限：ERP 专员无 emp:create → 1001；人事管理员（U-010）可录入（H1 准入收口验证）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const denied = await call(h.core, "emp.create", HR_ARGS);
    expect(denied.body?.code).toBe(1001); // FORBIDDEN（emp:create 管理类，专员不持有）
    expect(employeesOf(h)).toHaveLength(18);

    h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.hrAdmin); // 人事管理员（H1 种子账户）
    const ok = await call(h.core, "emp.create", HR_ARGS);
    expect(ok.body?.code).toBe(0);
    const audits = (readDataDb(h.storage) as unknown as { employeeAudits: Array<{ op: string; data: { name: string; deptId: string } | null }> }).employeeAudits;
    expect(audits.at(-1)).toMatchObject({ op: "create", data: { name: "测试员工", deptId: "DEP-04" } }); // 提案以待审批表为准
    expect(employeesOf(h).at(-1)).toMatchObject({ id: "EE-0019", approvalId: "EA-0001", createdBy: "U-010" });
  });

  it("W1 原子：emp.create 成功后盘上立即可见空壳员工行 + 待审批单（与命令同盘）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await call(h.core, "emp.create", HR_ARGS);
    const onDisk = readDataDb(h.storage) as unknown as DbSnapshot & { employeeAudits: Array<{ id: string; op: string }> };
    expect(onDisk.employees.filter((e) => e.approvalId === "EA-0001")).toHaveLength(1);
    expect(onDisk.employeeAudits).toHaveLength(1);
    expect(onDisk.employeeAudits[0]).toMatchObject({ id: "EA-0001", op: "create" });
  });

  it("user.create 同步生成'待分配'雇员行（id 关联）：deptId/positionId 空、薪水 0、education 本科", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const before = employeesOf(h).length;
    const r = await call(h.core, "user.create", {
      username: "xinua",
      password: "123456",
      displayName: "新账户",
      phone: "18500000099",
      roleIds: [],
    });
    expect(r.body?.code).toBe(0);
    const rows = employeesOf(h);
    expect(rows).toHaveLength(before + 1);
    const linked = rows.at(-1)!;
    const newUserId = (r.body!.data as { id: string }).id;
    expect(linked.userId).toBe(newUserId);
    expect(linked.deptId).toBe(""); // 待人事分配
    expect(linked.positionId).toBe("");
    expect(linked.salary).toBe(0);
    expect(linked.education).toBe("本科"); // 账户持有者学历下限
    expect(linked.employeeNo).toMatch(/^EMP\d{12}$/);
  });
});

describe("员工查询面（H1）", () => {
  it("employees 真实体投影：全字段 + displayName 兼容（DTWIN 宿舍）；employee:list 把守（人事专员无权限拒绝）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core); // 18 种子雇员 + demo 补通知
    await loginAs(h.core, SEED_ACCOUNTS.hrAssistant);
    const denied = await call(h.core, "query.list", { resource: "employees" });
    expect(denied.body?.code).toBe(1001); // 人事专员无 employee:list（v1 仅 ESS）
    void h;

    const h2 = createTestCore();
    await loginAdmin(h2.core);
    const ok = await call(h2.core, "query.list", { resource: "employees", sort: { field: "createdAt", order: "asc" } });
    expect(ok.body?.code).toBe(0);
    const rows = ok.body!.data as (Employee & { displayName: string })[];
    expect(rows).toHaveLength(18);
    expect(rows.every((e) => typeof e.displayName === "string" && e.displayName === e.name)).toBe(true);
    expect(rows[0]).toMatchObject({ id: "EE-0001", employeeNo: "EMP197001010001", positionId: "POS-01" });
    expect(rows.find((e) => e.userId === "U-011")).toMatchObject({ name: "苏晓", positionId: "POS-14" }); // 人事专员
    expect(rows.filter((e) => e.userId === null)).toHaveLength(7); // 车间工人无账户
  });

  it("departments/positions 登录态可查（录入表单下拉用）：无权限点要求", async () => {
    const h = createTestCore();
    await loginAs(h.core, SEED_ACCOUNTS.hrAssistant); // 基层职能账户亦可查
    const deps = await call(h.core, "query.list", { resource: "departments" });
    expect(deps.body?.code).toBe(0);
    expect(deps.body!.data).toHaveLength(8);
    const pos = await call(h.core, "query.list", { resource: "positions" });
    expect(pos.body?.code).toBe(0);
    expect(pos.body!.data).toHaveLength(14);
  });
});

// ── D10 人事审批流（2026-12-27 用户提案落地）：create/update/dismiss 全走待审批 ──
describe("人事审批流（D10）", () => {
  /** EE-0018 郑小红的编辑提案（seed：age 24 / on_duty / DEP-07·POS-12） */
  const UPDATE_ARGS = {
    id: "EE-0018", name: "郑小红", pinyin: "zhengxiaohong", phone: "13600002007", deptId: "DEP-07", positionId: "POS-12",
    address: "庐州市庐阳区工业南路 45 号", age: 25, gender: "female", salary: 6600,
    certificates: [], education: "本科", leaderId: "EE-0001", // D11/D12：直属领导须为直属上级部门非基层职位员工（DEP-07 上级 DEP-01 厂长）
  };

  it("create 即待审批：员工表空壳行 + 查询投影以提案数据展示（pendingOp=create）；通过才落档，驳回真删除", async () => {
    const h = createTestCore();
    await loginAdmin(h.core); // admin 通配：录入与审批皆可（守卫与身份解耦的用例另起）
    await call(h.core, "emp.create", HR_ARGS);
    expect(employeesOf(h)).toHaveLength(19); // 员工表空壳行即刻落库（仅 id + approvalId）
    const shell = employeesOf(h).find((e) => e.id === "EE-0019")!;
    expect(shell).toMatchObject({ name: "", deptId: "", approvalId: "EA-0001" });
    let rows = (await call(h.core, "query.list", { resource: "employees" })).body!.data as Array<Employee & { displayName: string; pendingOp: string | null }>;
    expect(rows).toHaveLength(19);
    const pending = rows.find((e) => e.id === "EE-0019")!;
    // 显示时候显示待审批表的数据（投影用提案覆盖空壳行）；pendingOp=create 供 DTWIN 等消费方过滤
    expect(pending).toMatchObject({ pendingOp: "create", name: "测试员工", displayName: "测试员工", deptId: "DEP-04", age: 30 });
    const audits = (readDataDb(h.storage) as unknown as { employeeAudits: Array<{ op: string }> }).employeeAudits;
    expect(audits).toHaveLength(1);
    expect(audits[0]!.op).toBe("create");

    const ok = await call(h.core, "emp.audit", { id: "EE-0019", pass: true });
    expect(ok.body?.code).toBe(0);
    rows = (await call(h.core, "query.list", { resource: "employees" })).body!.data as Array<Employee & { displayName: string; pendingOp: string | null }>;
    expect(rows).toHaveLength(19);
    expect(rows.find((e) => e.id === "EE-0019")).toMatchObject({ name: "测试员工", pendingOp: null, approvalId: null });
    const hired = employeesOf(h).find((e) => e.id === "EE-0019")!;
    expect(hired).toMatchObject({ name: "测试员工", workStatus: "on_duty", approvalId: null, createdBy: "U-001" });
    expect((readDataDb(h.storage) as unknown as { employeeAudits: unknown[] }).employeeAudits).toHaveLength(0);

    // 驳回分支：再建一人并驳回 → 真删除（用户口径）
    await call(h.core, "emp.create", { ...HR_ARGS, phone: "13900002222" });
    const rej = await call(h.core, "emp.audit", { id: "EE-0020", pass: false });
    expect(rej.body?.code).toBe(0);
    expect(employeesOf(h).find((e) => e.id === "EE-0020")).toBeUndefined();
    expect(employeesOf(h)).toHaveLength(19);
  });

  it("直属领导（D11）：emp.update 校验 leaderId（须在职且已开通账户员工，非本人）；非法零副作用", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    expect((await call(h.core, "emp.update", { ...UPDATE_ARGS, leaderId: "EE-0018" })).body?.code).toBe(8030); // 本人
    expect((await call(h.core, "emp.update", { ...UPDATE_ARGS, leaderId: "EE-0012" })).body?.code).toBe(8030); // 工人无账户
    expect((await call(h.core, "emp.update", { ...UPDATE_ARGS, leaderId: "EE-9999" })).body?.code).toBe(8030); // 不存在
    expect(employeesOf(h).find((e) => e.id === "EE-0018")?.approvalId).toBeNull(); // 失败零副作用（未挂待审批）
    expect((await call(h.core, "emp.update", UPDATE_ARGS)).body?.code).toBe(0); // 合法提案
    expect(employeesOf(h).find((e) => e.id === "EE-0018")?.approvalId).toBe("EA-0001");
  });

  it("职责分离（决议 #2）：业务经理无人事操作权、人事管理员无审批权（不可自批）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.opsManager);
    expect((await call(h.core, "emp.update", UPDATE_ARGS)).body?.code).toBe(1001); // 无 emp:edit
    expect((await call(h.core, "emp.dismiss", { id: "EE-0012" })).body?.code).toBe(1001); // 无 emp:dismiss
    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.hrAdmin);
    expect((await call(h.core, "emp.audit", { id: "EE-0001", pass: true })).body?.code).toBe(1001); // 无 emp:audit
  });

  it("守卫：待审批互斥 8025 / 无待审批 8026 / 已离职只读 8027 / pass 非布尔 1005", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await call(h.core, "emp.update", UPDATE_ARGS); // EE-0018 挂起
    expect((await call(h.core, "emp.update", { ...UPDATE_ARGS, salary: 7000 })).body?.code).toBe(8025);
    expect((await call(h.core, "emp.dismiss", { id: "EE-0018" })).body?.code).toBe(8025);
    expect((await call(h.core, "emp.audit", { id: "EE-0001", pass: true })).body?.code).toBe(8026);
    expect((await call(h.core, "emp.audit", { id: "EE-0018", pass: "yes" })).body?.code).toBe(1005);
    await call(h.core, "emp.audit", { id: "EE-0018", pass: true }); // 应用（含直属领导提案）
    await call(h.core, "emp.dismiss", { id: "EE-0018" });
    await call(h.core, "emp.audit", { id: "EE-0018", pass: true }); // 辞退成立 → resigned
    expect((await call(h.core, "emp.update", UPDATE_ARGS)).body?.code).toBe(8027); // 归档只读
    expect((await call(h.core, "emp.dismiss", { id: "EE-0018" })).body?.code).toBe(8027);
  });

  it("提案驳回 = 还原（员工行原值未动）；辞退通过 = 已离职归档（假删除：查询仍返回）+ 结果通知提交人", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.hrAdmin);
    await call(h.core, "emp.update", UPDATE_ARGS); // EE-0018 编辑提案
    await call(h.core, "emp.dismiss", { id: "EE-0012" }); // 冯建军（车间工人）辞退提案
    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.opsManager);
    const rej = await call(h.core, "emp.audit", { id: "EE-0018", pass: false });
    expect(rej.body?.code).toBe(0);
    expect(employeesOf(h).find((e) => e.id === "EE-0018")).toMatchObject({
      age: 24, workStatus: "on_duty", approvalId: null, // 原值未动（待审批期数据就在行上，无需快照还原）
    });
    const ok = await call(h.core, "emp.audit", { id: "EE-0012", pass: true });
    expect(ok.body?.code).toBe(0);
    expect(employeesOf(h).find((e) => e.id === "EE-0012")).toMatchObject({ workStatus: "resigned", approvalId: null });
    const rows = (await call(h.core, "query.list", { resource: "employees" })).body!.data as Employee[];
    expect(rows.find((e) => e.id === "EE-0012")).toBeDefined(); // 假删除：档案列表仍返回（状态筛选呈现，DTWIN 过滤随 S7）

    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.hrAdmin); // 提交人（U-010）收审批结果通知
    const notifs = (await call(h.core, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(notifs.some((n) => n.title.includes("冯建军 辞退审批通过"))).toBe(true);
  });

  it("编辑提案应用：待审批期查询显示编辑前值 + pendingOp 徽标字段；通过才应用并通知提交人", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.hrAdmin);
    await call(h.core, "emp.update", UPDATE_ARGS);
    const rows = (await call(h.core, "query.list", { resource: "employees" })).body!.data as Array<Employee & { pendingOp: string | null }>;
    const row = rows.find((e) => e.id === "EE-0018")!;
    expect(row.pendingOp).toBe("update"); // 徽标字段
    expect(row).toMatchObject({ age: 24, workStatus: "on_duty" }); // 编辑前原值（DTWIN 视角）
    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.opsManager);
    expect((await call(h.core, "emp.audit", { id: "EE-0018", pass: true })).body?.code).toBe(0);
    expect(employeesOf(h).find((e) => e.id === "EE-0018")).toMatchObject({ age: 25, workStatus: "on_duty", leaderId: "EE-0001", approvalId: null });
    await h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.hrAdmin);
    const notifs = (await call(h.core, "query.list", { resource: "notifications" })).body!.data as Array<{ title: string }>;
    expect(notifs.some((n) => n.title.includes("郑小红 档案编辑审批通过"))).toBe(true);
  });
});

describe("D12 修订：直属领导必选/候选范围/环路 + 档案主数据同步 + 离职停用账户", () => {
  it("非厂长必须选直属领导；候选限同部门或直属上级部门 rank>=2 在职有账户员工；厂长可空", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    expect((await call(h.core, "emp.create", { ...HR_ARGS, leaderId: null })).body?.code).toBe(8030);
    expect((await call(h.core, "emp.create", { ...HR_ARGS, leaderId: "EE-0003" })).body?.code).toBe(8030); // 采购部（非本部门/上级）
    expect((await call(h.core, "emp.create", { ...HR_ARGS, leaderId: "EE-0012" })).body?.code).toBe(8030); // 无账户工人
    expect((await call(h.core, "emp.create", { ...HR_ARGS, leaderId: "EE-0001" })).body?.code).toBe(0); // 直属上级 DEP-01 厂长
    expect((await call(h.core, "emp.create", {
      ...HR_ARGS, name: "测试二", pinyin: "ceshier", phone: "13900002222", leaderId: "EE-0006",
    })).body?.code).toBe(0); // 同部门主任
    expect((await call(h.core, "emp.create", {
      ...HR_ARGS, name: "新厂长", pinyin: "xinchangzhang", phone: "13900003333",
      deptId: "DEP-01", positionId: "POS-01", leaderId: null,
    })).body?.code).toBe(0); // 厂长 rank4 可空
  });

  it("编辑拦截直属领导环路：孙七不能选择自己的下级张三", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const upd = await call(h.core, "emp.update", {
      id: "EE-0003", name: "孙七", pinyin: "sunqi", phone: "18500000002", deptId: "DEP-03", positionId: "POS-03",
      address: "上海市宝山区铁力路 58 号", age: 41, gender: "male", salary: 15200,
      certificates: ["注册安全工程师证书"], education: "本科", leaderId: "EE-0007",
    });
    expect(upd.body?.code).toBe(8030); // 张三 leaderId=孙七 → 成环
    expect(employeesOf(h).find((e) => e.id === "EE-0003")?.approvalId).toBeNull();
  });

  it("编辑通过后同步关联账户姓名/手机号；用户名/密码/角色不变", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const before = (readDataDb(h.storage) as unknown as { users: Array<Record<string, unknown>> }).users.find((u) => u.id === "U-007")!;
    expect((await call(h.core, "emp.update", {
      id: "EE-0007", name: "张三丰", pinyin: "zhangsanfeng", phone: "13900007777", deptId: "DEP-03", positionId: "POS-04",
      address: "无锡市新吴区长江路 21 号", age: 33, gender: "male", salary: 9900,
      certificates: [], education: "本科", leaderId: "EE-0003",
    })).body?.code).toBe(0);
    expect((await call(h.core, "emp.audit", { id: "EE-0007", pass: true })).body?.code).toBe(0);
    const after = (readDataDb(h.storage) as unknown as { users: Array<Record<string, unknown>> }).users.find((u) => u.id === "U-007")!;
    expect(after).toMatchObject({
      displayName: "张三丰", phone: "13900007777",
      username: before.username, passwordHash: before.passwordHash, passwordCipher: before.passwordCipher, roleIds: before.roleIds,
    });
    expect(employeesOf(h).find((e) => e.id === "EE-0007")).toMatchObject({ name: "张三丰", phone: "13900007777", pinyin: "zhangsanfeng" });
  });

  it("辞退通过停用普通关联账户（清 userId）；超管账户永不停用", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await call(h.core, "emp.dismiss", { id: "EE-0007" });
    expect((await call(h.core, "emp.audit", { id: "EE-0007", pass: true })).body?.code).toBe(0);
    let db = readDataDb(h.storage) as unknown as { users: Array<Record<string, unknown>>; employees: Employee[] };
    expect(db.users.find((u) => u.id === "U-007")?.deleted).toBe(true);
    expect(db.employees.find((e) => e.id === "EE-0007")).toMatchObject({ workStatus: "resigned", userId: null });
    await call(h.core, "emp.dismiss", { id: "EE-0001" });
    expect((await call(h.core, "emp.audit", { id: "EE-0001", pass: true })).body?.code).toBe(0);
    db = readDataDb(h.storage) as unknown as { users: Array<Record<string, unknown>>; employees: Employee[] };
    expect(db.users.find((u) => u.id === "U-001")?.deleted).toBe(false);
    expect(db.employees.find((e) => e.id === "EE-0001")).toMatchObject({ workStatus: "resigned", userId: "U-001" });
  });
});
