// 数字孪生域 Controller(MVC,d8):大屏装载编排(引擎/配置/prefab)、关注梯度状态机(下钻/回退/hover)、
// 回调注册表(园区/设备/材料动态装载 + 状态刷新)、状态联动与动画、指针事件接线、轮询、会话清理。
// 引擎不 import 本控制器——回调经注册表注入(依赖倒置);配置(assets/setting)是模型与代码唯一粘合点。
import * as THREE from "three";

import type { CameraPose } from "../engine/camera-rig";
import type { Equipment, Material } from "../../../../Server/core";
import type { FocusEntry, StackFrame } from "../engine/focus";
import type { TwinNodeConfig } from "../engine/types";

import factorySetting from "../assets/setting/factory.json";
import { runExpression } from "../engine/callback-expr";
import { computeVisibility, applyVisibility, resolveEntries } from "../engine/focus";
import { Outliner } from "../engine/highlight";
import { instantiatePrefab } from "../engine/loader";
import { Picker } from "../engine/picker";
import { locateByName } from "../engine/scene-locator";
import { parseConfig, type TwinConfig } from "../engine/types";
import { TwinWorld } from "../engine/world";
import { Animator } from "../engine/animator";

import { QueryEquipments, QueryMaterials } from "../apis";
import Model from "./model";

/** 演示映射(d8 §6):设备 → 车间槽位(设备在车间内的局部摆放);后续换真映射时只动这里 */
const EQUIPMENT_SLOTS = [
  { id: "EQ-001", workshop: "Building_A_WS_1", offset: [-2, 0, -1.2] },
  { id: "EQ-002", workshop: "Building_A_WS_2", offset: [-2, 0, -1.2] },
  { id: "EQ-003", workshop: "Building_B_WS_1", offset: [-2, 0, -1.2] },
] as const;

const POLL_INTERVAL_MS = 10000;

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;
  Ready = Model.Inst.Ready;
  Path = Model.Inst.Path;
  Equipments = Model.Inst.Equipments;

  /** 需代理到 Model 的键(显式列表——本控制器另有引擎私有字段,不能用属性名遍历代理) */
  private static MODEL_KEYS = ["Loading", "Error", "Ready", "Path", "Equipments"] as const;

  private world: TwinWorld | null = null;
  private container: HTMLElement | null = null;
  private config: TwinConfig | null = null;
  private factoryLoaded = false;
  private equipmentsLoaded = false;
  private materialsLoaded = false;

  /** 关注栈(root 起);picker/outliner 与之联动;hover 去重(引用比较) */
  private stack: StackFrame[] = [];
  private picker = new Picker();
  private outliner = new Outliner();
  private lastHover: FocusEntry | null = null;

  /** 状态联动:设备 id → 场景实例;配置节点 → 动态子名单(设备/材料,运行期注册) */
  private animator = new Animator();
  private deviceObjects = new Map<string, THREE.Object3D>();
  private deviceConfigs = new Map<string, TwinNodeConfig>();
  private dynamicChildren = new Map<TwinNodeConfig, TwinNodeConfig[]>();
  private pollTimer = 0;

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
    loadEquipments: () => this.LoadEquipments(),
    loadMaterials: () => this.LoadMaterials(),
    refreshStatus: () => this.RefreshStatus(),
  };

  /** 注册表访问器(注入引擎,避免引擎 import 控制器) */
  readonly GetCallback = (name: string): ((...args: unknown[]) => unknown) | undefined => this.Callbacks[name];

  /** 大屏装载:引擎建立 → 配置校验 → 总览落位 → 渲染循环 → root init_func(园区)→ 名单解析 → 轮询。幂等 */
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
    this.world.scene.add(this.outliner.group);
    this.world.addFrameHook((delta) => this.animator.update(delta));
    this.world.addFrameHook(() => this.outliner.sync());
    this.world.start();

    this.Loading = true;
    try {
      // root init_func(d8 决议 6):园区装载走配置回调(时序与子级一致);失败判定 = 装载标记未置位
      if (cfg?.init_func) await runExpression(cfg.init_func, this.GetCallback);
      if (!this.factoryLoaded) {
        this.Error = "场景加载失败(详见控制台)";
        return;
      }
      // root 关注帧:查找范围 = 整个场景,名单 = 配置树顶层
      this.stack = [{ config: cfg!, object: this.world.scene, pose, entries: [] }];
      this.stack[0]!.entries = resolveEntries(this.stack[0]!, this.dynamicChildren.get(cfg!));
      this.ApplyVisibility();
      this.Path = [];
      this.Ready = true;
      this.StartPolling();
    } finally {
      this.Loading = false;
    }
  }

  /** 卸载引擎(页面离开):场景对象随 world 销毁,装载/场景态归零(重进重载);快照等数据态保留 */
  Unmount(): void {
    window.removeEventListener("resize", this.onWindowResize);
    this.StopPolling();
    this.world?.dispose();
    this.world = null;
    this.container = null;
    this.stack = [];
    this.outliner.hide();
    this.lastHover = null;
    this.factoryLoaded = false;
    this.equipmentsLoaded = false;
    this.materialsLoaded = false;
    this.deviceObjects.clear();
    this.deviceConfigs.clear();
    this.dynamicChildren.clear();
    this.animator.clear();
  }

  /** 园区 prefab 装载(幂等):建筑/楼层/车间随园区一次性加载(决议 6,无需逐级 init_func)。
   *  root init_func 的目标方法 */
  async LoadFactory(): Promise<void> {
    if (!this.world || this.factoryLoaded) return;
    const root = await instantiatePrefab("factory.json");
    this.world.instanceRoot.add(root);
    this.factoryLoaded = true;
  }

  /** 设备动态装载(d8 决议 6,车间 init_func 目标方法):读服务端快照 → prefab 实例化 → 挂车间 →
   *  注册动态名单(车间配置 += 设备配置);幂等。设备配置带 init_func=loadMaterials()(进入设备时载材料) */
  async LoadEquipments(): Promise<void> {
    if (!this.world || this.equipmentsLoaded) return;
    const result = await QueryEquipments();
    if (result.code !== 0) {
      console.error("[DTWIN] 设备快照获取失败:", result);
      return;
    }
    const equipments = result.data as Equipment[];
    // 车间配置节点索引(配置树遍历;车间名含 _WS_)
    const workshopCfgs = new Map<string, TwinNodeConfig>();
    const walk = (node: TwinNodeConfig): void => {
      for (const child of node.children ?? []) {
        if (child.name?.includes("_WS_")) workshopCfgs.set(child.name, child);
        walk(child);
      }
    };
    walk(this.config!);
    for (const eq of equipments) {
      const slot = EQUIPMENT_SLOTS.find((s) => s.id === eq.id);
      if (!slot) continue; // 演示映射外的设备不上屏(扩展时补 slot)
      const wsCfg = workshopCfgs.get(slot.workshop);
      const wsObject = locateByName(this.world.scene, slot.workshop) as THREE.Object3D | null;
      if (!wsCfg || !wsObject) {
        console.error(`[DTWIN] 车间不存在,设备未上屏: ${slot.workshop}`);
        continue;
      }
      const instance = await instantiatePrefab("equipment.json");
      instance.name = eq.id;
      instance.position.set(...slot.offset);
      wsObject.add(instance);
      this.deviceObjects.set(eq.id, instance);
      const eqCfg: TwinNodeConfig = {
        name: eq.id,
        binding: { resource: "equipments", id: eq.id },
        init_func: "loadMaterials()", // 决议 6:进入设备时读服务端动态加载材料
        children: [],
      };
      this.deviceConfigs.set(eq.id, eqCfg);
      const list = this.dynamicChildren.get(wsCfg) ?? [];
      list.push(eqCfg);
      this.dynamicChildren.set(wsCfg, list);
    }
    this.equipmentsLoaded = true;
    // 装载即同步一次状态动画(设备初始 idle/occupied/maintenance 直接呈现)
    await this.RefreshStatus();
    this.ApplyVisibility();
  }

  /** 材料动态装载(d8 决议 6,设备 init_func 目标方法):读物料快照 → 每台已载设备旁挂一箱原料 →
   *  注册动态名单(设备配置 += 材料配置);幂等 */
  async LoadMaterials(): Promise<void> {
    if (!this.world || this.materialsLoaded) return;
    const result = await QueryMaterials();
    if (result.code !== 0) {
      console.error("[DTWIN] 物料快照获取失败:", result);
      return;
    }
    const materials = result.data as Material[];
    const raw = materials.find((m) => m.type === "raw"); // 演示:一箱原料(取第一种原料)
    for (const [eqId, eqObject] of this.deviceObjects) {
      if (!raw) break;
      const mat = await instantiatePrefab("material.json");
      mat.name = `MAT_${raw.code}_${eqId}`;
      mat.position.set(1.3, 0, 0.4);
      eqObject.add(mat);
      const eqCfg = this.deviceConfigs.get(eqId)!;
      eqCfg.children = [
        { name: mat.name, binding: { resource: "materials", id: raw.code }, children: [] },
      ];
    }
    this.materialsLoaded = true;
  }

  /** 状态刷新(refreshStatus 回调 + 轮询体):拉设备快照 → 逐台应用视觉(材质/动画) */
  async RefreshStatus(): Promise<void> {
    const result = await QueryEquipments();
    if (result.code !== 0) return;
    const equipments = result.data as Equipment[];
    this.Equipments = equipments;
    for (const eq of equipments) {
      const obj = this.deviceObjects.get(eq.id);
      if (obj) this.animator.apply(eq.id, eq.status, obj);
    }
  }

  private StartPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = window.setInterval(() => { void this.RefreshStatus(); }, POLL_INTERVAL_MS);
  }

  private StopPolling(): void {
    if (this.pollTimer) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = 0;
    }
  }

  // ── 关注梯度(d8 §5) ──

  /** 三态可见性应用 + 拾取注册表同步 */
  private ApplyVisibility(): void {
    if (!this.world) return;
    const sets = computeVisibility(this.stack);
    applyVisibility(this.world.scene, sets);
    const top = this.stack[this.stack.length - 1]!;
    this.picker.rebuild(top.entries);
    this.outliner.hide(); // 关注变化后 hover 失效,lastHover 不清——引用已失效,下次 move 自然重触发
  }

  /** 下钻(d8 §4.2 时序):①init_func 等待执行(Loading,失败中止)→ ②相机缓动 + 三态切换 → ③click_callback 并行 */
  async FocusByName(name: string): Promise<void> {
    if (!this.world || this.world.rig.IsFlying) return;
    const top = this.stack[this.stack.length - 1]!;
    const entry = top.entries.find((e) => e.config.name === name);
    if (!entry) {
      console.error(`[DTWIN] 关注目标不在当前名单: ${name}`);
      return;
    }
    // ① init_func 前置(设备/材料等需读服务端动态加载);失败 → 中止下钻(层级保持)
    if (entry.config.init_func) {
      this.Loading = true;
      try {
        await runExpression(entry.config.init_func, this.GetCallback);
      } finally {
        this.Loading = false;
      }
    }
    const frame: StackFrame = { config: entry.config, object: entry.object, pose: entry.pose, entries: [] };
    frame.entries = resolveEntries(frame, this.dynamicChildren.get(frame.config)); // 下一级名单(含动态注册的设备/材料)
    this.stack.push(frame);
    this.ApplyVisibility(); // 先切换可见性(飞行期间场景即为目标层级)
    this.Path = [...this.Path, name];
    // ② 相机缓动
    await this.world.rig.flyTo(entry.pose);
    // ③ click_callback:并行执行,不阻塞(失败不中断)
    if (entry.config.click_callback) void runExpression(entry.config.click_callback, this.GetCallback);
  }

  /** 返回上级:出栈 + 相机缓动回父视角 + 三态重算;root 层无效 */
  async Back(): Promise<void> {
    if (!this.world || this.world.rig.IsFlying || this.stack.length <= 1) return;
    this.stack.pop();
    const top = this.stack[this.stack.length - 1]!;
    this.ApplyVisibility();
    this.Path = this.Path.slice(0, -1);
    await this.world.rig.flyTo(top.pose);
  }

  // ── 指针事件(Screen.vue 冒泡到 canvas 宿主容器,ndc 换算经 renderer canvas rect)──

  private NdcOf(ev: { clientX: number; clientY: number }): { x: number; y: number } | null {
    if (!this.world) return null;
    const rect = this.world.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((ev.clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  /** hover:进入可关注项时高亮 + 触发 hover_callback(引用去重,同名不重复触发);缓动期间忽略 */
  HandlePointerMove(ev: { clientX: number; clientY: number }): void {
    if (!this.world || this.world.rig.IsFlying) return;
    const ndc = this.NdcOf(ev);
    if (!ndc) return;
    const entry = this.picker.pick(this.world.camera, ndc);
    if (entry === this.lastHover) return;
    this.lastHover = entry;
    if (entry) {
      this.outliner.show(entry);
      if (entry.config.hover_callback) void runExpression(entry.config.hover_callback, this.GetCallback);
    } else {
      this.outliner.hide();
    }
  }

  /** click:可关注项下钻;名单外点击无动作 */
  HandleClick(ev: { clientX: number; clientY: number }): void {
    if (!this.world || this.world.rig.IsFlying) return;
    const ndc = this.NdcOf(ev);
    if (!ndc) return;
    const entry = this.picker.pick(this.world.camera, ndc);
    if (entry?.config.name) void this.FocusByName(entry.config.name);
  }

  /** 右键 = 返回上级(决议:d8 §5.1) */
  HandleContextMenu(): void {
    void this.Back();
  }

  /** 会话清理(r26 清理链,决议 22):引擎销毁 + Model 数据态归零——登出/会话失效/切换账号时由 ResetAll() 调用 */
  Reset(): void {
    this.Unmount();
    this.Loading = false;
    this.Error = "";
    this.Ready = false;
    this.Path = [];
    this.Equipments = [];
    this.config = null;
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
