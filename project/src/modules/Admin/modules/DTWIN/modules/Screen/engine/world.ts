// 引擎装配(d8 §2):renderer/scene/灯光/背景地面/渲染循环 + 各模块接线——引擎唯一有状态单例。
// 背景地面/灯光由引擎提供(不属于配置树,三态规则永不作用于它们,§5.2);
// prefab 实例挂 instanceRoot,配置树 BFS 作用于 scene 全树。
// WebGL 不可用(jsdom/无显卡)时 create 返回 null,页面降级提示不白屏(§7)。
import * as THREE from "three";

import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";

import { CameraRig } from "./camera-rig";

/** 每帧钩子:后续模块(animator/picker)经此接入渲染循环,world 不感知业务 */
export type FrameHook = (delta: number) => void;

export class TwinWorld {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  /** 后处理链(hover 描边 OutlinePass 由 controller 经 outliner.bind 后装配于此) */
  readonly composer: EffectComposer;
  readonly rig: CameraRig;
  /** prefab 实例容器(loadFactory/loadEquipments 等装载结果挂这里) */
  readonly instanceRoot: THREE.Group;

  private frameHooks: FrameHook[] = [];
  private rafId = 0;
  private disposed = false;
  private lastTime = performance.now();

  private constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d141c);
    this.scene.fog = new THREE.Fog(0x0d141c, 140, 320);

    this.camera = new THREE.PerspectiveCamera(55, container.clientWidth / container.clientHeight, 0.1, 1000);

    // 灯光:半球环境光 + 平行主光(演示场景不追光影,先不开阴影)
    this.scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x1a2430, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(60, 90, 40);
    this.scene.add(sun);

    // 引擎背景:地板 + 网格(永不透明化,不参与拾取名单)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x141e28, roughness: 0.95 }),
    );
    ground.name = "__ground__";
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);
    const grid = new THREE.GridHelper(200, 40, 0x2a3a4a, 0x1c2830);
    grid.name = "__grid__";
    grid.position.y = 0.01;
    this.scene.add(grid);

    this.instanceRoot = new THREE.Group();
    this.instanceRoot.name = "__instances__";
    this.scene.add(this.instanceRoot);

    // 后处理链:RenderPass 原样渲染 + OutputPass 兜 sRGB/色调映射(缺它画面发灰);
    // 自定义 RT 开 4 倍多采样——走 composer 后 canvas 自带 MSAA 失效,由 samples 接管不糊边
    const ratio = this.renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(container.clientWidth * ratio)),
      Math.max(1, Math.floor(container.clientHeight * ratio)),
      { samples: 4, type: THREE.HalfFloatType },
    );
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new OutputPass());

    this.rig = new CameraRig(this.camera, this.renderer.domElement);
    // 安全初始位姿:相机与注视点不重合(零距离 offset 会让 OrbitControls 解球坐标产生 NaN 永久污染相机);
    // 此位姿同时作为"初始相机快照"(root orbit 未配置时,返回链的 position/target 兜底)
    this.camera.position.set(60, 40, 60);
    this.rig.controls.target.set(0, 3, 0);
    this.camera.lookAt(this.rig.controls.target);
  }

  /** WebGL 不可用返回 null(降级路径);container 尺寸为 0 时也按可用处理(布局后 resize) */
  static create(container: HTMLElement): TwinWorld | null {
    try {
      return new TwinWorld(container);
    } catch {
      // jsdom/无 WebGL 环境:context 创建失败抛出 → 页面显示降级提示
      return null;
    }
  }

  /** 每帧钩子注册(animator/picker 接入点) */
  addFrameHook(hook: FrameHook): void {
    this.frameHooks.push(hook);
  }

  start(): void {
    this.lastTime = performance.now();
    const loop = () => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(loop);
      const now = performance.now();
      const delta = (now - this.lastTime) / 1000;
      this.lastTime = now;
      for (const hook of this.frameHooks) hook(delta);
      this.rig.update();
      this.composer.render();
    };
    this.rafId = requestAnimationFrame(loop);
  }

  /** 容器尺寸变化时同步(canvas 由 flex 容器撑满,页面布局变化后调用) */
  resize(container: HTMLElement): void {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    // RT 分辨率跟随 canvas(自定义 RT 的 composer pixelRatio 固定 1,须自行乘回)
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.rig.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.frameHooks = [];
  }
}
