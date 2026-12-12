// 关注梯度(d8 §5):名单解析(BFS+缺省位姿)、三态可见性(active/ghost/hidden)、三态应用。
// jsdom 下 THREE 对象(_mesh/material/矩阵)均可裸用,无需 WebGL 上下文。
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import * as THREE from "three";

import { computeVisibility, applyVisibility, derivePose, resolveEntries } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/focus";
import type { StackFrame, FocusEntry } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/focus";
import type { CameraPose } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/camera-rig";
import type { TwinNodeConfig } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/types";

// ── 测试场景:scene > Factory > A(-35)/B/C;A > Shell > Body, F1 > Slab + WS_1/WS_2, F2 ──
function mesh(name: string): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x888888, transparent: true, opacity: 1 }));
  m.name = name;
  return m;
}
function group(name: string, children: THREE.Object3D[] = [], pos?: [number, number, number]): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  for (const c of children) g.add(c);
  if (pos) g.position.set(...pos);
  return g;
}
function buildScene(): { scene: THREE.Scene; objects: Record<string, THREE.Object3D> } {
  const ws1 = group("Building_A_WS_1", [mesh("Cabin_1")]);
  const ws2 = group("Building_A_WS_2", [mesh("Cabin_2")]);
  const f1 = group("Building_A_F1", [mesh("Slab_1"), ws1, ws2]);
  const f2 = group("Building_A_F2", [mesh("Slab_2")]);
  const shellA = group("Building_A_Shell", [mesh("Body_A")]);
  const bA = group("Building_A", [shellA, f1, f2], [-35, 0, -10]);
  const bB = group("Building_B", [], [0, 0, -10]);
  const bC = group("Building_C", [], [35, 0, -10]);
  const factory = group("Factory", [bA, bB, bC, mesh("Factory_Road")]);
  const scene = new THREE.Scene();
  scene.name = "root-scene";
  scene.add(factory);
  return { scene, objects: { scene, factory, bA, bB, bC, f1, f2, shellA, ws1, ws2 } };
}

const ROOT_CFG: TwinNodeConfig = {
  children: [
    { name: "Building_A", camera: { angle: { polar: { min: 0.2, max: 1.4 } } }, children: [
      { name: "Building_A_F1", children: [
        { name: "Building_A_WS_1", children: [] },
        { name: "Building_A_WS_2", children: [] },
      ] },
      { name: "Building_A_F2", children: [] },
    ] },
    { name: "Building_B", children: [] },
    { name: "Building_C", children: [] },
  ],
};
const PARENT_POSE: CameraPose = { target: new THREE.Vector3(0, 0, 0), position: new THREE.Vector3(55, 40, 55), distance: { min: 25, max: 150 } };

/** 构建关注栈:逐帧真实 resolveEntries(与运行路径一致) */
function buildStack(scene: THREE.Scene): StackFrame[] {
  const rootFrame: StackFrame = { config: ROOT_CFG, object: scene, pose: PARENT_POSE, entries: [] };
  rootFrame.entries = resolveEntries(rootFrame);
  return [rootFrame];
}
function frameOf(stack: StackFrame[], entry: FocusEntry): StackFrame {
  const frame: StackFrame = { config: entry.config, object: entry.object, pose: entry.pose, entries: [] };
  frame.entries = resolveEntries(frame);
  stack.push(frame);
  return frame;
}

describe("resolveEntries(d8 §3.3)", () => {
  let errSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errSpy.mockRestore();
  });

  it("BFS 命中 + 未命中失效并输出错误(决议 3)", () => {
    const { scene } = buildScene();
    const frame: StackFrame = {
      config: { children: [{ name: "Building_B" }, { name: "No_Such" }] },
      object: scene, pose: PARENT_POSE, entries: [],
    };
    const entries = resolveEntries(frame);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.object.name).toBe("Building_B");
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("No_Such"));
  });

  it("位姿推导:显式 focus 局部坐标换算世界;缺省 distance/angle 继承父位姿", () => {
    const { scene, objects } = buildScene();
    scene.updateMatrixWorld(true);
    const frame: StackFrame = {
      config: { children: [{ name: "Building_A", focus: { x: 0, y: 4, z: 0 } }] },
      object: scene, pose: PARENT_POSE, entries: [],
    };
    const [entry] = resolveEntries(frame);
    expect(entry!.pose.target.x).toBeCloseTo(-35); // A 局部 (0,4,0) + 世界偏移 (-35,0,-10)
    expect(entry!.pose.target.y).toBeCloseTo(4);
    expect(entry!.pose.target.z).toBeCloseTo(-10);
    expect(entry!.pose.distance).toEqual(PARENT_POSE.distance); // 继承
    expect(entry!.pose.angle).toEqual(PARENT_POSE.angle); // 继承
    // 缺省 position:自动退距(偏离 focus)
    expect(entry!.pose.position.distanceTo(entry!.pose.target)).toBeGreaterThan(2);
    void objects;
  });

  it("显式 camera 覆盖继承(自身局部系换算世界)", () => {
    const { scene } = buildScene();
    scene.updateMatrixWorld(true);
    const frame: StackFrame = {
      config: { children: [{ name: "Building_A", focus: { x: 0, y: 0, z: 0 }, camera: { position: { x: 0, y: 20, z: 24 }, distance: { min: 5, max: 60 } } }] },
      object: scene, pose: PARENT_POSE, entries: [],
    };
    const [entry] = resolveEntries(frame);
    expect(entry!.pose.position.x).toBeCloseTo(-35); // A 自身系 (0,20,24) + A 世界偏移 (-35,0,-10)
    expect(entry!.pose.position.y).toBeCloseTo(20);
    expect(entry!.pose.position.z).toBeCloseTo(14);
    expect(entry!.pose.distance).toEqual({ min: 5, max: 60 });
    expect(entry!.pose.angle).toEqual(PARENT_POSE.angle);
  });
});

describe("computeVisibility(d8 §5.2 三态)", () => {
  it("root 态:建筑 active(壳随行),楼层以下 hidden,道路默认正常,无 ghost", () => {
    const { scene, objects } = buildScene();
    scene.updateMatrixWorld(true);
    const stack = buildStack(scene);
    const sets = computeVisibility(stack);
    expect(sets.normal.has(objects.bA!)).toBe(true);
    expect(sets.normal.has(objects.shellA!)).toBe(true);
    // 道路不在任何名单(root 态不兜底)→ 无态即默认正常显示
    const road = objects.factory!.children[3]!;
    expect(sets.ghost.has(road)).toBe(false);
    expect(sets.hidden.has(road)).toBe(false);
    expect(sets.hidden.has(objects.f1!)).toBe(true);
    expect(sets.hidden.has(objects.f2!)).toBe(true);
    expect(sets.hidden.has(objects.ws1!)).toBe(true); // 楼层子树传播
    expect(sets.ghost.size).toBe(0);
  });

  it("进入 A:壳与兄弟建筑 ghost,楼层 active,车间 hidden,道路兜底 ghost", () => {
    const { scene, objects } = buildScene();
    scene.updateMatrixWorld(true);
    const stack = buildStack(scene);
    const entryA = stack[0]!.entries.find((e) => e.config.name === "Building_A")!;
    frameOf(stack, entryA);
    const sets = computeVisibility(stack);
    // ghost:被下钻的关注对象 + 壳 + 兄弟 + 道路(全场兜底)
    expect(sets.ghost.has(objects.bA!)).toBe(true);
    expect(sets.ghost.has(objects.shellA!)).toBe(true);
    expect(sets.ghost.has(objects.bB!)).toBe(true);
    expect(sets.ghost.has(objects.bC!)).toBe(true);
    expect(sets.ghost.has(objects.factory!.children[3]!)).toBe(true);
    // normal:楼层(栈顶展开集)+ 楼板(结构外观随行)+ 容器链
    expect(sets.normal.has(objects.f1!)).toBe(true);
    expect(sets.normal.has(objects.f2!)).toBe(true);
    expect(sets.normal.has(objects.f1!.children[0]!)).toBe(true); // Slab
    expect(sets.normal.has(objects.factory!)).toBe(true);
    // hidden:车间(下下级)
    expect(sets.hidden.has(objects.ws1!)).toBe(true);
    expect(sets.hidden.has(objects.ws2!)).toBe(true);
  });

  it("进入 A > F1:车间 active,楼板与注视壳 ghost(除下级外都半透明),无 hidden", () => {
    const { scene, objects } = buildScene();
    scene.updateMatrixWorld(true);
    const stack = buildStack(scene);
    const entryA = stack[0]!.entries.find((e) => e.config.name === "Building_A")!;
    const frameA = frameOf(stack, entryA);
    const entryF1 = frameA.entries.find((e) => e.config.name === "Building_A_F1")!;
    frameOf(stack, entryF1);
    const sets = computeVisibility(stack);
    // normal:车间(栈顶展开集)
    expect(sets.normal.has(objects.ws1!)).toBe(true);
    expect(sets.normal.has(objects.ws2!)).toBe(true);
    // ghost:注视对象(F1)自身结构(楼板)、壳、F2、兄弟建筑、道路——字面语义"除下级外都半透明"
    expect(sets.ghost.has(objects.f1!)).toBe(true);
    expect(sets.ghost.has(objects.f1!.children[0]!)).toBe(true); // Slab
    expect(sets.ghost.has(objects.bA!)).toBe(true);
    expect(sets.ghost.has(objects.shellA!)).toBe(true);
    expect(sets.ghost.has(objects.f2!)).toBe(true);
    expect(sets.ghost.has(objects.bB!)).toBe(true);
    expect(sets.hidden.size).toBe(0);
  });

  it("冲突优先级:hidden > normal > ghost", () => {
    const { scene, objects } = buildScene();
    scene.updateMatrixWorld(true);
    const stack = buildStack(scene);
    const entryA = stack[0]!.entries.find((e) => e.config.name === "Building_A")!;
    frameOf(stack, entryA);
    const sets = computeVisibility(stack);
    // 车间在 F1(normal 子树)内但 hidden 优先
    expect(sets.hidden.has(objects.ws1 as THREE.Object3D)).toBe(true);
    expect(sets.normal.has(objects.ws1 as THREE.Object3D)).toBe(false);
  });
});

describe("applyVisibility(d8 §5.2 应用)", () => {
  it("hidden 置不可见;ghost 半透明(≤0.18);normal 恢复原始透明度", () => {
    const { scene, objects } = buildScene();
    scene.updateMatrixWorld(true);
    const stack = buildStack(scene);
    const entryA = stack[0]!.entries.find((e) => e.config.name === "Building_A")!;
    frameOf(stack, entryA);
    const sets = computeVisibility(stack);
    applyVisibility(scene, sets);

    const slab = objects.f1!.children[0] as THREE.Mesh; // normal
    const body = objects.shellA!.children[0] as THREE.Mesh; // ghost
    expect(objects.ws1!.visible).toBe(false);
    expect(slab.visible).toBe(true);
    expect((slab.material as THREE.MeshStandardMaterial).opacity).toBe(1);
    expect(body.visible).toBe(true);
    expect((body.material as THREE.MeshStandardMaterial).opacity).toBeLessThanOrEqual(0.18);
  });
});

describe("derivePose(缺省推导 §3.2)", () => {
  it("全缺省:target=包围盒中心,position 沿对角退距,distance/angle 继承父", () => {
    const g = group("X", [mesh("body"), mesh("body2")], [10, 0, 10]);
    const scene = new THREE.Scene();
    scene.add(g);
    scene.updateMatrixWorld(true);
    const pose = derivePose({}, PARENT_POSE, g);
    expect(pose.target.x).toBeCloseTo(10);
    expect(pose.target.z).toBeCloseTo(10);
    expect(pose.position.distanceTo(pose.target)).toBeGreaterThan(1);
    expect(pose.distance).toEqual(PARENT_POSE.distance);
    expect(pose.angle).toEqual(PARENT_POSE.angle);
  });

  it("无父 distance:按包围盒半径推导 min/max", () => {
    const g = group("Y", [mesh("body")]);
    const scene = new THREE.Scene();
    scene.add(g);
    scene.updateMatrixWorld(true);
    const pose = derivePose({}, { target: new THREE.Vector3(), position: new THREE.Vector3() }, g);
    expect(pose.distance!.min).toBeGreaterThan(0);
    expect(pose.distance!.max).toBeGreaterThan(pose.distance!.min);
  });
});
