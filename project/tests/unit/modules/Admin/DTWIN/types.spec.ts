// parseConfig 结构校验(d8 §3):只验形状不解析表达式;坏结构收集 errors 不抛出——大屏装载零中断。
import { describe, expect, it } from "vitest";

import { parseConfig } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/types";

const VALID_ROOT = {
  focus: { x: 0, y: 3, z: 0 },
  camera: {
    position: { x: 55, y: 40, z: 55 },
    distance: { min: 25, max: 150 },
    angle: { polar: { min: 0.15, max: 1.45 }, azimuth: { min: -3.14, max: 3.14 } },
  },
  init_func: "loadFactory()",
  children: [
    {
      name: "Building_A",
      hover_callback: 'consoleLog("hover")',
      click_callback: 'consoleLog("enter")|refresh()',
      binding: null,
      children: [{ name: "Floor_1", children: [] }],
    },
  ],
};

describe("parseConfig(d8 关注梯度配置校验)", () => {
  it("合法配置(root 无 name + 回调 + 嵌套 children)解析通过", () => {
    const r = parseConfig(VALID_ROOT);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.children?.[0]?.name).toBe("Building_A");
  });

  it("全缺省节点(仅 name)合法——缺省推导规则在运行期生效,结构层不拦", () => {
    const r = parseConfig({ children: [{ name: "X" }] });
    expect(r.ok).toBe(true);
  });

  it("数组区间归一化:[min,max] 解析后转为 {min,max}(否则滑轨取 .min 得 undefined → NaN 污染相机)", () => {
    const r = parseConfig({
      camera: { distance: { min: 25, max: 150 }, angle: { polar: [0.15, 1.45], azimuth: [-3.14, 3.14] } },
      children: [{ name: "A", camera: { angle: { polar: [0.2, 1.4] } } }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.camera?.angle?.polar).toEqual({ min: 0.15, max: 1.45 });
    expect(r.config.camera?.angle?.azimuth).toEqual({ min: -3.14, max: 3.14 });
    expect(r.config.children?.[0]?.camera?.angle?.polar).toEqual({ min: 0.2, max: 1.4 });
    // distance 对象形态原样保留
    expect(r.config.camera?.distance).toEqual({ min: 25, max: 150 });
  });

  it("根不是对象 → 整体失效", () => {
    const r = parseConfig(null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain("root");
  });

  it("focus 缺字段 / camera 结构坏 / children 非数组逐项报错且带路径", () => {
    const r = parseConfig({
      focus: { x: 0, y: 0 },
      camera: { distance: { min: "a", max: 1 } },
      children: "not-array",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.some((e) => e.includes("root.focus"))).toBe(true);
      expect(r.errors.some((e) => e.includes("root.camera"))).toBe(true);
      expect(r.errors.some((e) => e.includes("root.children"))).toBe(true);
    }
  });

  it("嵌套子节点坏结构报错路径含索引", () => {
    const r = parseConfig({ children: [{ name: "A", children: [{ name: 123 }] }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.includes("root.children[0].children[0].name"))).toBe(true);
  });

  it("回调字段必须字符串或 null;binding 须为 {resource,id}", () => {
    const r = parseConfig({
      children: [
        { name: "A", init_func: 42 },
        { name: "B", binding: { resource: 1, id: "EQ-001" } },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.some((e) => e.includes("init_func"))).toBe(true);
      expect(r.errors.some((e) => e.includes("binding"))).toBe(true);
    }
  });
});
