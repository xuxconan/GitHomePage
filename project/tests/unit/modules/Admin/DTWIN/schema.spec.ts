// 配置 schema v2 解析(d8 二阶段):// 键深度剥离、新 schema(通配 node_name/orbit 混合坐标/callbacks 九键/prefab_map)、
// 区间归一化([min,max]→{min,max})、结构校验坏结构收集不抛出。用例形态对齐 assets/setting/factory.json 实际配置。
import { describe, expect, it } from "vitest";

import { parseSetting } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/schema";

/** 与 assets/setting/factory.json 同形态的最小完整配置 */
const SETTING = {
  "// 配置说明：": { "// 1、": "注释键深度剥离,包括嵌套的", "// 配置组": { children: ["// 不该出现"] } },
  init_func: 'loadPrefab("Factory", null, PREFAB_MAP)',
  prefab_map: { Factory: "factory.json", Equipment: "equipment.json" },
  orbit: {
    camera_position: { x: 0, y: 0, z: 0 },
    target: { x: 0, y: 0, z: 0 },
    distance: { min: 0, max: 0 },
    angle: { polar: [0, 0], azimuth: [0, 0] },
  },
  callbacks: { enter: 'translucent("Factory")' },
  children: [
    {
      node_name: "WorkShopGroup",
      orbit: {
        camera_position: { x: 10, y: 10, z: 10, node: "WorkShopGroup" },
        target: { node: "WorkShopGroup" },
        distance: { min: 0, max: 0 },
        angle: { polar: [0, 0], azimuth: [0, 0] },
      },
      callbacks: {
        enter: 'showTree("IdWorkShopInside")|translucent("Factory", 0.5)&translucent("IdWorkShopInside")',
        dive_from: 'loadEquipments("IdEquipmentList", "IdWorkShopIndoor", PREFAB_MAP)',
        back_to: 'hideTree("IdWorkShopInside")',
        hover_in: 'highlight(NODE, "rgb(0,100,100)")|showLabel("车间", MOUSE_POS)',
        hover_out: "highlight(NODE)",
      },
      children: [
        {
          node_name: "Equipment*",
          orbit: {
            camera_position: { x: 10, y: 10, z: 10, node: "NODE" },
            target: { node: "NODE" },
          },
          callbacks: {
            enter: 'translucent("Factory", 0.5)&translucent(NODE)',
            click: "showEquipmentInfo(MOUSE_POS, NODE)",
          },
        },
      ],
    },
  ],
};

describe("parseSetting(schema v2)", () => {
  it("完整配置解析:剥离注释键、orbit/callbacks/children/通配 node_name 全部就位", () => {
    const r = parseSetting(SETTING);
    expect(r.ok).toBe(true);
    if (!r.ok) { console.error(r.errors); return; }
    const s = r.setting;
    expect(s.init_func).toContain("loadPrefab");
    expect(s.prefab_map?.Factory).toBe("factory.json");
    expect(s.callbacks?.enter).toContain("translucent");
    // // 注释键深度剥离:顶层与嵌套均不进入配置
    expect(("// 配置说明：" in (s as object))).toBe(false);
    // 车间组
    const ws = s.children?.[0];
    expect(ws?.node_name).toBe("WorkShopGroup");
    // camera_position 的 node+xyz 混合坐标原样保留(世界换算是运行期 orbit.ts 职责)
    expect(ws?.orbit?.camera_position).toEqual({ x: 10, y: 10, z: 10, node: "WorkShopGroup" });
    expect(ws?.callbacks?.dive_from).toContain("loadEquipments");
    // 设备组(下一层,通配)
    const eq = ws?.children?.[0];
    expect(eq?.node_name).toBe("Equipment*");
    expect(eq?.orbit?.target).toEqual({ node: "NODE" });
    expect(eq?.callbacks?.click).toContain("NODE");
  });

  it("区间归一化:angle 的 [min,max] 数组解析为 {min,max}(未归一化会让滑轨取 .min 得 undefined)", () => {
    const r = parseSetting(SETTING);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.setting.orbit?.angle?.polar).toEqual({ min: 0, max: 0 });
    expect(r.setting.children?.[0]?.orbit?.angle?.azimuth).toEqual({ min: 0, max: 0 });
    // distance 对象形态原样
    expect(r.setting.children?.[0]?.orbit?.distance).toEqual({ min: 0, max: 0 });
  });

  it("全缺省配置组(仅 node_name)合法——缺省继承是运行期语义,schema 不拦", () => {
    const r = parseSetting({ children: [{ node_name: "X" }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.setting.children?.[0]?.node_name).toBe("X");
    expect(r.setting.children?.[0]?.orbit).toBeUndefined();
  });

  it("结构校验:callbacks 未知时机/callbacks 非字符串/orbit 坏结构/children 非数组逐项报错且带路径", () => {
    const r = parseSetting({
      children: [
        {
          node_name: "A",
          orbit: { camera_position: { x: "x" }, distance: { min: 0 } },
          callbacks: { hover_mid: "f()", click: 42 },
          children: "not-array",
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes("children[0].orbit"))).toBe(true);
    expect(r.errors.some((e) => e.includes("callbacks.hover_mid"))).toBe(true);
    expect(r.errors.some((e) => e.includes("callbacks.click"))).toBe(true);
    expect(r.errors.some((e) => e.includes("children[0].children"))).toBe(true);
  });

  it("node_name 空字符串非法;root 非 object 整体失效", () => {
    expect(parseSetting({ children: [{ node_name: "  " }] }).ok).toBe(false);
    expect(parseSetting("nope").ok).toBe(false);
  });
});
