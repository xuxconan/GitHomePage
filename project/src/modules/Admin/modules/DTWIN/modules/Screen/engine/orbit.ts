// orbit 解析(d8 二阶段,规则 6 + 字段级继承裁决):配置 → 相机位姿与滑轨限制——
// - 混合坐标:camera_position/target 纯 xyz = 世界坐标;带 node = 该节点局部坐标偏移(x,y,z 缺省 0)转世界坐标;
//   node = "NODE" 保留字 = 当前触发实例(经 ctx.currentNode);其他名字经 ctx.locate 全局定位。
// - 字段级三层缺省(用户裁决:目的 = "不改变相机位置的交互"——只配 distance/angle 时相机不动,只限轨道):
//   前进(进入本层):只看**本层配置**,字段 0 占位或缺失 → 不出现在结果(编排层保持当前值);
//   返回(回到本层):沿配置链(当前层 → … → root)逐字段找第一个真实配置;链根仍无 →
//   distance/angle 用 OrbitControls 构造默认值、position/target 用初始加载相机快照(3-4/3-5 聚焦恢复由此满足)。
// - 0 占位容错(用户裁决:0 是占位等跑起来调,省略才是未配置):distance{0,0}、angle 全 [0,0]、
//   position(0,0,0) 且无 node —— 0 无业务意义,一律视为未配置。
// 纯数据模块:局部→世界换算经 ctx.toWorld 注入(装配层 = node.localToWorld;测试用假函数),可 vitest 裸测。
import type { OrbitConfig, OrbitPosConfig, Range } from "./schema";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ResolvedAngle {
  polar?: Range;
  azimuth?: Range;
}

/** 前进方向的解析结果:字段缺省 = 编排层保持当前值(规则 6 前进口径) */
export interface ResolvedOrbit {
  position?: Vec3;
  target?: Vec3;
  distance?: Range;
  angle?: ResolvedAngle;
}

export interface FullOrbit {
  position: Vec3;
  target: Vec3;
  distance: Range;
  angle: ResolvedAngle;
}

/** OrbitControls 构造默认值(链根仍无配置时的兜底) */
export const ORBIT_CONTROLS_DEFAULTS = {
  distance: { min: 0, max: Infinity } as Range,
  angle: {
    polar: { min: 0, max: Math.PI },
    azimuth: { min: -Infinity, max: Infinity },
  } as ResolvedAngle,
};

/** 解析上下文:NODE 保留字指向 + 名字定位 + 坐标换算 */
export interface OrbitResolveContext {
  /** 当前触发实例("NODE" 的指向);无则为 null */
  currentNode: unknown | null;
  /** 名字 → 场景对象(全局 BFS;未找到返回 null) */
  locate: (name: string) => unknown | null;
  /** 节点局部偏移 → 世界坐标 */
  toWorld: (nodeObj: unknown, offset: Vec3) => Vec3;
}

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const eqVec = (a: Vec3, b: Vec3) => a.x === b.x && a.y === b.y && a.z === b.z;
const isZeroRange = (r: Range | undefined) => r !== undefined && r.min === 0 && r.max === 0;

/** 0 占位判定(无业务意义的 0 只来源是占位) */
function isZeroPos(pos: OrbitPosConfig | undefined): boolean {
  if (!pos || pos.node !== undefined) return false;
  return eqVec({ x: pos.x ?? 0, y: pos.y ?? 0, z: pos.z ?? 0 }, ZERO);
}

function isZeroAngle(angle: ResolvedAngle | undefined): boolean {
  if (!angle) return false;
  const p = angle.polar;
  const a = angle.azimuth;
  return (p === undefined || isZeroRange(p)) && (a === undefined || isZeroRange(a));
}

function locatePosNode(pos: OrbitPosConfig, ctx: OrbitResolveContext): unknown | null {
  if (pos.node === undefined) return null;
  return pos.node === "NODE" ? ctx.currentNode : ctx.locate(pos.node);
}

/** 位置字段解析(单个):0 占位/缺失 → undefined(保持);node 坐标经定位 + toWorld 换算(定位失败按未配置) */
export function resolvePos(pos: OrbitPosConfig | undefined, ctx: OrbitResolveContext): Vec3 | undefined {
  if (!pos || isZeroPos(pos)) return undefined;
  if (pos.node !== undefined) {
    const nodeObj = locatePosNode(pos, ctx);
    if (nodeObj === null || nodeObj === undefined) return undefined;
    return ctx.toWorld(nodeObj, { x: pos.x ?? 0, y: pos.y ?? 0, z: pos.z ?? 0 });
  }
  return { x: pos.x ?? 0, y: pos.y ?? 0, z: pos.z ?? 0 };
}

/** 前进(进入本层):只看本层配置;0 占位或缺失的字段不出现在结果(编排层保持当前值) */
export function resolveOrbitOnEnter(config: OrbitConfig | undefined, ctx: OrbitResolveContext): ResolvedOrbit {
  const out: ResolvedOrbit = {};
  if (!config) return out;
  const position = resolvePos(config.camera_position, ctx);
  if (position) out.position = position;
  const target = resolvePos(config.target, ctx);
  if (target) out.target = target;
  if (!isZeroRange(config.distance)) out.distance = config.distance;
  if (!isZeroAngle(config.angle)) out.angle = config.angle;
  return out;
}

export interface ChainFrameOrbit {
  /** 该层配置组的 orbit(可能整体未配置) */
  orbit?: OrbitConfig;
  /** 该层的代表场景节点(camera_position/target 的 node 名定位基准;进层时的触发实例或组节点) */
  node?: unknown | null;
}

function firstNonZeroDistance(chain: ChainFrameOrbit[]): Range | undefined {
  for (const frame of chain) {
    if (frame.orbit?.distance && !isZeroRange(frame.orbit.distance)) return frame.orbit.distance;
  }
  return undefined;
}

function firstNonZeroAngle(chain: ChainFrameOrbit[]): ResolvedAngle | undefined {
  for (const frame of chain) {
    if (frame.orbit?.angle && !isZeroAngle(frame.orbit.angle)) return frame.orbit.angle;
  }
  return undefined;
}

function firstPos(
  chain: ChainFrameOrbit[],
  key: "camera_position" | "target",
  ctx: OrbitResolveContext,
): Vec3 | undefined {
  for (const frame of chain) {
    const pos = frame.orbit?.[key];
    if (!pos) continue;
    const nodeObj = pos.node === "NODE" ? ctx.currentNode : pos.node === undefined ? frame.node : ctx.locate(pos.node);
    if (nodeObj === null || nodeObj === undefined) continue;
    const resolved = ctx.toWorld(nodeObj, { x: pos.x ?? 0, y: pos.y ?? 0, z: pos.z ?? 0 });
    if (resolved) return resolved;
  }
  return undefined;
}

/**
 * 返回(回到本层):chain = [当前层, 父层, …, root](带各层代表节点)——逐字段沿链找第一个真实配置,
 * 链根仍无 → distance/angle 用 OrbitControls 默认、position/target 用 initial(初始加载相机快照,3-4/3-5 聚焦恢复)。
 */
export function resolveOrbitOnBack(
  chain: ChainFrameOrbit[],
  ctx: OrbitResolveContext,
  initial: { position: Vec3; target: Vec3 },
): FullOrbit {
  const position = firstPos(chain, "camera_position", ctx) ?? initial.position;
  const target = firstPos(chain, "target", ctx) ?? initial.target;
  const distance = firstNonZeroDistance(chain) ?? ORBIT_CONTROLS_DEFAULTS.distance;
  const angle = firstNonZeroAngle(chain) ?? ORBIT_CONTROLS_DEFAULTS.angle;
  return { position, target, distance, angle };
}
