// orbit 解析(d8 规则 6 + 字段级继承裁决):混合坐标换算(经 ctx.toWorld 注入)、0 占位容错、前进/返回两方向缺省、NODE 保留字。
import { describe, expect, it } from "vitest";

import { ORBIT_CONTROLS_DEFAULTS, resolveOrbitOnBack, resolveOrbitOnEnter, resolvePos } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/orbit";
import type { OrbitResolveContext } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/orbit";
import type { OrbitConfig, OrbitPosConfig } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/schema";

/** 假 toWorld:nodeObj = {origin:{x,y,z}},结果 = origin + offset(验证偏移与对象绑定) */
const toWorld = (nodeObj: unknown, offset: { x: number; y: number; z: number }) => {
  const o = (nodeObj as { origin?: { x: number; y: number; z: number } })?.origin ?? { x: 0, y: 0, z: 0 };
  return { x: o.x + offset.x, y: o.y + offset.y, z: o.z + offset.z };
};

const nodeObj = { origin: { x: -35, y: 0, z: -10 } }; // 例如 Building_A 的世界位置
const ctx: OrbitResolveContext = {
  currentNode: nodeObj,
  locate: (name: string) => (name === "WorkShopGroup" ? nodeObj : null),
  toWorld,
};

describe("resolvePos(位置字段)", () => {
  it("纯 xyz = 世界坐标直接使用", () => {
    const pos: OrbitPosConfig = { x: 55, y: 40, z: 55 };
    expect(resolvePos(pos, ctx)).toEqual({ x: 55, y: 40, z: 55 });
  });

  it("node + xyz = 节点局部偏移转世界(经 ctx.toWorld 注入)", () => {
    const pos: OrbitPosConfig = { x: 10, y: 10, z: 10, node: "WorkShopGroup" };
    expect(resolvePos(pos, ctx)).toEqual({ x: -25, y: 10, z: 0 });
  });

  it("只配 node = 节点原点(偏移缺省 0,0,0)", () => {
    const pos: OrbitPosConfig = { node: "WorkShopGroup" };
    expect(resolvePos(pos, ctx)).toEqual({ x: -35, y: 0, z: -10 });
  });

  it("NODE 保留字 = 当前触发实例", () => {
    const pos: OrbitPosConfig = { x: 1, y: 1, z: 1, node: "NODE" };
    expect(resolvePos(pos, ctx)).toEqual({ x: -34, y: 1, z: -9 });
  });

  it("0 占位(x,y,z 全 0 且无 node)→ undefined(保持当前)", () => {
    expect(resolvePos({ x: 0, y: 0, z: 0 }, ctx)).toBeUndefined();
    expect(resolvePos({ node: "WorkShopGroup" }, { ...ctx, locate: () => null })).toBeUndefined(); // 节点未定位到也按未配置
  });

  it("缺失 → undefined", () => {
    expect(resolvePos(undefined, ctx)).toBeUndefined();
  });
});

describe("resolveOrbitOnEnter(前进:只看本层,0 占位/缺失不出现)", () => {
  it("车间配置(0 占位 distance/angle):只产出 position/target,distance/angle 保持当前", () => {
    const config: OrbitConfig = {
      camera_position: { x: 10, y: 10, z: 10, node: "WorkShopGroup" },
      target: { node: "WorkShopGroup" },
      distance: { min: 0, max: 0 },
      angle: { polar: { min: 0, max: 0 }, azimuth: { min: 0, max: 0 } }, // parseSetting 归一化后的形态
    };
    const r = resolveOrbitOnEnter(config, ctx);
    expect(r.position).toEqual({ x: -25, y: 10, z: 0 });
    expect(r.target).toEqual({ x: -35, y: 0, z: -10 });
    expect(r.distance).toBeUndefined(); // 0 占位 → 编排层保持当前限制
    expect(r.angle).toBeUndefined();
  });

  it("全 0 占位 root:整组不产出(相机保持加载位姿)", () => {
    const r = resolveOrbitOnEnter({
      camera_position: { x: 0, y: 0, z: 0 },
      target: { x: 0, y: 0, z: 0 },
      distance: { min: 0, max: 0 },
      angle: { polar: { min: 0, max: 0 }, azimuth: { min: 0, max: 0 } },
    }, ctx);
    expect(r).toEqual({});
  });

  it("真实 distance/angle 正常产出;部分配置只产出部分字段", () => {
    const r = resolveOrbitOnEnter({ distance: { min: 5, max: 60 } }, ctx);
    expect(r).toEqual({ distance: { min: 5, max: 60 } });
  });
});

describe("resolveOrbitOnBack(返回:沿链继承 → 默认)", () => {
  const initial = { position: { x: 55, y: 40, z: 55 }, target: { x: 0, y: 3, z: 0 } };

  it("3-4 返回车间:车间层有 camera_position/target → 聚焦车间;distance/angle 沿链无配置 → OrbitControls 默认", () => {
    const workshopOrbit: OrbitConfig = {
      camera_position: { x: 10, y: 10, z: 10, node: "WorkShopGroup" },
      target: { node: "WorkShopGroup" },
    };
    const r = resolveOrbitOnBack([{ orbit: workshopOrbit, node: nodeObj }], ctx, initial);
    expect(r.position).toEqual({ x: -25, y: 10, z: 0 });
    expect(r.distance).toEqual(ORBIT_CONTROLS_DEFAULTS.distance);
    expect(r.angle).toEqual(ORBIT_CONTROLS_DEFAULTS.angle);
  });

  it("3-5 返回工厂:链上全无配置 → position/target = 初始相机快照(聚焦工厂)", () => {
    const r = resolveOrbitOnBack([{}, {}], ctx, initial);
    expect(r.position).toEqual(initial.position);
    expect(r.target).toEqual(initial.target);
    expect(r.distance).toEqual(ORBIT_CONTROLS_DEFAULTS.distance);
  });

  it("沿链继承:当前层缺、上层有 → 用上层值;逐字段独立", () => {
    const parent: OrbitConfig = { distance: { min: 8, max: 70 } };
    const current: OrbitConfig = { target: { x: 0, y: 3, z: 0 } };
    const r = resolveOrbitOnBack([{ orbit: current, node: null }, { orbit: parent, node: null }], ctx, initial);
    expect(r.distance).toEqual({ min: 8, max: 70 }); // 从上层继承
    expect(r.target).toEqual({ x: 0, y: 3, z: 0 }); // 本层自有
    expect(r.position).toEqual(initial.position); // 链上全无 → 快照
  });

  it("0 占位在链中视为没有(跳过后继续沿链找)", () => {
    const current: OrbitConfig = { distance: { min: 0, max: 0 } };
    const parent: OrbitConfig = { distance: { min: 10, max: 40 } };
    const r = resolveOrbitOnBack([{ orbit: current }, { orbit: parent }], ctx, initial);
    expect(r.distance).toEqual({ min: 10, max: 40 });
  });

  it("pos.node 定位失败按未配置(跳过该帧,不静默修正)", () => {
    const r = resolveOrbitOnBack(
      [{ orbit: { target: { node: "NotExisted" } }, node: nodeObj }],
      { ...ctx, locate: () => null },
      initial,
    );
    expect(r.target).toEqual(initial.target);
  });
});
