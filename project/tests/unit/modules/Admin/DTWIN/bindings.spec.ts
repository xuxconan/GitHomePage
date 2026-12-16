// 状态联动 v2(d8 目标态 3-1):visualOf 映射 + Animator 挂点驱动——
// occupied:方块挂 IdPipelineMaterialParent、沿 IdPipelineStart→End 循环;maintenance:本体灰度化;idle:恢复自带外观。
// jsdom 下 THREE 对象裸用,无 WebGL 依赖。
import { describe, expect, it } from "vitest";
import * as THREE from "three";

import { visualOf } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/bindings";
import { Animator } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/animator";

function mesh(name: string, color = 0xff0000): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color }));
  m.name = name;
  return m;
}

function group(name: string, children: THREE.Object3D[] = []): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  for (const c of children) g.add(c);
  return g;
}

/** 设备 v2 结构:本体 + 管道端点锚(IdPipelineStart/End)+ 材料动画容器(IdPipelineMaterialParent) */
function buildDevice(): THREE.Group {
  const start = group("IdPipelineStart");
  start.position.set(-1.6, 0.4, 0);
  const end = group("IdPipelineEnd");
  end.position.set(1.6, 0.4, 0);
  const matParent = group("IdPipelineMaterialParent");
  return group("Equipment1", [
    mesh("Base"),
    mesh("Pipeline", 3.2),
    start,
    end,
    matParent,
  ]);
}

describe("visualOf(状态 → 视觉决策)", () => {
  it("occupied/maintenance/idle 精确映射;未知状态按 idle", () => {
    expect(visualOf("occupied")).toBe("occupied");
    expect(visualOf("maintenance")).toBe("maintenance");
    expect(visualOf("idle")).toBe("idle");
    expect(visualOf("whatever")).toBe("idle");
  });
});

describe("Animator v2(挂点驱动)", () => {
  it("occupied:方块挂 IdPipelineMaterialParent,update 沿 Start→End 推进", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("Equipment1", "occupied", device);
    const matParent = device.children.find((c) => c.name === "IdPipelineMaterialParent")!;
    expect(matParent.children.length).toBe(3); // 三个材料方块
    const cube = matParent.children[0];
    const x0 = cube!.position.x;
    animator.update(0.5);
    expect(cube!.position.x).not.toBe(x0); // 位置被推进
  });

  it("maintenance:本体灰度化(通道相等)、无方块、emissive 归零", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("Equipment1", "maintenance", device);
    const base = device.children[0] as THREE.Mesh; // Base 本体(基色 0xff0000)
    const mat = base.material as THREE.MeshStandardMaterial;
    expect(mat.color.r).toBeCloseTo(mat.color.g, 5);
    expect(mat.color.g).toBeCloseTo(mat.color.b, 5); // 灰 = 三通道相等
    expect(mat.emissive.getHex()).toBe(0x000000);
    const matParent = device.children.find((c) => c.name === "IdPipelineMaterialParent")!;
    expect(matParent.children.length).toBe(0); // 无方块
    animator.update(0.3); // 灰度态无动画也不抛
  });

  it("idle:恢复模型自带外观(基色还原)、清除动画方块", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("Equipment1", "occupied", device);
    animator.apply("Equipment1", "idle", device);
    const matParent = device.children.find((c) => c.name === "IdPipelineMaterialParent")!;
    expect(matParent.children.length).toBe(0);
    const base = device.children[0] as THREE.Mesh;
    expect((base.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0xff0000); // 自带基色
  });

  it("挂点缺失:occupied 兜底沿局部 X 轴动画,不抛出", () => {
    const device = group("Equipment2", [mesh("Base")]);
    const animator = new Animator();
    expect(() => animator.apply("Equipment2", "occupied", device)).not.toThrow();
    animator.update(0.016);
  });

  it("clear:清空全部动画状态", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("Equipment1", "occupied", device);
    animator.clear();
    const matParent = device.children.find((c) => c.name === "IdPipelineMaterialParent")!;
    expect(matParent.children.length).toBe(0);
  });
});
