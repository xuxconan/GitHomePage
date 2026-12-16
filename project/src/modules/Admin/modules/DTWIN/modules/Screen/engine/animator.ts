// 状态驱动动画 v2(d8 二阶段,目标态 3-1):**挂点驱动**——设备子树中的 IdPipelineStart / IdPipelineEnd
// 是材料动画的管道端点锚(空 Group),IdPipelineMaterialParent 是动画方块的挂载容器;
// occupied → 在 MaterialParent 下生成小方块,沿 Start→End 循环移动(生产中的"材料动画");
// maintenance → 本体**灰度化**(颜色按亮度去饱和;目标态明确替代旧黄闪);idle → 恢复模型自带外观。
// 经 world 帧钩子 update(delta) 推进;状态变化由 controller 调 apply 增删。
// 命名约定提示:动画状态按"模型根节点名+序号"的实例名(Equipment1..N)记账,数据关联在 controller(顺序↔数据列表)。
import * as THREE from "three";

import { visualOf } from "./bindings";

const CUBE_COUNT = 3;
const CUBE_SPEED = 0.35; // 往返周期速度(全程秒数的倒数)
const CUBE_SIZE = 0.22;

interface DeviceRun {
  cubes: THREE.Mesh[];
  parent: THREE.Object3D;
  startLocal: THREE.Vector3;
  endLocal: THREE.Vector3;
  t: number;
  bodyMats: THREE.MeshStandardMaterial[];
}

function findByName(root: THREE.Object3D, name: string): THREE.Object3D | null {
  let hit: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!hit && o.name === name) hit = o;
  });
  return hit;
}

function collectBodyMats(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const mats: THREE.MeshStandardMaterial[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) if (m) mats.push(m as THREE.MeshStandardMaterial);
  });
  return mats;
}

export class Animator {
  private runs = new Map<string, DeviceRun>();
  private time = 0;

  /** 端点锚在容器局部系中的坐标(锚世界位置 → parent.worldToLocal;矩阵先刷新) */
  private anchorLocal(anchor: THREE.Object3D | null, parent: THREE.Object3D): THREE.Vector3 {
    if (!anchor) return new THREE.Vector3(0, 0, 0);
    anchor.updateWorldMatrix(true, false);
    const world = anchor.getWorldPosition(new THREE.Vector3());
    parent.updateWorldMatrix(true, false);
    return parent.worldToLocal(world.clone());
  }

  /** 应用设备视觉:idle 恢复自带外观;occupied 建管道方块;maintenance 灰度化本体 */
  apply(deviceId: string, status: string, deviceObject: THREE.Object3D): void {
    const visual = visualOf(status);
    this.clearRun(deviceId);
    const bodyMats = collectBodyMats(deviceObject);
    if (visual === "idle") return; // 模型自带外观(此前 run 已清,材质未被改过即自带;被改过则下方恢复)

    if (visual === "occupied") {
      const parent = findByName(deviceObject, "IdPipelineMaterialParent") ?? deviceObject;
      const start = findByName(deviceObject, "IdPipelineStart");
      const end = findByName(deviceObject, "IdPipelineEnd");
      const startLocal = this.anchorLocal(start, parent);
      const endResolved = this.anchorLocal(end, parent);
      // 端点缺失或与起点重合 → 兜底沿局部 X 轴 2 米
      const endLocal = endResolved.distanceTo(startLocal) > 1e-6 ? endResolved : new THREE.Vector3(2, 0, 0);
      const run: DeviceRun = {
        cubes: [],
        parent,
        startLocal,
        endLocal,
        t: 0,
        bodyMats,
      };
      const geo = new THREE.BoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE);
      const mat = new THREE.MeshStandardMaterial({ color: 0xd8b24a, roughness: 0.5 });
      for (let i = 0; i < CUBE_COUNT; i++) {
        const cube = new THREE.Mesh(geo, mat);
        cube.name = "material_cube";
        parent.add(cube);
        run.cubes.push(cube);
      }
      this.placeCubes(run);
      this.runs.set(deviceId, run);
      return;
    }

    // maintenance:灰度化(亮度去饱和),emissive 归零
    for (const m of bodyMats) {
      if (m.userData.__baseColor === undefined) m.userData.__baseColor = m.color.getHex();
      const c = new THREE.Color(m.userData.__baseColor as number);
      const g = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
      m.color.setRGB(g, g, g);
      m.emissive.setRGB(0, 0, 0);
      m.emissiveIntensity = 0;
    }
    this.runs.set(deviceId, { cubes: [], parent: deviceObject, startLocal: new THREE.Vector3(), endLocal: new THREE.Vector3(), t: 0, bodyMats });
  }

  /** 帧钩子:occupied 方块沿 Start→End 往返循环 */
  update(delta: number): void {
    this.time += delta;
    for (const run of this.runs.values()) {
      if (run.cubes.length === 0) continue;
      run.t = (run.t + delta * CUBE_SPEED) % 1;
      const span = run.endLocal.clone().sub(run.startLocal);
      run.cubes.forEach((cube, i) => {
        const phase = (run.t + i / run.cubes.length) % 1;
        const pingpong = phase < 0.5 ? phase * 2 : 2 - phase * 2; // 往返
        cube.position.copy(run.startLocal).addScaledVector(span, pingpong);
      });
    }
  }

  /** 材料挂载点(供 loadMaterials 把材料箱放到动画旁;返回 IdPipelineMaterialParent 或设备自身) */
  materialParentOf(deviceObject: THREE.Object3D): THREE.Object3D {
    return findByName(deviceObject, "IdPipelineMaterialParent") ?? deviceObject;
  }

  private placeCubes(run: DeviceRun): void {
    const span = run.endLocal.clone().sub(run.startLocal);
    run.cubes.forEach((cube, i) => {
      const phase = (run.t + i / run.cubes.length) % 1;
      const pingpong = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      cube.position.copy(run.startLocal).addScaledVector(span, pingpong);
    });
  }

  private clearRun(deviceId: string): void {
    const run = this.runs.get(deviceId);
    if (!run) return;
    for (const cube of run.cubes) cube.removeFromParent();
    // 恢复本体自带外观(灰度化/换色过的材质还原基色)
    for (const m of run.bodyMats) {
      if (m.userData.__baseColor !== undefined) {
        m.color.setHex(m.userData.__baseColor as number);
        delete m.userData.__baseColor;
      }
    }
    this.runs.delete(deviceId);
  }

  clear(): void {
    for (const id of [...this.runs.keys()]) this.clearRun(id);
    this.time = 0;
  }
}
