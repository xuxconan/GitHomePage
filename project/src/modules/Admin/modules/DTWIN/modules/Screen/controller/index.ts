// 数字孪生域 Controller(MVC v2,d8 二阶段):配置驱动的九时机回调编排、方法契约实现、
// 关注层状态机(点击进层守卫/右键返回)、动态装载(模型根名+序号,顺序↔数据列表)、状态联动轮询、会话清理。
// 引擎不 import 本控制器——回调经注册表注入(依赖倒置);配置(assets/setting)是模型与代码唯一粘合点。
// 编排时序(d8 配置规则 3/5):点击 → click(守卫,报错不进层)→ dive_to → leave → dive_from → enter → 相机 orbit;
// 返回 → back_to → leave → back_from → enter → orbit(返回方向沿链继承)。
import * as THREE from "three";

import type { CameraPose } from "../engine/camera-rig";
import type { Equipment, InventoryItem, Material, WorkOrder } from "../../../../Server/core";
import type { ExprVars } from "../engine/callback-expr";
import type { TwinSetting } from "../engine/schema";
import type { FullOrbit, Vec3 } from "../engine/orbit";

import factorySetting from "../assets/setting/factory.json";
import { runExpression } from "../engine/callback-expr";
import { Outliner } from "../engine/highlight";
import { instantiatePrefab } from "../engine/loader";
import { resolveGroupNodes, type GroupBinding } from "../engine/matcher";
import { resolveOrbitOnBack, resolveOrbitOnEnter, type ChainFrameOrbit, type OrbitResolveContext, type ResolvedOrbit } from "../engine/orbit";
import { parseSetting, type ConfigGroup as ParsedGroup } from "../engine/schema";
import { Picker } from "../engine/picker";
import { locate as locateNode, setSubtreeOpacity, setSubtreeVisible } from "../engine/tree-ops";
import { TwinWorld } from "../engine/world";
import { Animator } from "../engine/animator";

import { QueryEmployees, QueryEquipments, QueryInventoryItems, QueryMaterials, QueryWorkOrders } from "../apis";
import Model, { ScreenUi } from "./model";
import type { EquipmentCardState, LeftPanelState } from "./model";

const POLL_INTERVAL_MS = 10000;
const EQUIPMENT_PREFAB_KEY = "Equipment";
const EMPLOYEE_PREFAB_KEY = "Employee";
/** 仓库/宿舍容纳上限(领域无此概念,演示常量;将来领域扩展后由接口提供) */
const DEMO_CAPACITY = 500;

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
  private setting: TwinSetting | null = null;
  private factoryLoaded = false;

  /** 关注层栈(root 起,栈顶 = 当前焦点层) */
  private stack: Array<{ group: ParsedGroup; node: THREE.Object3D | null }> = [];
  private picker = new Picker();
  private outliner = new Outliner();
  private animator = new Animator();
  private lastHover: { id: string; node: THREE.Object3D } | null = null;

  /** 动态实例槽(模型根节点名+序号;顺序 ↔ 数据列表一一对应) */
  private equipmentSlots: Array<{ name: string; object: THREE.Object3D; data: Equipment }> = [];
  private materialSlots: Array<{ name: string; object: THREE.Object3D; data: Material }> = [];
  private productSlots: Array<{ name: string; object: THREE.Object3D; data: Material }> = [];
  private employeeSlots: Array<{ name: string; object: THREE.Object3D; data: { id: string; displayName: string } }> = [];
  private equipmentsLoaded = false;
  private materialsLoaded = false;
  private productsLoaded = false;
  private employeesLoaded = false;
  private initialSnapshot: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private pollTimer = 0;
  private workOrders: WorkOrder[] = [];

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

  // ── 基础上下文 ──

  private get scene(): THREE.Scene | null {
    return this.world?.scene ?? null;
  }

  /** 表达式变量:PREFAB_MAP 恒注入;NODE/MOUSE_POS 由事件上下文补充 */
  private baseVars(): ExprVars {
    return { PREFAB_MAP: this.setting?.prefab_map ?? {} };
  }

  private hitVars(node: THREE.Object3D): ExprVars {
    return { ...this.baseVars(), NODE: node, MOUSE_POS: { ...ScreenUi.mousePos } };
  }

  /** 时机回调执行:无回调 = 直接通过;失败 = console + false(规则 3:报错不往下执行) */
  private async RunExpr(src: string | undefined, vars: ExprVars, when: string): Promise<boolean> {
    if (!src) return true;
    const r = await runExpression(src, this.GetCallback, vars);
    if (!r.ok) console.error(`[DTWIN] ${when} 回调失败,按规则停止后续动作`);
    return r.ok;
  }

  /** orbit 上下文:NODE = 当前触发实例;名字定位 = 全局 BFS */
  private orbitCtx(currentNode: THREE.Object3D | null): OrbitResolveContext {
    return {
      currentNode,
      locate: (name: string) => (this.scene ? locateNode(this.scene, name) : null),
      toWorld: (nodeObj: unknown, offset: Vec3) =>
        (nodeObj as THREE.Object3D).localToWorld(new THREE.Vector3(offset.x, offset.y, offset.z)),
    };
  }

  // ── 回调注册表(方法契约 v2,见配置"通用方法定义") ──

  Callbacks: Record<string, (...args: unknown[]) => unknown> = {
    consoleLog: (...args: unknown[]) => { console.log("[DTWIN callback]", ...args); },

    loadPrefab: (prefabName: unknown, parentName: unknown) => this.LoadPrefab(String(prefabName), parentName === null ? null : String(parentName)),

    loadEquipments: (parentName: unknown, containerName: unknown) =>
      this.LoadDynamic("equipments", parentName === null ? null : String(parentName), containerName === null ? null : String(containerName)),
    loadMaterials: (parentName: unknown, containerName: unknown) =>
      this.LoadDynamic("materials", parentName === null ? null : String(parentName), containerName === null ? null : String(containerName)),
    loadProducts: (parentName: unknown, containerName: unknown) =>
      this.LoadDynamic("products", parentName === null ? null : String(parentName), containerName === null ? null : String(containerName)),
    loadEmployees: (parentName: unknown, containerName: unknown) =>
      this.LoadDynamic("employees", parentName === null ? null : String(parentName), containerName === null ? null : String(containerName)),

    hideTree: (rootName: unknown) => {
      if (!this.scene || !setSubtreeVisible(this.scene, rootName as string | THREE.Object3D, false)) throw new Error(`hideTree 失败: ${String(rootName)}`);
    },
    showTree: (rootName: unknown) => {
      if (!this.scene || !setSubtreeVisible(this.scene, rootName as string | THREE.Object3D, true)) throw new Error(`showTree 失败: ${String(rootName)}`);
    },
    translucent: (rootName: unknown, alpha?: unknown) => {
      const a = alpha === undefined ? 1 : Number(alpha);
      if (!this.scene || !setSubtreeOpacity(this.scene, rootName as string | THREE.Object3D, a)) throw new Error(`translucent 失败: ${String(rootName)}`);
    },

    highlight: (node: unknown, color?: unknown) => {
      this.outliner.show(node as THREE.Object3D, color === undefined || color === null ? undefined : String(color));
    },

    showLabel: (text: unknown, mousePos: unknown, node?: unknown) => {
      if (text === null || text === undefined || mousePos === null || mousePos === undefined) {
        ScreenUi.label = null;
        return;
      }
      let label = typeof text === "string" ? text : JSON.stringify(text);
      // 动态信息(契约三参形态:传 NODE 时补数据名——如 "原材料 · 原材料A")
      if (node !== undefined && node !== null) {
        const dataName = this.DataNameOf(node as THREE.Object3D);
        if (dataName) label = `${label} · ${dataName}`;
      }
      ScreenUi.label = { text: label };
    },

    showMaterialInfo: (mousePos: unknown, node?: unknown) => {
      if (mousePos === null || mousePos === undefined || node === undefined) {
        ScreenUi.label = null;
        return;
      }
      const slot = [...this.materialSlots, ...this.productSlots].find((s) => s.name === (node as THREE.Object3D).name);
      const data = slot?.data;
      const kind = slot ? (slot.data.type === "raw" ? "原材料" : "成品") : "物料";
      ScreenUi.label = { text: data ? `${kind} ${data.name}\n${kind === "原材料" ? "采购基准价" : "固定售价"}:${data.price}` : (node as THREE.Object3D).name };
    },
    showProductInfo: (mousePos: unknown, node?: unknown) => {
      if (mousePos === null || mousePos === undefined || node === undefined) {
        ScreenUi.label = null;
        return;
      }
      const slot = this.productSlots.find((s) => s.name === (node as THREE.Object3D).name);
      ScreenUi.label = { text: slot ? `成品 ${slot.data.name}\n固定售价:${slot.data.price}` : (node as THREE.Object3D).name };
    },
    showEmployeeInfo: (mousePos: unknown, node?: unknown) => {
      if (mousePos === null || mousePos === undefined || node === undefined) {
        ScreenUi.label = null;
        return;
      }
      const slot = this.employeeSlots.find((s) => s.name === (node as THREE.Object3D).name);
      ScreenUi.label = { text: slot ? `雇员 ${slot.data.displayName}` : (node as THREE.Object3D).name };
    },

    showEquipmentBasic: (mousePos: unknown, node?: unknown) => {
      if (mousePos === null || mousePos === undefined || node === undefined) {
        ScreenUi.equipmentBasic = null;
        return;
      }
      ScreenUi.equipmentBasic = this.EquipmentCardOf(node as THREE.Object3D, false, mousePos as { x: number; y: number });
    },
    showEquipmentInfo: async (mousePos: unknown, node?: unknown) => {
      if (mousePos === null || mousePos === undefined || node === undefined) {
        ScreenUi.equipmentInfo = null;
        return;
      }
      await this.EnsureWorkOrders(); // 详情卡的生产信息(工单/进度);拉取失败时工单字段保持空
      ScreenUi.equipmentInfo = this.EquipmentCardOf(node as THREE.Object3D, true, mousePos as { x: number; y: number });
    },

    showMaterialInventoryInfo: (show: unknown) => { void this.ToggleInventoryPanel("material", show); },
    showProductInventoryInfo: (show: unknown) => { void this.ToggleInventoryPanel("product", show); },
    showEmployeeDormitoryInfo: (show: unknown) => { void this.ToggleDormitoryPanel(show); },

    refreshStatus: () => this.RefreshStatus(),
  };

  /** 注册表访问器(注入引擎,避免引擎 import 控制器) */
  readonly GetCallback = (name: string): ((...args: unknown[]) => unknown) | undefined => this.Callbacks[name];

  // ── 装载(d8 决议 6:配置 init_func/dive_from 声明加载时机;方法幂等;数据经接口,失败 throw → 守卫拦截) ──

  /** 园区 prefab(根 init_func):挂到场景;Factory 名字置装载标记 */
  private async LoadPrefab(prefabName: string, parentName: string | null): Promise<void> {
    if (!this.world || !this.setting) return;
    const file = this.setting.prefab_map?.[prefabName];
    if (!file) throw new Error(`prefab_map 中没有 ${prefabName} 的文件映射`);
    const instance = await instantiatePrefab(file);
    instance.name = prefabName;
    const parent = parentName ? locateNode(this.scene!, parentName) : this.world.instanceRoot;
    if (!parent) throw new Error(`挂载父节点不存在: ${parentName}`);
    parent.add(instance);
    if (prefabName === "Factory") this.factoryLoaded = true;
  }

  /**
   * 动态装载总入口(设备/材料/产品/员工):读服务端数据 → prefab 按序实例化 → 容器容纳量排布。
   * 命名 = 模型根节点名 + 序号(Equipment1..N,决议 B2);**实例顺序 ↔ 数据列表顺序一一对应**(数据 id 只在数据中)。
   * 失败(权限/网络)throw → 回调链中止 → click 守卫不进层(越权防护)。
   */
  private async LoadDynamic(kind: "equipments" | "materials" | "products" | "employees", parentName: string | null, containerName: string | null): Promise<void> {
    if (!this.world || !this.setting) return;
    const loaded =
      kind === "equipments" ? this.equipmentsLoaded :
      kind === "materials" ? this.materialsLoaded :
      kind === "products" ? this.productsLoaded : this.employeesLoaded;
    if (loaded) return;

    const parent = parentName ? locateNode(this.scene!, parentName) : this.world.instanceRoot;
    if (!parent) throw new Error(`挂载父节点不存在: ${parentName}`);
    const container = containerName ? locateNode(this.scene!, containerName) : null;

    switch (kind) {
      case "equipments": {
        const r = await QueryEquipments();
        if (r.code !== 0) throw new Error(`设备数据获取失败: code=${r.code}`);
        const list = r.data as Equipment[];
        this.Equipments = list;
        const prefabKey = EQUIPMENT_PREFAB_KEY;
        let previous: THREE.Object3D | null = null;
        for (let i = 0; i < list.length; i++) {
          const inst = await instantiatePrefab(this.prefabFileOf(prefabKey));
          inst.name = `${prefabKey}${i + 1}`; // 模型根节点名+序号(决议 B2)
          parent.add(inst);
          if (i > 0 && previous) this.PlaceBeside(inst, previous); // 顺序排布:第 i 台挨着第 i-1 台
          previous = inst;
          this.equipmentSlots.push({ name: inst.name, object: inst, data: list[i]! });
          this.animator.apply(inst.name, list[i]!.status, inst); // 装载即同步状态(3-1 动画/灰度)
        }
        void container; // 容器容纳量:设备沿自身尺寸线性排布(容器为空节点时 Box3 无界,故用"挨着上一台"策略)
        this.equipmentsLoaded = true;
        await this.RefreshStatus();
        this.ApplyPickSet();
        return;
      }
      case "materials":
      case "products": {
        const matR = await QueryMaterials();
        if (matR.code !== 0) throw new Error(`物料数据获取失败: code=${matR.code}`);
        const invR = await QueryInventoryItems();
        if (invR.code !== 0) throw new Error(`库存数据获取失败: code=${invR.code}`);
        const materials = matR.data as Material[];
        const inventory = invR.data as InventoryItem[];
        const wanted = materials.filter((m) => {
          if (kind === "materials" && m.type !== "raw") return false;
          if (kind === "products" && m.type !== "finished") return false;
          return (inventory.find((row) => row.materialCode === m.code)?.qty ?? 0) > 0; // 有库存才上货架
        });
        let previous: THREE.Object3D | null = null;
        for (const m of wanted) {
          const inst = await instantiatePrefab(this.prefabFileOf(m.code));
          inst.name = `${kind === "materials" ? "Material" : "Product"}_${m.code}`;
          parent.add(inst);
          if (previous) this.PlaceBeside(inst, previous);
          previous = inst;
          (kind === "materials" ? this.materialSlots : this.productSlots).push({ name: inst.name, object: inst, data: m });
        }
        if (kind === "materials") this.materialsLoaded = true;
        else this.productsLoaded = true;
        this.ApplyPickSet();
        return;
      }
      case "employees": {
        const r = await QueryEmployees();
        if (r.code !== 0) throw new Error(`员工数据获取失败: code=${r.code}`);
        const list = r.data as { id: string; displayName: string }[];
        let previous: THREE.Object3D | null = null;
        for (let i = 0; i < list.length; i++) {
          const inst = await instantiatePrefab(this.prefabFileOf(EMPLOYEE_PREFAB_KEY));
          inst.name = `${EMPLOYEE_PREFAB_KEY}${i + 1}`;
          parent.add(inst);
          if (previous) this.PlaceBeside(inst, previous);
          previous = inst;
          this.employeeSlots.push({ name: inst.name, object: inst, data: list[i]! });
        }
        this.employeesLoaded = true;
        this.ApplyPickSet();
        return;
      }
    }
  }

  private prefabFileOf(key: string): string {
    const file = this.setting?.prefab_map?.[key];
    if (!file) throw new Error(`prefab_map 中没有 ${key} 的文件映射`);
    return file;
  }

  /** 容器容纳量排布(决议:按容器容纳量摆下尽量多的模型):沿容器局部 X 轴按模型宽度+间距排布 */
  private PlaceBeside(inst: THREE.Object3D, previous: THREE.Object3D): void {
    const box = new THREE.Box3().setFromObject(previous);
    const width = Math.max(0.1, box.getSize(new THREE.Vector3()).x);
    inst.position.copy(previous.position);
    inst.position.x += width + 0.4;
  }

  // ── 装载与状态刷新 ──

  async Mount(container: HTMLElement): Promise<void> {
    if (this.world) return;
    this.world = TwinWorld.create(container);
    if (!this.world) {
      this.Error = "当前环境不支持 WebGL,无法渲染 3D 场景";
      return;
    }
    this.container = container;
    const parsed = parseSetting(factorySetting);
    if (!parsed.ok) {
      for (const e of parsed.errors) console.error(`[DTWIN] 配置校验失败: ${e}`);
      this.Error = "关注梯度配置校验失败(详见控制台)";
      return;
    }
    this.setting = parsed.setting;
    window.addEventListener("resize", this.onWindowResize);
    // 初始相机快照(world 构造已落安全位姿):root orbit 未配置时,返回链的 position/target 兜底(3-5)
    this.initialSnapshot = {
      position: this.world.camera.position.clone(),
      target: this.world.rig.controls.target.clone(),
    };
    this.world.scene.add(this.outliner.group);
    this.world.addFrameHook((delta) => this.animator.update(delta));
    this.world.addFrameHook(() => this.outliner.sync());
    this.world.start();

    this.Loading = true;
    try {
      // root init_func(顶层专属,读取配置后立即执行):加载整个模型
      if (this.setting.init_func) {
        const ok = await this.RunExpr(this.setting.init_func, this.baseVars(), "init_func");
        if (!ok || !this.factoryLoaded) {
          this.Error = "场景加载失败(详见控制台)";
          return;
        }
      }
      // root 帧 + root.enter(顶层在加载完模型后立即触发)
      this.stack = [{ group: this.setting, node: null }];
      if (this.setting.callbacks?.enter) await this.RunExpr(this.setting.callbacks.enter, this.baseVars(), "root.enter");
      this.ApplyPickSet();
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
    this.productsLoaded = false;
    this.employeesLoaded = false;
    this.equipmentSlots = [];
    this.materialSlots = [];
    this.productSlots = [];
    this.employeeSlots = [];
    this.animator.clear();
    this.ClearInfoStates();
  }

  // ── 状态联动(决议:轮询 + 手动刷新;动画/灰度随设备状态变化) ──

  /** 状态刷新(refreshStatus 回调 + 轮询体):拉设备快照 → 逐台应用视觉 */
  async RefreshStatus(): Promise<void> {
    const r = await QueryEquipments();
    if (r.code !== 0) return;
    const equipments = r.data as Equipment[];
    this.Equipments = equipments;
    // 顺序对应:快照列表顺序 ↔ 设备实例槽顺序(决议 B2)
    for (let i = 0; i < this.equipmentSlots.length; i++) {
      const slot = this.equipmentSlots[i]!;
      const eq = equipments[i];
      if (eq) this.animator.apply(slot.name, eq.status, slot.object);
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

  // ── 关注层状态机(九时机编排) ──

  /** 当前焦点层的下层拾取绑定:下层各配置组的节点集合(规则 7:拾取只含下一层配置组节点及其子树) */
  private ApplyPickSet(): void {
    if (!this.world) return;
    const top = this.stack[this.stack.length - 1];
    const bindings: GroupBinding<THREE.Object3D>[] = [];
    for (const child of top?.group.children ?? []) {
      if (!child.node_name) continue;
      bindings.push({ id: child.node_name, nodes: new Set(resolveGroupNodes<THREE.Object3D>(this.world.scene, child.node_name)) });
    }
    this.picker.rebuild(bindings);
    this.outliner.hide();
    this.lastHover = null;
    ScreenUi.label = null; // 关注变化后悬停标签随之消失
  }

  /** orbit 前进应用:position/target 存在 → 缓动聚焦;仅 distance/angle → 只更新限制;空 → 保持(相机不动) */
  private ApplyOrbitEnter(group: ParsedGroup, node: THREE.Object3D | null): void {
    if (!this.world) return;
    const resolved: ResolvedOrbit = resolveOrbitOnEnter(group.orbit, this.orbitCtx(node));
    const hasFocus = resolved.position && resolved.target;
    if (hasFocus) {
      const pose: CameraPose = {
        position: resolved.position!,
        target: resolved.target!,
        ...(resolved.distance ? { distance: resolved.distance } : {}),
        ...(resolved.angle ? { angle: resolved.angle } : {}),
      };
      void this.world.rig.flyTo(pose);
    } else if (resolved.distance || resolved.angle) {
      this.world.rig.applyLimits({ ...(resolved.distance ? { distance: resolved.distance } : {}), ...(resolved.angle ? { angle: resolved.angle } : {}) });
    }
  }

  /** 点击(焦点在当前层,点击下层配置组节点):先 click 守卫(报错不进层,规则 3/越权防护),通过才进入 */
  private async HandleClickHit(hit: { id: string; node: THREE.Object3D }): Promise<void> {
    const top = this.stack[this.stack.length - 1]!;
    const childGroup = top.group.children?.find((g) => g.node_name === hit.id);
    if (!childGroup) return;
    const vars = this.hitVars(hit.node);
    if (childGroup.callbacks?.click) {
      const ok = await runExpression(childGroup.callbacks.click, this.GetCallback, vars);
      if (!ok) {
        console.error(`[DTWIN] click 回调失败,不进入下一层: ${hit.id}`);
        return;
      }
    }
    await this.DiveInto(childGroup, hit.node, vars);
  }

  /** 下钻编排:dive_to → leave → dive_from → enter → orbit(链上失败即停,规则 3;
   *  enter 是进层链的最后一步——失败只记录,层切换状态(Path/拾取集)照常完成,避免半状态) */
  private async DiveInto(childGroup: ParsedGroup, node: THREE.Object3D, vars: ExprVars): Promise<void> {
    const top = this.stack[this.stack.length - 1]!;
    if (!(await this.RunExpr(top.group.callbacks?.dive_to, vars, `${top.group.node_name}.dive_to`))) return;
    if (!(await this.RunExpr(top.group.callbacks?.leave, vars, `${top.group.node_name}.leave`))) return;
    if (!(await this.RunExpr(childGroup.callbacks?.dive_from, vars, `${childGroup.node_name}.dive_from`))) return;
    this.stack.push({ group: childGroup, node });
    await this.RunExpr(childGroup.callbacks?.enter, vars, `${childGroup.node_name}.enter`);
    this.ApplyOrbitEnter(childGroup, node);
    this.Path = [...this.Path, childGroup.node_name ?? ""];
    this.ApplyPickSet();
  }

  /** 返回编排:back_to → leave → back_from → enter(重放恢复)→ orbit(返回方向沿链继承);
   *  enter 失败只记录(层切换状态照常完成) */
  async Back(): Promise<void> {
    if (!this.world || this.world.rig.IsFlying || this.stack.length <= 1) return;
    const current = this.stack[this.stack.length - 1]!;
    const parentFrame = this.stack[this.stack.length - 2]!;
    const vars = this.baseVars();
    if (!(await this.RunExpr(current.group.callbacks?.back_to, vars, `${current.group.node_name}.back_to`))) return;
    if (!(await this.RunExpr(current.group.callbacks?.leave, vars, `${current.group.node_name}.leave`))) return;
    this.stack.pop();
    if (!(await this.RunExpr(parentFrame.group.callbacks?.back_from, vars, `${parentFrame.group.node_name}.back_from`))) return;
    await this.RunExpr(parentFrame.group.callbacks?.enter, vars, `${parentFrame.group.node_name}.enter`);
    // orbit 返回方向:沿链(当前→root)逐字段继承,链根缺省 = OrbitControls 默认 / 初始相机快照
    const chain: ChainFrameOrbit[] = this.stack.map((f) => ({ orbit: f.group.orbit, node: f.node })).reverse();
    const full: FullOrbit = resolveOrbitOnBack(chain, this.orbitCtx(parentFrame.node), {
      position: this.initialSnapshot!.position.clone(),
      target: this.initialSnapshot!.target.clone(),
    });
    const pose: CameraPose = { position: full.position, target: full.target, distance: full.distance, angle: full.angle };
    void this.world.rig.flyTo(pose);
    this.Path = this.Path.slice(0, -1);
    this.ApplyPickSet();
  }

  // ── 指针事件(Screen.vue 冒泡到 canvas 宿主容器)──

  private NdcOf(ev: { clientX: number; clientY: number }): { x: number; y: number } | null {
    if (!this.world) return null;
    const rect = this.world.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((ev.clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  /** 悬停编排:命中下层配置组 → hover_out(旧)/hover_in(新,NODE/MOUSE_POS);MOUSE_POS 实时更新供信息组件跟随 */
  HandlePointerMove(ev: { clientX: number; clientY: number }): void {
    if (!this.world || this.world.rig.IsFlying) return;
    ScreenUi.mousePos = { x: ev.clientX, y: ev.clientY };
    const ndc = this.NdcOf(ev);
    if (!ndc) return;
    const hit = this.picker.pick(this.world.camera, ndc);
    const changed = (hit?.id ?? null) !== (this.lastHover?.id ?? null) || (hit?.node ?? null) !== (this.lastHover?.node ?? null);
    if (!changed) return;
    const previous = this.lastHover;
    this.lastHover = hit;
    if (previous) {
      const group = this.FindGroupById(previous.id);
      void this.RunExpr(group?.callbacks?.hover_out, this.hitVars(previous.node), `${previous.id}.hover_out`);
      ScreenUi.label = null; // hover_out 后标签自动隐藏(交互常识;配置也可显式 showLabel(null))
    }
    if (hit) {
      const group = this.FindGroupById(hit.id);
      this.outliner.show(hit.node, "rgb(0,100,100)"); // 高亮兜底先挂(配置 highlight 优先,show 会重挂)
      void this.RunExpr(group?.callbacks?.hover_in, this.hitVars(hit.node), `${hit.id}.hover_in`);
    } else {
      this.outliner.hide();
    }
  }

  /** click:下层配置组命中 → click 守卫(报错不进层)→ 进层编排 */
  HandleClick(ev: { clientX: number; clientY: number }): void {
    if (!this.world || this.world.rig.IsFlying) return;
    ScreenUi.mousePos = { x: ev.clientX, y: ev.clientY }; // 信息卡跟随坐标(click 直点时 move 未必先到)
    const ndc = this.NdcOf(ev);
    if (!ndc) return;
    const hit = this.picker.pick(this.world.camera, ndc);
    if (hit) void this.HandleClickHit(hit);
  }

  /** 右键 = 返回上一层(规则 5) */
  HandleContextMenu(): void {
    void this.Back();
  }

  private FindGroupById(id: string): ParsedGroup | undefined {
    const top = this.stack[this.stack.length - 1];
    return top?.group.children?.find((g) => g.node_name === id);
  }

  // ── 信息卡数据(NODE → 数据:实例槽顺序 ↔ 数据列表) ──

  /** NODE 实例 → 数据名(材料/产品/雇员槽按实例名精确查;设备走 EquipmentCardOf) */
  private DataNameOf(node: THREE.Object3D): string | null {
    const name = node.name;
    const slot =
      this.materialSlots.find((s) => s.name === name) ??
      this.productSlots.find((s) => s.name === name) ??
      this.employeeSlots.find((s) => s.name === name);
    if (slot) return (slot.data as { name?: string; displayName?: string }).name ?? (slot.data as { displayName?: string }).displayName ?? name;
    const eq = /^[A-Za-z]+(\d+)$/.exec(name);
    if (eq) {
      const eqData = this.Equipments[Number(eq[1]) - 1];
      if (eqData) return eqData.name;
    }
    return null;
  }


  private EquipmentCardOf(node: THREE.Object3D, detailed: boolean, pos: { x: number; y: number }): EquipmentCardState {
    const match = /^[A-Za-z]+(\d+)$/.exec(node.name);
    const index = match ? Number(match[1]) - 1 : -1;
    const eq = this.Equipments[index] ?? null;
    let workOrderText: string | null = null;
    let productText: string | null = null;
    let progressText: string | null = null;
    if (detailed && eq?.workOrderId) {
      const wo = this.workOrders.find((w) => w.id === eq.workOrderId) ?? null;
      workOrderText = eq.workOrderId;
      productText = wo?.productCode ?? null;
      progressText = wo ? `${wo.completedQty}/${wo.qty}` : null;
    }
    return {
      x: pos.x,
      y: pos.y,
      name: node.name,
      displayName: eq?.name ?? node.name,
      status: eq?.status ?? "idle",
      workOrderText,
      productText,
      progressText,
    };
  }

  /** 设备详情需要的工单快照(信息卡打开时拉取;失败保持空——详细字段为 null) */
  private async EnsureWorkOrders(): Promise<void> {
    if (this.workOrders.length > 0) return;
    const r = await QueryWorkOrders();
    if (r.code === 0) this.workOrders = r.data as WorkOrder[];
  }

  private async ToggleInventoryPanel(kind: "material" | "product", show: unknown): Promise<void> {
    if (show !== true) {
      ScreenUi.leftPanel = null;
      return;
    }
    const matR = await QueryMaterials();
    const invR = await QueryInventoryItems();
    if (matR.code !== 0 || invR.code !== 0) throw new Error("库存数据获取失败");
    const materials = matR.data as Material[];
    const inventory = invR.data as InventoryItem[];
    const rows = materials
      .filter((m) => (kind === "material" ? m.type === "raw" : m.type === "finished"))
      .map((m) => ({ name: m.name, qty: inventory.find((row) => row.materialCode === m.code)?.qty ?? 0 }));
    const panel: LeftPanelState = {
      kind,
      title: kind === "material" ? "材料仓库" : "产品仓库",
      rows,
      capacity: DEMO_CAPACITY,
    };
    ScreenUi.leftPanel = panel;
  }

  private async ToggleDormitoryPanel(show: unknown): Promise<void> {
    if (show !== true) {
      ScreenUi.leftPanel = null;
      return;
    }
    const r = await QueryEmployees();
    if (r.code !== 0) throw new Error("员工数据获取失败");
    ScreenUi.leftPanel = {
      kind: "dormitory",
      title: "员工宿舍",
      rows: (r.data as { id: string; displayName: string }[]).map((e) => ({ name: e.displayName, qty: 1 })),
      capacity: DEMO_CAPACITY,
    };
  }

  private ClearInfoStates(): void {
    ScreenUi.label = null;
    ScreenUi.equipmentBasic = null;
    ScreenUi.equipmentInfo = null;
    ScreenUi.leftPanel = null;
    ScreenUi.mousePos = { x: 0, y: 0 };
    this.workOrders = [];
  }

  // ── 设备详情卡打开时拉工单快照(在 showEquipmentInfo 之前由配置 click 调用亦可;此处供 controller 内部) ──

  /** 会话清理(r26 清理链):引擎销毁 + Model 数据态归零——登出/会话失效/切换账号时由 ResetAll() 调用 */
  Reset(): void {
    this.Unmount();
    this.Loading = false;
    this.Error = "";
    this.Ready = false;
    this.Path = [];
    this.Equipments = [];
    ScreenUi.mousePos = { x: 0, y: 0 };
    this.setting = null;
    this.initialSnapshot = null;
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
