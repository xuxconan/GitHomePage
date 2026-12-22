// 相机滑轨(d8 v2):OrbitControls 之上的缓动 tween——关注切换/返回时飞往目标位姿(禁用户输入),
// 飞行完成应用远近/角度限制并恢复控制。限制语义:distance.min/max(滚轮缩放边界)、
// angle.polar/azimuth(极角/方位角弧度区间,映射 OrbitControls 的 minPolarAngle 等)。
// 位姿字段用 plain Vec3(与 engine/orbit 的解析结果同形;内部转 THREE.Vector3)。
// 自动取景(v3,用户裁决"进层模型填满高度或宽度"):visibleBox 统计**可见链**上的 Mesh
// (进层后外壳已 hidden 不计入),fitDistanceToBox 把盒 8 角投影到目标视角解析相机后退距离
// (视锥填充:|x|≤tan(hHalf)×距离、|y|≤tan(vHalf)×距离 的最大约束;比包围球法对扁平场景贴合)。
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export interface Range {
  min: number;
  max: number;
}

export interface AngleRange {
  polar?: Range;
  azimuth?: Range;
}

/** 目标位姿(全部世界坐标;字段可用 plain {x,y,z} 或 THREE.Vector3——内部统一转换) */
export interface CameraPose {
  position: THREE.Vector3 | { x: number; y: number; z: number };
  target: THREE.Vector3 | { x: number; y: number; z: number };
  distance?: Range;
  angle?: AngleRange;
}

const toV3 = (v: THREE.Vector3 | { x: number; y: number; z: number }): THREE.Vector3 =>
  v instanceof THREE.Vector3 ? v.clone() : new THREE.Vector3(v.x, v.y, v.z);

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class CameraRig {
  readonly controls: OrbitControls;

  /** 缓动飞行中(picker/交互在此期间禁用) */
  get IsFlying(): boolean {
    return this.flying !== null;
  }

  private flying: {
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    pose: CameraPose;
    start: number;
    duration: number;
    resolve: () => void;
  } | null = null;

  /** 飞行前滑轨限制快照(flyTo 期间临时解除限制,结束恢复——见 flyTo 注释) */
  private savedLimits: {
    minDistance: number;
    maxDistance: number;
    minPolarAngle: number;
    maxPolarAngle: number;
    minAzimuthAngle: number;
    maxAzimuthAngle: number;
  } | null = null;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
  }

  /** 应用滑轨限制(缺省字段不覆盖——对应配置的"缺省继承/保持") */
  applyLimits(limits: { distance?: Range; angle?: AngleRange }): void {
    const c = this.controls;
    if (limits.distance) {
      c.minDistance = limits.distance.min;
      c.maxDistance = limits.distance.max;
    }
    if (limits.angle?.polar) {
      c.minPolarAngle = limits.angle.polar.min;
      c.maxPolarAngle = limits.angle.polar.max;
    }
    if (limits.angle?.azimuth) {
      c.minAzimuthAngle = limits.angle.azimuth.min;
      c.maxAzimuthAngle = limits.angle.azimuth.max;
    }
  }

  /**
   * 可见子树包围盒:沿 visible 链统计 Mesh 几何包围盒的 8 角世界变换
   * (Box3.setFromObject 不跳过隐藏对象,进层后外壳已 hidden 须自行遍历);空树返回空盒。
   */
  visibleBox(node: THREE.Object3D): THREE.Box3 {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    const walk = (o: THREE.Object3D): void => {
      if (!o.visible) return;
      const mesh = o as THREE.Mesh;
      if ((mesh as THREE.Mesh).isMesh && mesh.geometry) {
        mesh.updateWorldMatrix(true, false);
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox!;
        for (const x of [bb.min.x, bb.max.x])
          for (const y of [bb.min.y, bb.max.y])
            for (const z of [bb.min.z, bb.max.z]) box.expandByPoint(v.set(x, y, z).applyMatrix4(mesh.matrixWorld));
      }
      for (const child of o.children) walk(child);
    };
    walk(node);
    return box;
  }

  /**
   * 视口填充距离(自动取景):fit 参照盒(已排除装饰/隐藏外壳)对角半径 → 相机后撤距离。
   * 简单可预测:r / tan(垂直/水平半角的较小者) × fill;fill 是目视校准常数(≈0.55 时盒贴满视口)。
   */
  fitDistanceToBox(box: THREE.Box3, fill = 0.55): number {
    if (box.isEmpty()) return 10;
    const camera = this.controls.object as THREE.PerspectiveCamera;
    const vHalf = (camera.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const half = Math.min(vHalf, hHalf);
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    return (radius / Math.tan(half)) * fill;
  }

  /**
   * 射线(target 沿 dir)离开盒的距离(slab 法):相机沿该方向放置时必须落在模型外部——
   * 否则会撞进 IdXxxInside 内壁/模型体内(看到的将是内壁背面特写)。
   * 射线不与盒相交(目标在盒外且视线背离)时返回 0。
   */
  rayBoxExit(origin: THREE.Vector3, dir: THREE.Vector3, box: THREE.Box3): number {
    let tEnter = -Infinity;
    let tExit = Infinity;
    for (const axis of ["x", "y", "z"] as const) {
      const d = dir[axis];
      const lo = (box.min[axis] - origin[axis]) / d;
      const hi = (box.max[axis] - origin[axis]) / d;
      tEnter = Math.max(tEnter, Math.min(lo, hi));
      tExit = Math.min(tExit, Math.max(lo, hi));
    }
    return tExit > 0 && tExit >= tEnter ? tExit : 0;
  }

  /** 关注切换:缓动飞往位姿,完成时应用限制;重复调用以最后一次为准(前一飞行立即落位)。
   *  飞行期间**临时解除滑轨限制**(快照 savedLimits,结束恢复):若保留旧层限制,update() 每帧
   *  把 tween 位置 clamp 进旧滑轨球面——返回路径目标距离超旧层 max 时轨迹被截断、相机卡在球面
   *  上停滞,末帧 applyLimits+落位瞬间跳到目标(设备→车间返回跳跃 bug 的根;数值实锤:卡滞点
   *  距注视点 ≈9.96 ≈ 设备层 maxDistance 10)。解除后轨迹全程忠实,结束恢复快照并应用目标位姿
   *  自带限制——目标位姿数值均在自身限制内,落地无修正跳变。 */
  flyTo(pose: CameraPose, duration = 900): Promise<void> {
    if (this.flying) {
      // 上一次飞行立即落位,避免两段 tween 叠加抖动
      this.finishFlying();
    }
    const c = this.controls;
    this.savedLimits = {
      minDistance: c.minDistance,
      maxDistance: c.maxDistance,
      minPolarAngle: c.minPolarAngle,
      maxPolarAngle: c.maxPolarAngle,
      minAzimuthAngle: c.minAzimuthAngle,
      maxAzimuthAngle: c.maxAzimuthAngle,
    };
    c.minDistance = 0.001; // 防 tween 轨迹精确穿过注视点时解球坐标产生 NaN(0 距离),同时不限制飞行轨迹
    c.maxDistance = 10000;
    c.minPolarAngle = 0;
    c.maxPolarAngle = Math.PI;
    c.minAzimuthAngle = -Infinity;
    c.maxAzimuthAngle = Infinity;
    c.enabled = false;
    return new Promise<void>((resolve) => {
      this.flying = {
        fromPos: this.controls.object.position.clone(),
        toPos: toV3(pose.position),
        fromTarget: this.controls.target.clone(),
        toTarget: toV3(pose.target),
        pose,
        start: performance.now(),
        duration: Math.max(1, duration),
        resolve,
      };
    });
  }

  /** 每帧推进(world 渲染循环调用):tween 插值 + controls.update(damping) */
  update(): void {
    if (this.flying) {
      const f = this.flying;
      const t = Math.min(1, (performance.now() - f.start) / f.duration);
      const k = easeInOutCubic(t);
      this.controls.object.position.lerpVectors(f.fromPos, f.toPos, k);
      this.controls.target.lerpVectors(f.fromTarget, f.toTarget, k);
      if (t >= 1) this.finishFlying();
    }
    this.controls.update();
  }

  private finishFlying(): void {
    const f = this.flying;
    if (!f) return;
    this.flying = null;
    this.restoreLimits(); // 先恢复飞行前限制(applyLimits 只覆盖 pose 声明的字段——叶子层 target-only 无 distance/angle 时保持飞行前限制)
    this.controls.object.position.copy(f.toPos);
    this.controls.target.copy(f.toTarget);
    this.applyLimits({ distance: f.pose.distance, angle: f.pose.angle }); // 目标位姿的滑轨限制
    this.controls.enabled = true;
    f.resolve();
  }

  /** 恢复 flyTo 前的滑轨限制快照(与 savedLimits 快照配对) */
  private restoreLimits(): void {
    const s = this.savedLimits;
    if (!s) return;
    this.savedLimits = null;
    const c = this.controls;
    c.minDistance = s.minDistance;
    c.maxDistance = s.maxDistance;
    c.minPolarAngle = s.minPolarAngle;
    c.maxPolarAngle = s.maxPolarAngle;
    c.minAzimuthAngle = s.minAzimuthAngle;
    c.maxAzimuthAngle = s.maxAzimuthAngle;
  }

  dispose(): void {
    this.controls.dispose();
  }
}
