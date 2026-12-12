// 状态联动(d8 §6.2):visualOf 状态映射 + Animator(履带方块循环/维护慢闪/idle 恢复)。
// jsdom 下 THREE 对象裸用,无 WebGL 依赖。
import { describe, expect, it } from "vitest";
import * as THREE from "three";

import { visualOf, VISUAL_MATERIALS } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/bindings";
import { Animator } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/animator";

function boxMesh(name: string, w = 1, color = 0x888888): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, 0.5), new THREE.MeshStandardMaterial({ color }));
  m.name = name;
  return m;
}

/** 设备对象:底座 + 履带(name 含 belt)+ 主轴 */
function buildDevice(): THREE.Group {
  const g = new THREE.Group();
  g.name = "EQ-001";
  g.add(boxMesh("EQ_Base"));
  g.add(boxMesh("EQ_belt", 3.2));
  g.add(boxMesh("EQ_Spindle"));
  return g;
}

describe("visualOf(状态 → 视觉决策)", () => {
  it("occupied/maintenance/idle 精确映射;未知状态按 idle", () => {
    expect(visualOf("occupied")).toBe("occupied");
    expect(visualOf("maintenance")).toBe("maintenance");
    expect(visualOf("idle")).toBe("idle");
    expect(visualOf("whatever")).toBe("idle");
  });

  it("三态材质参数齐备(基色/自发光/强度)", () => {
    for (const key of ["idle", "occupied", "maintenance"] as const) {
      expect(VISUAL_MATERIALS[key]).toHaveProperty("color");
      expect(VISUAL_MATERIALS[key]).toHaveProperty("emissive");
      expect(VISUAL_MATERIALS[key]).toHaveProperty("emissiveIntensity");
    }
  });
});

describe("Animator(状态驱动动画)", () => {
  it("occupied:履带上生成方块,update 推进且循环", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("EQ-001", "occupied", device);
    const belt = device.children[1] as THREE.Mesh;
    expect(belt.children.length).toBe(3); // 三个方块
    const cube = belt.children[0];
    const x0 = cube!.position.x;
    animator.update(0.5);
    expect(cube!.position.x).toBeGreaterThan(x0); // 沿带推进
    // 循环:连续推进越过行程右端后回到左端
    for (let i = 0; i < 400; i++) animator.update(0.5);
    expect(cube!.position.x).toBeLessThanOrEqual((belt.geometry as THREE.BoxGeometry).parameters.width * 0.85 + 1e-6);
  });

  it("occupied:本体换工作色 + 自发光", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("EQ-001", "occupied", device);
    const base = device.children[0] as THREE.Mesh;
    const mat = base.material as THREE.MeshStandardMaterial;
    expect(mat.color.getHex()).toBe(VISUAL_MATERIALS.occupied.color);
    expect(mat.emissive.getHex()).toBe(VISUAL_MATERIALS.occupied.emissive);
  });

  it("maintenance:无方块;update 驱动自发光强度波动(慢闪)", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("EQ-001", "maintenance", device);
    const belt = device.children[1] as THREE.Mesh;
    expect(belt.children.length).toBe(0);
    const base = device.children[0] as THREE.Mesh;
    const mat = base.material as THREE.MeshStandardMaterial;
    const i1 = mat.emissiveIntensity;
    animator.update(0.4);
    animator.update(0.4);
    const i2 = mat.emissiveIntensity;
    expect(i2).not.toBe(i1); // 强度随时间变化(闪烁)
  });

  it("idle:恢复基色、清除动画对象", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("EQ-001", "occupied", device);
    animator.apply("EQ-001", "idle", device);
    const belt = device.children[1] as THREE.Mesh;
    expect(belt.children.length).toBe(0); // 方块清除
    const base = device.children[0] as THREE.Mesh;
    const mat = base.material as THREE.MeshStandardMaterial;
    expect(mat.color.getHex()).toBe(0x888888); // 恢复基色
    expect(mat.emissive.getHex()).toBe(0x000000);
  });

  it("无 belt 的设备 occupied:不建方块也不抛出", () => {
    const g = new THREE.Group();
    g.name = "EQ-X";
    g.add(boxMesh("EQ_Base"));
    const animator = new Animator();
    expect(() => animator.apply("EQ-X", "occupied", g)).not.toThrow();
    animator.update(0.016);
  });

  it("clear:清空全部动画状态", () => {
    const device = buildDevice();
    const animator = new Animator();
    animator.apply("EQ-001", "occupied", device);
    animator.clear();
    const belt = device.children[1] as THREE.Mesh;
    expect(belt.children.length).toBe(0);
  });
});
