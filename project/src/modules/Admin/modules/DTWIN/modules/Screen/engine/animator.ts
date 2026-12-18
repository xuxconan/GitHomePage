// 状态驱动动画 v3(d8 目标态 3-1 改版,用户裁决):**流水线单向动画 + 对象池**——
// occupied → 按工单配方序列(WorkOrder.pickedQty 展开,如 AAB → [A,A,B])逐个从 IdPipelineStart
// 发射**材料模型实例**(prefab 真模型,非占位方块),沿 Start→End 匀速移动,到 End 回收入池
// (visible 关闭 + 脱离场景树,发射时再挂回),不再往复循环;一轮播完紧接着下一轮(序列取模循环);
// 同状态同配方重复 apply 幂等跳过(轮询不打断动画连续性);池空时该拍跳过(预热异步完成后自动续上);
// 配方缺失的 occupied 不发射(warn 一次);maintenance 灰度化/idle 恢复自带外观不变(v2 语义)。
// 池跨设备共享(同品类复用),模型脱离场景树持有引用,发射时挂回设备——设备卸载不影响池;
// reset() 清动画态保留池(设备重装),dispose() 连池销毁(Unmount)。
// 经 world 帧钩子 update(delta) 推进;状态变化由 controller 调 apply 增删。
// 命名约定提示:动画状态按"模型根节点名+序号"的实例名(Equipment1..N)记账,数据关联在 controller(顺序↔数据列表)。
import * as THREE from "three";

import { visualOf } from "./bindings";
import { instantiatePrefab } from "./loader";

const LAUNCH_INTERVAL = 0.5; // 发射间隔秒(目视调参项)
const FLIGHT_TIME = 1.5; // Start→End 全程飞行秒(目视调参项)
const POOL_SIZE_PER_KIND = 2; // 每品类池预热目标数(发射取用后回池循环)

interface Flight {
  model: THREE.Object3D;
  file: string;
  t: number;
}

interface DeviceRun {
  status: string;
  flights: Flight[];
  /** 配方序列(prefab 文件名展开,如 ["materialA.json","materialA.json","materialB.json"]) */
  sequence: string[];
  recipeKey: string;
  nextIndex: number;
  launchTimer: number;
  parent: THREE.Object3D;
  startLocal: THREE.Vector3;
  endLocal: THREE.Vector3;
  bodyMats: THREE.MeshStandardMaterial[];
}

interface ModelPool {
  ready: THREE.Object3D[];
  inflight: number;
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
  /** 池:prefab 文件名 → 就绪模型(脱离场景树持有引用)/在途实例化数 */
  private pools = new Map<string, ModelPool>();
  private instantiate: (file: string) => Promise<THREE.Object3D>;

  /** 注入实例化器(缺省真实 prefab 装载;测试注入假工厂裸测) */
  constructor(instantiate: (file: string) => Promise<THREE.Object3D> = instantiatePrefab) {
    this.instantiate = instantiate;
  }

  /**
   * 应用设备视觉:idle 恢复自带外观;occupied 建流水线(按配方序列发射材料模型);
   * maintenance 灰度化本体。同状态同配方重复调用幂等跳过(轮询不打断动画)。
   * recipe = 配方展开的 prefab 文件名序列(如 AAB → 三元素);缺省/为空 = 无材料动画。
   */
  apply(deviceId: string, status: string, deviceObject: THREE.Object3D, recipe: string[] = []): void {
    const visual = visualOf(status);
    const recipeKey = recipe.join("|");
    const existing = this.runs.get(deviceId);
    if (existing && existing.status === status && existing.recipeKey === recipeKey) return;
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
      if (recipe.length === 0) {
        console.warn(`[DTWIN] 设备 ${deviceId} occupied 但无配方(工单/pickedQty 缺失),无材料动画`);
      } else {
        this.Prewarm(recipe);
      }
      this.runs.set(deviceId, {
        status,
        flights: [],
        sequence: recipe,
        recipeKey,
        nextIndex: 0,
        launchTimer: 0,
        parent,
        startLocal,
        endLocal,
        bodyMats,
      });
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
    this.runs.set(deviceId, {
      status,
      flights: [],
      sequence: [],
      recipeKey,
      nextIndex: 0,
      launchTimer: 0,
      parent: deviceObject,
      startLocal: new THREE.Vector3(),
      endLocal: new THREE.Vector3(),
      bodyMats,
    });
  }

  /** 帧钩子:按节拍从序列取模发射(池空跳过该拍),飞行推进,到 End 回收入池 */
  update(delta: number): void {
    for (const run of this.runs.values()) {
      if (run.sequence.length === 0) continue;
      run.launchTimer -= delta;
      if (run.launchTimer <= 0) {
        const file = run.sequence[run.nextIndex % run.sequence.length]!;
        run.nextIndex += 1;
        run.launchTimer = LAUNCH_INTERVAL; // 赋值(非累加):发射后整段重置,保证真实间隔
        const model = this.Acquire(file);
        if (model) {
          model.visible = true;
          run.parent.add(model);
          run.flights.push({ model, file, t: 0 });
        }
      }
      const span = run.endLocal.clone().sub(run.startLocal);
      for (let i = run.flights.length - 1; i >= 0; i--) {
        const f = run.flights[i]!;
        f.t += delta / FLIGHT_TIME;
        if (f.t >= 1) {
          this.Release(f);
          run.flights.splice(i, 1);
          continue;
        }
        f.model.position.copy(run.startLocal).addScaledVector(span, f.t);
      }
    }
  }

  /** 材料挂载点(供 loadMaterials 把材料箱放到动画旁;返回 IdPipelineMaterialParent 或设备自身) */
  materialParentOf(deviceObject: THREE.Object3D): THREE.Object3D {
    return findByName(deviceObject, "IdPipelineMaterialParent") ?? deviceObject;
  }

  /** 清动画态(设备重装前调):飞行回池、灰度恢复;池保留(池模型独立于设备实例,可复用) */
  reset(): void {
    for (const id of [...this.runs.keys()]) this.clearRun(id);
  }

  /** 完全销毁(Unmount):动画态清零 + 池模型脱离并释放克隆材质/几何 */
  clear(): void {
    this.reset();
    for (const pool of this.pools.values()) {
      for (const model of pool.ready) this.disposeModel(model);
      pool.ready = [];
      pool.inflight = 0;
    }
    this.pools.clear();
  }

  /** 端点锚在容器局部系中的坐标(锚世界位置 → parent.worldToLocal;矩阵先刷新) */
  private anchorLocal(anchor: THREE.Object3D | null, parent: THREE.Object3D): THREE.Vector3 {
    if (!anchor) return new THREE.Vector3(0, 0, 0);
    anchor.updateWorldMatrix(true, false);
    const world = anchor.getWorldPosition(new THREE.Vector3());
    parent.updateWorldMatrix(true, false);
    return parent.worldToLocal(world.clone());
  }

  /** 池取用:就绪模型出池(发射方负责 visible/挂载);池空返回 null(该拍跳过,预热后续上) */
  private Acquire(file: string): THREE.Object3D | null {
    return this.pools.get(file)?.ready.pop() ?? null;
  }

  /** 回收:visible 关闭 + 脱离场景树,入池待复用 */
  private Release(flight: Flight): void {
    flight.model.visible = false;
    flight.model.removeFromParent();
    (this.pools.get(flight.file) ?? this.pools.set(flight.file, { ready: [], inflight: 0 }).get(flight.file)!).ready.push(flight.model);
  }

  /** 预热:品类去重,每品类补到池目标数(异步实例化,完成自动入池) */
  private Prewarm(sequence: string[]): void {
    const kinds = [...new Set(sequence)];
    for (const file of kinds) {
      const pool = this.pools.get(file) ?? this.pools.set(file, { ready: [], inflight: 0 }).get(file)!;
      const want = POOL_SIZE_PER_KIND - pool.ready.length - pool.inflight;
      for (let i = 0; i < want; i++) {
        pool.inflight += 1;
        void this.instantiate(file).then((model) => {
          model.visible = false;
          pool.ready.push(model);
        }).finally(() => {
          pool.inflight -= 1;
        });
      }
    }
  }

  /** 池模型释放(克隆材质防 GPU 泄漏) */
  private disposeModel(model: THREE.Object3D): void {
    model.removeFromParent();
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as THREE.Mesh).isMesh) return;
      mesh.geometry?.dispose();
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) (m as THREE.Material)?.dispose?.();
    });
  }

  private clearRun(deviceId: string): void {
    const run = this.runs.get(deviceId);
    if (!run) return;
    for (const f of run.flights) this.Release(f);
    // 恢复本体自带外观(灰度化/换色过的材质还原基色)
    for (const m of run.bodyMats) {
      if (m.userData.__baseColor !== undefined) {
        m.color.setHex(m.userData.__baseColor as number);
        delete m.userData.__baseColor;
      }
    }
    this.runs.delete(deviceId);
  }
}
