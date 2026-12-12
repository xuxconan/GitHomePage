// 数字孪生域 Controller(MVC,d8):大屏装载编排(引擎/配置/prefab)、回调注册表、会话清理。
// 引擎不 import 本控制器——回调经注册表注入(依赖倒置);配置(assets/setting)是模型与代码唯一粘合点。
import * as THREE from "three";

import type { CameraPose } from "../engine/camera-rig";

import factorySetting from "../assets/setting/factory.json";
import { instantiatePrefab } from "../engine/loader";
import { parseConfig, type TwinConfig } from "../engine/types";
import { TwinWorld } from "../engine/world";

import Model from "./model";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;
  Ready = Model.Inst.Ready;
  Path = Model.Inst.Path;

  /** 需代理到 Model 的键(显式列表——本控制器另有引擎私有字段,不能用属性名遍历代理) */
  private static MODEL_KEYS = ["Loading", "Error", "Ready", "Path"] as const;

  private world: TwinWorld | null = null;
  private container: HTMLElement | null = null;
  private config: TwinConfig | null = null;
  private factoryLoaded = false;

  private readonly onWindowResize = () => {
    if (this.world && this.container) this.world.resize(this.container);
  };

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    for (const key of Controller.MODEL_KEYS) {
      const lower = key[0].toLowerCase() + key.slice(1);
      Object.defineProperty(self, key, {
        get: () => model[lower],
        set: (val: unknown) => { model[lower] = val; },
      });
    }
  }

  /** 回调注册表(d8 §4.3):方法名 → controller 方法;表达式引擎按名查找,缺失 warn 跳过不中断 */
  Callbacks: Record<string, (...args: unknown[]) => unknown> = {
    consoleLog: (...args: unknown[]) => { console.log("[DTWIN callback]", ...args); },
    loadFactory: () => this.LoadFactory(),
  };

  /** 注册表访问器(注入引擎,避免引擎 import 控制器) */
  readonly GetCallback = (name: string): ((...args: unknown[]) => unknown) | undefined => this.Callbacks[name];

  /** 大屏装载:引擎建立 → 配置校验 → 渲染循环 → 园区 prefab → 总览落位。幂等(重复调用直接返回) */
  async Mount(container: HTMLElement): Promise<void> {
    if (this.world) return;
    this.world = TwinWorld.create(container);
    if (!this.world) {
      this.Error = "当前环境不支持 WebGL,无法渲染 3D 场景";
      return;
    }
    this.container = container;
    const parsed = parseConfig(factorySetting);
    if (!parsed.ok) {
      for (const e of parsed.errors) console.error(`[DTWIN] 配置校验失败: ${e}`);
      this.Error = "关注梯度配置校验失败(详见控制台)";
      return;
    }
    this.config = parsed.config;
    window.addEventListener("resize", this.onWindowResize);
    // 总览位姿先行(root 配置;root 局部 = 世界):渲染循环启动前相机必须处于合法位姿——
    // OrbitControls.update() 对零距离 offset(相机与 target 重合)解球坐标会产生 NaN 并永久污染相机
    const cfg = this.config;
    const target = new THREE.Vector3(cfg?.focus?.x ?? 0, cfg?.focus?.y ?? 3, cfg?.focus?.z ?? 0);
    const position = new THREE.Vector3(cfg?.camera?.position?.x ?? 55, cfg?.camera?.position?.y ?? 40, cfg?.camera?.position?.z ?? 55);
    const pose: CameraPose = { target, position, distance: cfg?.camera?.distance, angle: cfg?.camera?.angle };
    this.world.rig.applyLimits(pose);
    this.world.camera.position.copy(position);
    this.world.rig.controls.target.copy(target);
    this.world.start();

    this.Loading = true;
    try {
      await this.LoadFactory();
      this.Ready = true;
    } finally {
      this.Loading = false;
    }
  }

  /** 卸载引擎(页面离开);保留数据态(非清理链语义) */
  Unmount(): void {
    window.removeEventListener("resize", this.onWindowResize);
    this.world?.dispose();
    this.world = null;
    this.container = null;
  }

  /** 园区 prefab 装载(幂等):建筑/楼层/车间随园区一次性加载(决议 6,无需逐级 init_func)。
   *  root init_func 的目标方法——步骤④起经 init_func 时序触发,当前由 Mount 直调 */
  async LoadFactory(): Promise<void> {
    if (!this.world || this.factoryLoaded) return;
    const root = await instantiatePrefab("factory.json");
    this.world.instanceRoot.add(root);
    this.factoryLoaded = true;
  }

  /** 返回上级关注节点(d8 步骤③实现:出栈 + 相机缓动回父视角 + 收起下级);当前占位(菜单链路先行) */
  Back(): void {
    // 步骤③:focus 状态机出栈 + rig.flyTo 父位姿 + 三态可见性重算
  }

  /** 会话清理(r26 清理链,决议 22):引擎销毁 + Model 数据态归零——登出/会话失效/切换账号时由 ResetAll() 调用 */
  Reset(): void {
    this.Unmount();
    this.Loading = false;
    this.Error = "";
    this.Ready = false;
    this.Path = [];
    this.config = null;
    this.factoryLoaded = false;
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    }
  }
});

export default Controller;
