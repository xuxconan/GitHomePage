// HRM 员工域（H1）：emp.create 全量守卫（校验/随机生成规则/权限/W1 原子）+ user.create 同步
// "待分配"雇员行 + 查询面（employees 真实体投影/employee:list 把守/departments/positions 登录态）。
import { describe, expect, it } from "vitest";

import { call, createTestCore, loginAdmin, loginAs, readDataDb, SEED_ACCOUNTS, type TestHarness } from "./harness";
import {
  ADMIN_CERT_POOL,
  DIRECTOR_CERT_POOL,
  OPERATOR_CERT_POOL,
  QUALITY_CERT_POOL,
} from "@/modules/Admin/modules/Server/core/domain/employee";
import type { Employee } from "@/modules/Admin/modules/Server/core";

interface DbSnapshot {
  employees: Employee[];
  users: Array<{ id: string }>;
  suppliers: ReadonlyArray<{ address: { text: string } }>;
}

const employeesOf = (h: TestHarness): Employee[] => (readDataDb(h.storage) as unknown as DbSnapshot).employees;
const suppliersOf = (h: TestHarness): DbSnapshot["suppliers"] => (readDataDb(h.storage) as unknown as DbSnapshot).suppliers;

const HR_ARGS = { name: "测试员工", phone: "13900001111", deptId: "DEP-04", positionId: "POS-08" };

describe("emp.create（H1 人事录入）", () => {
  it("参数校验：姓名缺失 1005 / 电话格式 8003 / 部门不存在 1004 / 职位不存在 1004 / 职位跨部门 1005", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const cases: Array<{ args: Record<string, unknown>; code: number }> = [
      { args: { ...HR_ARGS, name: "" }, code: 1005 },
      { args: { ...HR_ARGS, phone: "12345" }, code: 8003 },
      { args: { ...HR_ARGS, deptId: "DEP-99" }, code: 1004 },
      { args: { ...HR_ARGS, positionId: "POS-99" }, code: 1004 },
      { args: { ...HR_ARGS, positionId: "POS-13" }, code: 1005 }, // 人事管理员职位挂在 DEP-08，跨部门
    ];
    for (const { args, code } of cases) {
      const r = await call(h.core, "emp.create", args);
      expect(r.body?.code).toBe(code);
    }
    expect(employeesOf(h)).toHaveLength(18); // 种子 18 雇员；零新增
  });

  it("权限：ERP 专员无 emp:create → 1001；人事管理员（U-010）可录入（H1 准入收口验证）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await loginAs(h.core, SEED_ACCOUNTS.erpClerk);
    const denied = await call(h.core, "emp.create", HR_ARGS);
    expect(denied.body?.code).toBe(1001); // FORBIDDEN（emp:create 管理类，专员不持有）
    expect(employeesOf(h)).toHaveLength(18); // 种子 18 雇员；零新增

    h.clock.advance(61_000);
    await loginAs(h.core, SEED_ACCOUNTS.hrAdmin); // 人事管理员（H1 种子账户）
    const ok = await call(h.core, "emp.create", HR_ARGS);
    expect(ok.body?.code).toBe(0);
    expect(employeesOf(h).at(-1)).toMatchObject({ name: "测试员工", deptId: "DEP-04", createdBy: "U-010" });
  });

  it("随机生成规则（操作工）：年龄 18~50 / 薪水在 rank1 基准带 / 学历专科|本科 / 证书 ⊆ 操作池且 ≤1 张 / 地址出自世界观池 / userId null", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    for (let i = 0; i < 12; i += 1) {
      const r = await call(h.core, "emp.create", { ...HR_ARGS, name: `操作工${i}` });
      expect(r.body?.code).toBe(0);
    }
    const rows = employeesOf(h).filter((e) => e.name.startsWith("操作工"));
    expect(rows).toHaveLength(12);
    for (const e of rows) {
      expect(e.age).toBeGreaterThanOrEqual(18);
      expect(e.age).toBeLessThanOrEqual(50);
      expect(["male", "female"]).toContain(e.gender);
      expect(e.salary).toBeGreaterThanOrEqual(5500); // rank1 基准带
      expect(e.salary).toBeLessThanOrEqual(7500);
      expect(["专科", "本科"]).toContain(e.education);
      expect(e.certificates.length).toBeLessThanOrEqual(1);
      for (const c of e.certificates) expect(OPERATOR_CERT_POOL).toContain(c);
      expect(suppliersOf(h).some((s) => s.address.text === e.address.text)).toBe(true);
      expect(e.userId).toBeNull(); // emp.create 恒建无账户档案
      expect(e.employeeNo).toMatch(/^EMP\d{12}$/);
      expect(e.employeeNo.endsWith(e.id.slice(3))).toBe(true); // id 序号对齐
    }
  });

  it("档位差异：质检员必有证书 ∈ 质检池；管理档学历本科|硕士、薪水 rank3 带、证书 ∈ 管理池（60%）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await call(h.core, "emp.create", { name: "质检员甲", phone: "13900002222", deptId: "DEP-06", positionId: "POS-11" });
    await call(h.core, "emp.create", { name: "管理员甲", phone: "13900002223", deptId: "DEP-03", positionId: "POS-03" });
    const rows = employeesOf(h);
    const qc = rows.find((e) => e.name === "质检员甲")!;
    const admin = rows.find((e) => e.name === "管理员甲")!;
    expect(qc.certificates).toHaveLength(1); // 质检必有其一
    expect(QUALITY_CERT_POOL).toContain(qc.certificates[0]);
    expect(["本科", "硕士"]).toContain(admin.education); // 主任以上起码本科
    expect(admin.salary).toBeGreaterThanOrEqual(13000);
    expect(admin.salary).toBeLessThanOrEqual(18000);
    if (admin.certificates.length > 0) expect(ADMIN_CERT_POOL).toContain(admin.certificates[0]);
    void DIRECTOR_CERT_POOL;
  });

  it("主任档证书 ∈ 主任池（60% 概率规则，12 次采样覆盖有/无两分支）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    for (let i = 0; i < 12; i += 1) {
      await call(h.core, "emp.create", { name: `主任${i}`, phone: String(13900003000 + i), deptId: "DEP-03", positionId: "POS-04" });
    }
    const rows = employeesOf(h).filter((e) => e.name.startsWith("主任"));
    expect(rows.some((e) => e.certificates.length === 1)).toBe(true);
    expect(rows.some((e) => e.certificates.length === 0)).toBe(true);
    for (const e of rows) for (const c of e.certificates) expect(DIRECTOR_CERT_POOL).toContain(c);
  });

  it("W1 原子：emp.create 成功后盘上立即可见雇员行（与命令同盘）", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    await call(h.core, "emp.create", HR_ARGS);
    const onDisk = (readDataDb(h.storage) as unknown as DbSnapshot).employees;
    expect(onDisk.filter((e) => e.name === "测试员工")).toHaveLength(1);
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
    const newUserId = (r.body!.data as { id: string }).id;
    const rows = employeesOf(h);
    expect(rows).toHaveLength(before + 1);
    const linked = rows.at(-1)!;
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
    const rows = ok.body!.data as (Employee & { displayName: string })[]; // displayName = 真实体切换的 DTWIN 兼容字段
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
