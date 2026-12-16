// 相机滑轨(d8 v2):OrbitControls 之上的缓动 tween——关注切换/返回时飞往目标位姿(禁用户输入),
// 飞行完成应用远近/角度限制并恢复控制。限制语义:distance.min/max(滚轮缩放边界)、
// angle.polar/azimuth(极角/方位角弧度区间,映射 OrbitControls 的 minPolarAngle 等)。
// 位姿字段用 plain Vec3(与 engine/orbit 的解析结果同形;内部转 THREE.Vector3)。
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

  /** 关注切换:缓动飞往位姿,完成时应用限制;重复调用以最后一次为准(前一飞行立即落位) */
  flyTo(pose: CameraPose, duration = 900): Promise<void> {
    if (this.flying) {
      // 上一次飞行立即落位,避免两段 tween 叠加抖动
      this.finishFlying();
    }
    this.controls.enabled = false;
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
    this.controls.object.position.copy(f.toPos);
    this.controls.target.copy(f.toTarget);
    this.applyLimits({ distance: f.pose.distance, angle: f.pose.angle });
    this.controls.enabled = true;
    f.resolve();
  }

  dispose(): void {
    this.controls.dispose();
  }
}
