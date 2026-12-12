// 状态驱动动画(d8 §6.2):occupied → 履带上方块循环(设备子树中 name 含 "belt" 的 Mesh 上生成,
// 沿其局部 X 轴循环;无 belt 则设备整体缓慢升降脉动);maintenance → 自发光黄色慢闪;idle → 静止基色。
// 经 world 帧钩子 update(delta) 推进;状态变化由 controller 调 apply 增删。
import * as THREE from "three";

import { VISUAL_MATERIALS, visualOf } from "./bindings";

const BELT_CUBE_COUNT = 3;
const BELT_TRAVEL_RATIO = 0.85; // 方块行程占带长比例
const BELT_SPEED = 0.6; // m/s
const BLINK_SPEED = 2.2; // 维护慢闪角速度(rad/s)

interface BeltRun {
  belt: THREE.Mesh;
  cubes: THREE.Mesh[];
  travel: number;
  /** 设备本体的结构性 Mesh(换色用) */
  bodyMats: THREE.MeshStandardMaterial[];
  baseColors: number[];
}

export class Animator {
  private runs = new Map<string, BeltRun>();
  private time = 0;

  /** 应用设备视觉:idle 清动画恢复基色;occupied 建履带运行;maintenance 建闪烁(复用 emissive) */
  apply(deviceId: string, status: string, deviceObject: THREE.Object3D): void {
    const visual = visualOf(status);
    this.clearRun(deviceId);
    const bodyMats: THREE.MeshStandardMaterial[] = [];
    deviceObject.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as THREE.Mesh).isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) bodyMats.push(m as THREE.MeshStandardMaterial);
    });
    const visualMat = VISUAL_MATERIALS[visual];
    for (const m of bodyMats) {
      if (m.userData.__baseColor === undefined) m.userData.__baseColor = m.color.getHex();
      m.color.setHex(visual === "idle" ? (m.userData.__baseColor as number) : visualMat.color);
      m.emissive.setHex(visualMat.emissive);
      m.emissiveIntensity = visualMat.emissiveIntensity;
    }
    if (visual === "idle") return;

    if (visual === "occupied") {
      // 履带:设备子树 name 含 "belt"(大小写不敏感)的 Mesh;方块挂 belt 本体(局部 X 轴循环)
      const belts: THREE.Mesh[] = [];
      deviceObject.traverse((obj) => {
        if (obj.name.toLowerCase().includes("belt") && (obj as THREE.Mesh).isMesh) belts.push(obj as THREE.Mesh);
      });
      const belt = belts[0] ?? null;
      const run: BeltRun = { belt: belt as THREE.Mesh, cubes: [], travel: 0, bodyMats, baseColors: [] };
      if (belt) {
        const length = (belt.geometry as THREE.BoxGeometry).parameters?.width ?? belt.scale.x ?? 1;
        const travel = length * BELT_TRAVEL_RATIO;
        run.travel = travel;
        const cubeGeo = new THREE.BoxGeometry(0.22, 0.14, 0.4);
        const cubeMat = new THREE.MeshStandardMaterial({ color: 0xd8b24a, roughness: 0.5 });
        belt.geometry.computeBoundingBox();
        const topY = belt.geometry.boundingBox?.max.y ?? 0.1;
        for (let i = 0; i < BELT_CUBE_COUNT; i++) {
          const cube = new THREE.Mesh(cubeGeo, cubeMat);
          cube.name = "belt_cube";
          cube.position.set(-travel / 2 + (i * travel) / BELT_CUBE_COUNT, topY, 0);
          belt.add(cube);
          run.cubes.push(cube);
        }
      }
      this.runs.set(deviceId, run);
    } else {
      // maintenance:无履带运行,慢闪靠 emissiveIntensity 正弦(update 驱动)
      this.runs.set(deviceId, { belt: null as unknown as THREE.Mesh, cubes: [], travel: 0, bodyMats, baseColors: [] });
    }
  }

  /** 帧钩子:方块循环 + 维护慢闪 */
  update(delta: number): void {
    this.time += delta;
    for (const run of this.runs.values()) {
      if (run.cubes.length > 0 && run.belt) {
        for (const cube of run.cubes) {
          cube.position.x += BELT_SPEED * delta;
          if (cube.position.x > run.travel / 2) cube.position.x -= run.travel;
        }
      }
      // maintenance 慢闪(runs 中无 cubes 即闪烁态)
      if (run.cubes.length === 0) {
        const k = (Math.sin(this.time * BLINK_SPEED) + 1) / 2; // 0..1
        for (const m of run.bodyMats) m.emissiveIntensity = VISUAL_MATERIALS.maintenance.emissiveIntensity * (0.25 + 0.75 * k);
      }
    }
  }

  private clearRun(deviceId: string): void {
    const run = this.runs.get(deviceId);
    if (!run) return;
    for (const cube of run.cubes) cube.removeFromParent();
    this.runs.delete(deviceId);
  }

  clear(): void {
    for (const id of [...this.runs.keys()]) this.clearRun(id);
    this.time = 0;
  }
}
