// 权限烟测（架构文档 §4.1/领域文档 §2.11）：映射全覆盖双保险、通配/缺权、数据范围取宽、会话快照。
import { describe, expect, it } from "vitest";

import type { CommandType } from "@/modules/Admin/modules/Server/core/dtos";
import {
  buildSessionUser,
  COMMAND_PERMISSION,
  hasPermission,
  PERMISSIONS,
  widestDataScope,
} from "@/modules/Admin/modules/Server/core/domain/permissions";
import type { SessionUser } from "@/modules/Admin/modules/Server/core/domain/types";

const ALL_COMMANDS: CommandType[] = [
  "po.create", "po.update", "po.audit", "po.delete", "po.receive", "po.archive",
  "so.create", "so.update", "so.audit", "so.delete", "so.ship", "so.archive",
  "mo.create", "mo.update", "mo.audit", "mo.delete", "mo.release", "mo.cancel", "mo.archive",
  "wo.create", "wo.pick", "wo.start", "wo.report", "wo.cancel",
  "eco.create", "eco.submit", "eco.approve", "eco.reject", "eco.release", "eco.cancel",
  "eq.maintain", "eq.resume",
  "sys.reset",
];

describe("permissions 权限映射", () => {
  it("COMMAND_PERMISSION 与 CommandType 双向一致（零遗漏的类型化落地）", () => {
    const keys = Object.keys(COMMAND_PERMISSION);
    expect(keys).toHaveLength(ALL_COMMANDS.length);
    for (const cmd of ALL_COMMANDS) expect(keys).toContain(cmd);
  });

  it("每个映射的权限点都在 PERMISSIONS 主清单中", () => {
    for (const p of Object.values(COMMAND_PERMISSION)) expect(PERMISSIONS).toContain(p);
  });

  it('["*"] 通配恒通过；缺权拒绝；无用户拒绝（I13）', () => {
    const superUser: SessionUser = {
      id: "U-001", username: "admin", displayName: "超级管理员", roleIds: ["role-superadmin"],
      permissions: ["*"], dataScope: "all",
    };
    const lowUser: SessionUser = { ...superUser, id: "U-002", permissions: ["po:create"] };
    expect(hasPermission(superUser, "sys:reset")).toBe(true);
    expect(hasPermission(lowUser, "po:create")).toBe(true);
    expect(hasPermission(lowUser, "so:ship")).toBe(false);
    expect(hasPermission(null, "po:create")).toBe(false);
  });

  it("数据权限取最宽：all > department > own", () => {
    expect(widestDataScope(["own", "department"])).toBe("department");
    expect(widestDataScope(["department", "all"])).toBe("all");
    expect(widestDataScope(["own"])).toBe("own");
    expect(widestDataScope([])).toBe("own");
  });

  it("会话快照：权限取并集、数据范围取最宽（登录时固化）", () => {
    const session = buildSessionUser(
      {
        id: "U-002", username: "clerk", passwordHash: "x",
        phone: "13000000000", displayName: "专员", roleIds: ["a", "b"],
      },
      [
        { id: "a", name: "A", permissions: ["po:create"], dataScope: "own" },
        { id: "b", name: "B", permissions: ["so:ship", "po:audit"], dataScope: "department" },
      ],
    );
    expect([...session.permissions].sort()).toEqual(["po:audit", "po:create", "so:ship"]);
    expect(session.dataScope).toBe("department");
  });
});
