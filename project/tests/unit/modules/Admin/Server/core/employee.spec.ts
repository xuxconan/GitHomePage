// 工号与工作状态（领域 v2.9 / D43）：规则函数、种子生成、user.create 生成、employees 投影、存储版本。
// 规则 = EMP{yyyymmdd(createdAt)}{id 序号 4 位}，随 id 唯一、创建后不可修改、不参与登录。
import { describe, expect, it } from "vitest";

import { employeeNoOf } from "@/modules/Admin/modules/Server/core/domain/employee";
import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { DB_VERSION } from "@/modules/Admin/modules/Server/core/data/storage";
import { call, createTestCore, loginAdmin } from "./harness";

describe("工号规则 employeeNoOf（D43）", () => {
  it("格式 = EMP + 本地年月日 + id 数字部分补零 4 位", () => {
    // 种子时间戳 0 → 本地 1970-01-01（东八区为 08:00 仍同日）
    expect(employeeNoOf(0, "U-001")).toBe("EMP197001010001");
    // 本地日期构造的 Date 三参取本地年月日（不引入时区硬编码）
    const d = new Date(2026, 11, 20, 12, 0, 0); // 月份 0 基：11 = 12 月
    expect(employeeNoOf(d.getTime(), "U-10")).toBe("EMP202612200010");
    // 序号随 id（不按日重计）：同日两个不同 id 工号不同且序号递增
    expect(employeeNoOf(0, "U-9")).toBe("EMP197001010009");
  });
});

describe("种子工号与工作状态（D43/H3b 归雇员主档）", () => {
  it("18 雇员工号按规则顺序生成且全部在岗；账户侧不再携带 employeeNo/workStatus", () => {
    const db = buildSeedDb();
    expect(db.employees.map((e) => e.employeeNo)).toEqual(db.employees.map((e) => employeeNoOf(e.createdAt, e.id)));
    expect(db.employees[0]!.employeeNo).toBe("EMP197001010001");
    expect(db.employees[17]!.employeeNo).toBe("EMP197001010018");
    expect(db.employees.every((e) => e.workStatus === "on_duty")).toBe(true);
    expect(db.users.every((u) => !("employeeNo" in u) && !("workStatus" in u))).toBe(true); // H3b：过渡字段已删
  });
});

describe("运行期生成与查询投影（D43）", () => {
  it("user.create 生成的工号 = 时钟创建日期 + 新 id 序号；accounts 投影携带新字段", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const created = await call(h.core, "user.create", {
      username: "testuser", password: "123456", displayName: "测试员", phone: "18500000099", roleIds: ["role-erp-clerk"],
    });
    expect(created.status).toBe(200);
    expect(created.body?.code).toBe(0);
    const { id } = created.body!.data as { id: string };

    const accounts = await call(h.core, "query.list", { resource: "accounts" });
    expect(accounts.body?.code).toBe(0);
    // H3b：工号/在岗状态归雇员主档（employees 投影按 userId 关联），accounts 账户投影不再携带
    const staff = await call(h.core, "query.list", { resource: "employees" });
    expect(staff.body?.code).toBe(0);
    const empRow = (staff.body!.data as { id: string; userId: string | null; employeeNo: string; workStatus: string }[]).find(
      (r2) => r2.userId === id,
    )!;
    expect(empRow.employeeNo).toBe(employeeNoOf(h.clock.now(), empRow.id)); // 同步行工号 = 建档时钟 + EE 序号
    expect(empRow.workStatus).toBe("on_duty");
    const account = (accounts.body!.data as { id: string }[]).find((r2) => r2.id === id)!;
    expect(account).toBeDefined();
    expect("employeeNo" in account).toBe(false); // 账户投影不再携带过渡字段
  });

  it("employees 投影（H1 切换真实体）每行携带 id/displayName/employeeNo/workStatus；user.create 同步'待分配'雇员行", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const created = await call(h.core, "user.create", {
      username: "testuser", password: "123456", displayName: "测试员", phone: "18500000099", roleIds: ["role-erp-clerk"],
    });
    const { id } = created.body!.data as { id: string };

    const list = await call(h.core, "query.list", { resource: "employees" });
    expect(list.body?.code).toBe(0);
    const rows = list.body!.data as { id: string; displayName: string; employeeNo: string; workStatus: string; userId: string | null }[];
    expect(rows).toHaveLength(19); // 种子 18 雇员（含 7 无账户工人）+ 新建账户同步行
    const row = rows.find((r) => r.id === `EE-${String(19).padStart(4, "0")}`)!; // 同步行 = 最新发号
    expect(row.displayName).toBe("测试员");
    expect(row.employeeNo).toBe(employeeNoOf(h.clock.now(), row.id)); // 工号随雇员 id（EE 序号，与种子口径一致）
    expect(row.workStatus).toBe("on_duty");
    expect(row.userId).toBe(id); // id 关联（用户裁决）
  });
});

describe("存储版本（D43 起）", () => {
  it("DB_VERSION = 12：v9 部门/职位/雇员、v10 User 过渡字段删除、v11 考勤集合、v12 approvalId/employeeAudits 审批流（版本不等即重建种子）", () => {
    expect(DB_VERSION).toBe(12);
  });
});
