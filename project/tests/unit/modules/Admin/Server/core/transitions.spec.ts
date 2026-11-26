// 转移表白名单烟测（架构文档 §4.3）：与冻结领域文档逐行对齐的 meta-test——
// 文档与代码脱节会直接红。口径：白名单 28 行 + 自动转移 2 条。
import { describe, expect, it } from "vitest";

import { AUTO_TRANSITIONS, TRANSITIONS } from "@/modules/Admin/modules/Server/core/domain/transitions";

describe("transitions 转移表白名单", () => {
  it("总量：白名单 28 行 + 自动转移 2 条（与冻结文档 §3 逐行对应）", () => {
    expect(TRANSITIONS).toHaveLength(28);
    expect(AUTO_TRANSITIONS).toHaveLength(2);
  });

  it("逐实体行数：PO 5 / SO 5 / MO 2 / WO 7 / EQ 4 / ECO 5", () => {
    const count = (entity: string): number => TRANSITIONS.filter((t) => t.entity === entity).length;
    expect(count("po")).toBe(5);
    expect(count("so")).toBe(5);
    expect(count("mo")).toBe(2);
    expect(count("wo")).toBe(7);
    expect(count("eq")).toBe(4);
    expect(count("eco")).toBe(5);
  });

  it("无重复键（entity + from + event + target）", () => {
    const keys = TRANSITIONS.map((t) => `${t.entity}|${t.from.join(",")}|${t.event}|${t.target}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("wo.create 是唯一 from 为空的行（§3 create 约定单列行）", () => {
    const emptyFrom = TRANSITIONS.filter((t) => t.from.length === 0);
    expect(emptyFrom).toEqual([{ entity: "wo", from: [], event: "wo.create", target: "created" }]);
  });

  it("除 create 外 from 非空、target 恒非空", () => {
    for (const t of TRANSITIONS) {
      if (t.event !== "wo.create") expect(t.from.length).toBeGreaterThan(0);
      expect(t.target.length).toBeGreaterThan(0);
    }
  });

  it("终态无出边（I12）：completed/cancelled/rejected 不作为任何规则的 from", () => {
    const fromStatuses = new Set(TRANSITIONS.flatMap((t) => t.from));
    for (const terminal of ["completed", "cancelled", "rejected"]) {
      expect(fromStatuses.has(terminal)).toBe(false);
    }
  });

  it("MO 自动转移：released→in_production（开工触发）、in_production→completed（完工触发）", () => {
    expect(AUTO_TRANSITIONS[0]).toMatchObject({ entity: "mo", from: ["released"], target: "in_production" });
    expect(AUTO_TRANSITIONS[1]).toMatchObject({ entity: "mo", from: ["in_production"], target: "completed" });
    for (const rule of AUTO_TRANSITIONS) {
      expect(rule.triggers).toEqual(expect.arrayContaining(["wo.start", "wo.report", "wo.cancel"]));
    }
  });
});
