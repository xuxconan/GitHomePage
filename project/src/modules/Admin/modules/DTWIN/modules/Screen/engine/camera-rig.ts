// 相机滑轨(d8 §7):OrbitControls 之上的缓动 tween——关注切换/返回时飞往目标位姿(禁用户输入),
// 飞行完成应用远近/角度限制并恢复控制。限制语义:distance.min/max(滚轮缩放边界)、
// angle.polar/azimuth(极角/方位角弧度区间,映射 OrbitControls 的 minPolarAngle 等)。
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import type { AngleConfig, Range2 } from "./types";

/** 目标位姿(全部世界坐标):注视点 + 相机位置 + 滑轨限制 */
export interface CameraPose {
  target: THREE.Vector3;
  position: THREE.Vector3;
  distance?: Range2;
  angle?: AngleConfig;
}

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

  /** 应用滑轨限制(缺省字段不覆盖——继承既有限制,对应配置的"缺省继承父节点") */
  applyLimits(pose: CameraPose): void {
    const c = this.controls;
    if (pose.distance) {
      c.minDistance = pose.distance.min;
      c.maxDistance = pose.distance.max;
    }
    if (pose.angle?.polar) {
      c.minPolarAngle = pose.angle.polar.min;
      c.maxPolarAngle = pose.angle.polar.max;
    }
    if (pose.angle?.azimuth) {
      c.minAzimuthAngle = pose.angle.azimuth.min;
      c.maxAzimuthAngle = pose.angle.azimuth.max;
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
        toPos: pose.position.clone(),
        fromTarget: this.controls.target.clone(),
        toTarget: pose.target.clone(),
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
    this.applyLimits(f.pose);
    this.controls.enabled = true;
    f.resolve();
  }

  dispose(): void {
    this.controls.dispose();
  }
}
