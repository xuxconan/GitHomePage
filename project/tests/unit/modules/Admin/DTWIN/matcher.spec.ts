// 场景匹配器(d8 规则 4/7):通配匹配、配置组节点解析(BFS 多命中)、拾取归属(最深配置组匹配)。
import { describe, expect, it } from "vitest";

import { matchesPattern, resolveGroupNodes, matchHitToGroup } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/matcher";

type N = { name?: string; children?: N[]; parent?: N | null };

function node(name: string, children: N[] = []): N {
  const n: N = { name, children };
  for (const c of children) c.parent = n;
  return n;
}

describe("matchesPattern(规则 4 通配)", () => {
  it("前缀通配:Material* 匹配 MaterialA/MaterialB,不匹配 XMaterial", () => {
    expect(matchesPattern("MaterialA", "Material*")).toBe(true);
    expect(matchesPattern("MaterialB", "Material*")).toBe(true);
    expect(matchesPattern("XMaterialA", "Material*")).toBe(false);
  });

  it("无 * 为精确匹配;* 可中置/多处", () => {
    expect(matchesPattern("EQ-001", "EQ-001")).toBe(true);
    expect(matchesPattern("EQ-002", "EQ-001")).toBe(false);
    expect(matchesPattern("Building_A_WS_1", "*_WS_*")).toBe(true);
    expect(matchesPattern("Building_A", "*_WS_*")).toBe(false);
    expect(matchesPattern("aXbYc", "a*b*c")).toBe(true);
  });

  it("正则元字符按字面处理(不被当作正则语法)", () => {
    expect(matchesPattern("EQ-001", "EQ-001")).toBe(true);
    expect(matchesPattern("EQ-001", "EQ.001")).toBe(false); // . 按字面点而非任意字符
    expect(matchesPattern("a+b", "a+b")).toBe(true);
  });
});

describe("resolveGroupNodes(节点解析)", () => {
  it("BFS 多命中:Material* 收集全部实例;跨层命中(孙级)", () => {
    const mA = node("MaterialA");
    const mB = node("MaterialB");
    const root: N = { name: "scene", children: [node("Factory", [node("Depot", [mA, mB])])] };
    const hits = resolveGroupNodes(root, "Material*");
    expect(hits).toHaveLength(2);
    expect(hits).toContain(mA);
    expect(hits).toContain(mB);
  });

  it("不含 root 自身;无命中返回空", () => {
    const root: N = { name: "scene", children: [] };
    expect(resolveGroupNodes(root, "scene")).toHaveLength(0);
    expect(resolveGroupNodes(root, "X*")).toHaveLength(0);
  });

  it("隐藏节点也收集(可见性由渲染层管,匹配只看名字)", () => {
    const hidden: N = { name: "Equipment0", visible: false } as N;
    const root: N = { name: "scene", children: [hidden] };
    expect(resolveGroupNodes(root, "Equipment*")).toContain(hidden);
  });
});

describe("matchHitToGroup(规则 7 拾取归属)", () => {
  // 场景:scene > Factory > WS(WorkShopGroup) > Inside > EQ(Equipment1) > Pad(命中物)
  const pad = node("Pad");
  const eq = node("Equipment1", [pad]);
  const inside = node("IdWorkShopInside", [eq]);
  const ws = node("WorkShopGroup", [inside]);
  const factory = node("Factory", [ws]);
  const scene: N = { name: "scene", children: [factory] };
  pad.parent = eq;
  eq.parent = inside;
  inside.parent = ws;
  ws.parent = factory;
  factory.parent = scene;

  it("命中物沿父链找最近祖先(最深匹配):点击设备部件归属设备组,而非车间组", () => {
    const wsNodes = new Set<N>([ws]);
    const eqNodes = new Set<N>([eq]);
    const r = matchHitToGroup(pad, [
      { id: "ws", nodes: wsNodes },
      { id: "eq", nodes: eqNodes },
    ]);
    expect(r).toEqual({ id: "eq", node: eq }); // Pad→Equipment1 先命中(离命中物最近)
  });

  it("命中物就是组节点自身也能归属;父链无匹配返回 null", () => {
    const eqNodes = new Set<N>([eq]);
    expect(matchHitToGroup(eq, [{ id: "eq", nodes: eqNodes }])).toEqual({ id: "eq", node: eq });
    expect(matchHitToGroup(pad, [{ id: "x", nodes: new Set<N>([node("Other")]) }])).toBeNull();
  });

  it("同节点命中多组按 groups 声明顺序取首", () => {
    const r = matchHitToGroup(pad, [
      { id: "first", nodes: new Set<N>([eq]) },
      { id: "second", nodes: new Set<N>([eq]) },
    ]);
    expect(r?.id).toBe("first");
  });

  it("组节点集合外的兄弟分支不影响归属", () => {
    const other = node("OtherGroup");
    const r = matchHitToGroup(inside, [{ id: "other", nodes: new Set<N>([other]) }]);
    expect(r).toBeNull();
    void other;
  });
});
