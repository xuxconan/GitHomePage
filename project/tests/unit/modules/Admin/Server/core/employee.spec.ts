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

describe("种子工号与工作状态（D43）", () => {
  it("9 账户工号按规则顺序生成（EMP197001010001~0009）且全部在岗", () => {
    const db = buildSeedDb();
    expect(db.users.map((u) => u.employeeNo)).toEqual(db.users.map((u) => employeeNoOf(u.createdAt, u.id)));
    expect(db.users[0]!.employeeNo).toBe("EMP197001010001");
    expect(db.users[8]!.employeeNo).toBe("EMP197001010009");
    expect(db.users.every((u) => u.workStatus === "on_duty")).toBe(true);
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
    const account = (accounts.body!.data as { id: string; employeeNo: string; workStatus: string }[]).find((r) => r.id === id)!;
    expect(account.employeeNo).toBe(employeeNoOf(h.clock.now(), id)); // 创建即落工号（时钟未被推进前后的口径一致）
    expect(account.workStatus).toBe("on_duty");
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
    expect(row.employeeNo).toBe(employeeNoOf(h.clock.now(), id)); // 与 User.employeeNo 双写同值（方案 B 过渡）
    expect(row.workStatus).toBe("on_duty");
    expect(row.userId).toBe(id); // id 关联（用户裁决）
  });
});

describe("存储版本（D43 起）", () => {
  it("DB_VERSION = 9：v5 suppliers 字典、v6 shipments、v7 operationLogs、v8 notifications、v9 部门/职位/雇员进入持久化形状（版本不等即重建种子）", () => {
    expect(DB_VERSION).toBe(9);
  });
});
