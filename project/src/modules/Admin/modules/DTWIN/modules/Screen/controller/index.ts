// 数字孪生域 Controller(MVC v2,d8 二阶段):配置驱动的九时机回调编排、方法契约实现、
// 关注层状态机(点击进层守卫/右键返回)、动态装载(模型根名+序号,顺序↔数据列表)、状态联动轮询、会话清理。
// 引擎不 import 本控制器——回调经注册表注入(依赖倒置);配置(assets/setting)是模型与代码唯一粘合点。
// 编排时序(d8 配置规则 3/5):点击 → click(守卫,报错不进层)→ dive_to → leave → dive_from → enter → 相机 orbit;
// 返回 → back_to → leave → back_from → enter → orbit(返回方向沿链继承)。
import * as THREE from "three";

import type { CameraPose } from "../engine/camera-rig";
import type { Department, EmployeeProfile, Equipment, InventoryItem, Material, Position, WorkOrder } from "../../../../Server/core";
import type { ExprVars } from "../engine/callback-expr";
import type { TwinSetting } from "../engine/schema";
import type { FullOrbit, Vec3 } from "../engine/orbit";

import factorySetting from "../assets/setting/factory.json";
import { runExpression } from "../engine/callback-expr";
import { Outliner } from "../engine/highlight";
import { instantiatePrefab } from "../engine/loader";
import { planGridLayout, planGridCapacity, planQuantitiesByCapacity, type Aabb } from "../engine/layout";
import { resolveGroupNodes, type GroupBinding } from "../engine/matcher";
import { resolveOrbitOnBack, resolveOrbitOnEnter, type ChainFrameOrbit, type OrbitResolveContext, type ResolvedOrbit } from "../engine/orbit";
import { parseSetting, type ConfigGroup as ParsedGroup } from "../engine/schema";
import { Picker } from "../engine/picker";
import { locate as locateNode, setSubtreeOpacity, setSubtreeVisible } from "../engine/tree-ops";
import { TwinWorld } from "../engine/world";
import { Animator } from "../engine/animator";

import { QueryDepartments, QueryEmployees, QueryPositions, QueryEquipments, QueryInventoryItems, QueryMaterials, QueryWorkOrders } from "../apis";
import { ModelState } from "./model";
import type { EquipmentCardState, LeftPanelState } from "./model";

/** 工作状态文案（D11 三态：on_duty 在岗 / leave 请假（请假系统驱动）/ resigned 已离职（归档态）） */
const WORK_STATUS_TEXT: Readonly<Record<string, string>> = { on_duty: "在岗", leave: "请假", resigned: "已离职" };

const POLL_INTERVAL_MS = 10000;
/** 进层相机自动取景的距离系数(盒对角半径 × 系数;目视校准——0.55 略空,0.7 贴近满屏) */
const FILL_RATIO = 0.7;
const EQUIPMENT_PREFAB_KEY = "Equipment";
const EMPLOYEE_PREFAB_KEY = "Employee";
/** 仓库/宿舍容纳上限(领域无此概念,演示常量;将来领域扩展后由接口提供) */
const DEMO_CAPACITY = 500;

class Controller {
  static Inst: Controller;
  static inst: Controller;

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
  private employeeSlots: Array<{ name: string; object: THREE.Object3D; data: EmployeeProfile }> = [];
  /** 部门/职位字典（H2 雇员卡与宿舍行翻名用）：雇员类数据装载或宿舍面板展开时拉取一次 */
  private deptDict: Department[] = [];
  private posDict: Position[] = [];
  private dictsLoaded = false;

  /** 字典装载（雇员类装载/宿舍面板展开前调用一次；失败静默——翻名兜底回显 id） */
  private async EnsureDicts(): Promise<void> {
    if (this.dictsLoaded) return;
    const [d, p] = await Promise.all([QueryDepartments(), QueryPositions()]);
    if (d.code === 0) this.deptDict = d.data as Department[];
    if (p.code === 0) this.posDict = p.data as Position[];
    this.dictsLoaded = true;
  }

  private deptNameOf(deptId: string): string {
    if (deptId === "") return "待分配";
    return this.deptDict.find((d) => d.id === deptId)?.name ?? deptId;
  }

  private positionNameOf(positionId: string): string {
    if (positionId === "") return "—";
    return this.posDict.find((p) => p.id === positionId)?.name ?? positionId;
  }
  private equipmentsLoaded = false;
  private materialsLoaded = false;
  private productsLoaded = false;
  private employeesLoaded = false;
  private initialSnapshot: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private pollTimer = 0;
  /** 刷新状态按钮置位:下次 dive_from 装载先清旧实例重新装载(数据更新可见) */
  private dynamicDirty = false;
  private workOrders: WorkOrder[] = [];

  private readonly onWindowResize = () => {
    if (this.world && this.container) this.world.resize(this.container);
  };

  // ── 基础上下文 ──

  private get scene(): THREE.Scene | null {
    return this.world?.scene ?? null;
  }

  /** 表达式变量:PREFAB_MAP 恒注入;NODE/MOUSE_POS 由事件上下文补充 */
  private baseVars(): ExprVars {
    return { PREFAB_MAP: this.setting?.prefab_map ?? {} };
  }

  private hitVars(node: THREE.Object3D): ExprVars {
    return { ...this.baseVars(), NODE: node, MOUSE_POS: { ...ModelState.mousePos } };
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
        ModelState.label = null;
        return;
      }
      let label = typeof text === "string" ? text : JSON.stringify(text);
      // 动态信息(契约三参形态:传 NODE 时补数据名——如 "原材料 · 原材料A")
      if (node !== undefined && node !== null) {
        const dataName = this.DataNameOf(node as THREE.Object3D);
        if (dataName) label = `${label} · ${dataName}`;
      }
      ModelState.label = { text: label };
    },

    showMaterialInfo: (show: unknown, node?: unknown) => {
      if (show !== true) {
        ModelState.materialDetail = null;
        return;
      }
      const slot = this.materialSlots.find((s) => s.name === (node as THREE.Object3D).name);
      ModelState.materialDetail = {
        name: slot?.data.name ?? (node as THREE.Object3D).name,
        price: slot?.data.price ?? null,
      };
    },
    showProductInfo: (show: unknown, node?: unknown) => {
      if (show !== true) {
        ModelState.productDetail = null;
        return;
      }
      const slot = this.productSlots.find((s) => s.name === (node as THREE.Object3D).name);
      ModelState.productDetail = {
        name: slot?.data.name ?? (node as THREE.Object3D).name,
        price: slot?.data.price ?? null,
      };
    },
    showEmployeeInfo: (show: unknown, node?: unknown) => {
      if (show !== true) {
        ModelState.employeeDetail = null;
        return;
      }
      const slot = this.employeeSlots.find((s) => s.name === (node as THREE.Object3D).name);
      const data = slot?.data;
      ModelState.employeeDetail = {
        name: data?.displayName ?? (node as THREE.Object3D).name,
        employeeNo: data?.employeeNo ?? "—",
        deptName: data ? this.deptNameOf(data.deptId) : "—", // H2：更多员工信息（字典未及装载时回显 id 兜底）
        positionName: data ? this.positionNameOf(data.positionId) : "—",
        genderAge: data ? `${data.gender === "male" ? "男" : "女"} · ${data.age} 岁` : "—",
        education: data?.education ?? "—",
        workStatusText: WORK_STATUS_TEXT[data?.workStatus ?? ""] ?? "—", // D10：三态（在岗/休息/已离职）
      };
    },

    showEquipmentBasic: (mousePos: unknown, node?: unknown) => {
      if (mousePos === null || mousePos === undefined || node === undefined) {
        ModelState.equipmentBasic = null;
        return;
      }
      ModelState.equipmentBasic = this.EquipmentCardOf(node as THREE.Object3D, false);
    },
    showEquipmentInfo: async (show: unknown, node?: unknown) => {
      if (show !== true) {
        ModelState.equipmentInfo = null;
        return;
      }
      await this.EnsureWorkOrders(); // 详情卡的生产信息(工单/进度);拉取失败时工单字段保持空
      ModelState.equipmentInfo = this.EquipmentCardOf(node as THREE.Object3D, true);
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
   * 动态装载总入口(设备/材料/产品/员工):读服务端数据 → prefab 按序实例化 → **盒内网格排布**。
   * 命名 = 模型根节点名 + 序号(Equipment1..N,决议 B2);**实例顺序 ↔ 数据列表顺序一一对应**(数据 id 只在数据中)。
   * 幂等:装载过即跳过;**刷新状态按钮置 dynamicDirty 后重新装载**(先清旧实例,数据更新可见,用户裁决)。
   * 失败(权限/网络)throw → 回调链中止 → click 守卫不进层(越权防护)。
   */
  private async LoadDynamic(kind: "equipments" | "materials" | "products" | "employees", parentName: string | null, containerName: string | null): Promise<void> {
    if (!this.world || !this.setting) return;
    const loaded =
      kind === "equipments" ? this.equipmentsLoaded :
      kind === "materials" ? this.materialsLoaded :
      kind === "products" ? this.productsLoaded : this.employeesLoaded;
    if (loaded && !this.dynamicDirty) return;
    if (loaded) this.ClearDynamic(kind); // 脏重载:先移除旧实例(旧数据从场景消失)

    const parent = parentName ? locateNode(this.scene!, parentName) : this.world.instanceRoot;
    if (!parent) throw new Error(`挂载父节点不存在: ${parentName}`);
    const container = containerName ? locateNode(this.scene!, containerName) : null;

    switch (kind) {
      case "equipments": {
        const r = await QueryEquipments();
        if (r.code !== 0) throw new Error(`设备数据获取失败: code=${r.code}`);
        const list = r.data as Equipment[];
        ModelState.equipments = list;
        const prefabKey = EQUIPMENT_PREFAB_KEY;
        const instances: THREE.Object3D[] = [];
        for (let i = 0; i < list.length; i++) {
          const inst = await instantiatePrefab(this.prefabFileOf(prefabKey));
          inst.name = `${prefabKey}${i + 1}`; // 模型根节点名+序号(决议 B2)
          parent.add(inst);
          instances.push(inst);
          this.equipmentSlots.push({ name: inst.name, object: inst, data: list[i]! });
          this.animator.apply(inst.name, list[i]!.status, inst, this.RecipeOf(list[i]!)); // 装载即同步状态(3-1 动画/灰度;工单未拉取时配方为空,RefreshStatus 补齐)
        }
        await this.PlaceGrid(instances, parent, container);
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
        // 按实际数量装载(用户裁决):有库存品类 × 库存数;超容量时按需求比例摊配(四舍五入)
        const wanted = materials
          .filter((m) => (kind === "materials" ? m.type === "raw" : m.type === "finished"))
          .map((m) => ({ m, qty: inventory.find((row) => row.materialCode === m.code)?.qty ?? 0 }))
          .filter((row) => row.qty > 0);
        const slots = kind === "materials" ? this.materialSlots : this.productSlots;
        const prefix = kind === "materials" ? "Material" : "Product";
        // 先实例化每类 1 个样品(兼作首实例测尺寸基准),再按容量摊配决定各类实际装载个数
        const samples: THREE.Object3D[] = [];
        for (const row of wanted) {
          const inst = await instantiatePrefab(this.prefabFileOf(row.m.code));
          inst.name = `${prefix}_${row.m.code}_1`;
          parent.add(inst);
          samples.push(inst);
        }
        const gap = 0.4;
        const first = samples[0]!;
        first.updateWorldMatrix(true, true);
        const modelSize = new THREE.Box3().setFromObject(first).getSize(new THREE.Vector3());
        const box = this.MeasureContainerBox(container, parent, samples);
        const capacity = planGridCapacity({
          modelSize: { x: modelSize.x, y: modelSize.y, z: modelSize.z },
          anchor: { x: 0, y: 0, z: 0 },
          box,
          gap,
        }).capacity;
        const counts = planQuantitiesByCapacity(
          wanted.map((row) => row.qty),
          capacity,
        );
        const instances: THREE.Object3D[] = [];
        for (let i = 0; i < wanted.length; i++) {
          const row = wanted[i]!;
          const n = counts[i]!;
          if (n <= 0) {
            samples[i]!.removeFromParent(); // 摊配为 0(占比过小):样品下架
            continue;
          }
          instances.push(samples[i]!);
          slots.push({ name: samples[i]!.name, object: samples[i]!, data: row.m });
          for (let k = 2; k <= n; k++) {
            const inst = await instantiatePrefab(this.prefabFileOf(row.m.code));
            inst.name = `${prefix}_${row.m.code}_${k}`;
            parent.add(inst);
            instances.push(inst);
            slots.push({ name: inst.name, object: inst, data: row.m });
          }
        }
        await this.PlaceGrid(instances, parent, container);
        if (kind === "materials") this.materialsLoaded = true;
        else this.productsLoaded = true;
        this.ApplyPickSet();
        return;
      }
      case "employees": {
        await this.EnsureDicts();
        const r = await QueryEmployees();
        if (r.code !== 0) throw new Error(`员工数据获取失败: code=${r.code}`);
        // D10：已离职（resigned）不进入车间场景（归档假删除）；待审批入职（pendingOp=create）也不出现
        // （该空壳行在 employees 投影中以提案数据展示供 HRM 审核，DTWIN 须自行过滤）
        const list = (r.data as EmployeeProfile[]).filter((e) => e.workStatus !== "resigned" && e.pendingOp !== "create");
        const instances: THREE.Object3D[] = [];
        for (let i = 0; i < list.length; i++) {
          const inst = await instantiatePrefab(this.prefabFileOf(EMPLOYEE_PREFAB_KEY));
          inst.name = `${EMPLOYEE_PREFAB_KEY}${i + 1}`;
          parent.add(inst);
          instances.push(inst);
          this.employeeSlots.push({ name: inst.name, object: inst, data: list[i]! });
        }
        await this.PlaceGrid(instances, parent, container);
        this.employeesLoaded = true;
        this.ApplyPickSet();
        return;
      }
    }
  }

  /** 清空一类动态实例(脏重载前置):移除对象 + 清槽与标记;设备类需清动画态(实例名复用,防旧 run 引用作废对象) */
  private ClearDynamic(kind: "equipments" | "materials" | "products" | "employees"): void {
    const slots =
      kind === "equipments" ? this.equipmentSlots :
      kind === "materials" ? this.materialSlots :
      kind === "products" ? this.productSlots : this.employeeSlots;
    for (const slot of slots) slot.object.removeFromParent();
    slots.length = 0;
    if (kind === "equipments") {
      this.equipmentsLoaded = false;
      this.animator.reset();
    } else if (kind === "materials") this.materialsLoaded = false;
    else if (kind === "products") this.productsLoaded = false;
    else this.employeesLoaded = false;
  }

  /**
   * 容器盒测量(父局部系;剥离 exclude 实例防测量被其撑大):
   * 世界盒经父节点逆转矩阵转换(内部 8 角变换取 AABB);无容器返回 null。
   */
  private MeasureContainerBox(container: THREE.Object3D | null, parent: THREE.Object3D, exclude: THREE.Object3D[]): Aabb | null {
    if (!container) return null;
    for (const inst of exclude) inst.removeFromParent();
    parent.updateWorldMatrix(true, false);
    container.updateWorldMatrix(true, true);
    const localBox = new THREE.Box3()
      .setFromObject(container)
      .applyMatrix4(parent.matrixWorld.clone().invert());
    for (const inst of exclude) parent.add(inst);
    return {
      min: { x: localBox.min.x, y: localBox.min.y, z: localBox.min.z },
      max: { x: localBox.max.x, y: localBox.max.y, z: localBox.max.z },
    };
  }

  /**
   * 盒内网格排布(模型原点 = 外接盒底部中心;挂点位于容器盒一角,提供排布起点):
   * 容器盒测量(MeasureContainerBox,防实例污染)后交 layout.planGridLayout 规划
   * (朝盒内自适应方向/排满换行/向上堆叠/半宽补偿/容量溢出标记)后落位;
   * 容器缺失(第二参 null)时从挂点原点沿 +X 线性兜底。
   */
  private async PlaceGrid(instances: THREE.Object3D[], parent: THREE.Object3D, container: THREE.Object3D | null): Promise<void> {
    if (instances.length === 0) return;
    const gap = 0.4;
    const first = instances[0]!;
    const box = this.MeasureContainerBox(container, parent, instances);
    first.updateWorldMatrix(true, true);
    const modelSize = new THREE.Box3().setFromObject(first).getSize(new THREE.Vector3());
    const plan = planGridLayout({
      count: instances.length,
      modelSize: { x: modelSize.x, y: modelSize.y, z: modelSize.z },
      anchor: { x: 0, y: 0, z: 0 }, // 挂点原点 = 排布起点(父局部系原点)
      box,
      gap,
    });
    if (plan.overflow) console.warn(`[DTWIN] 容器容量不足: ${instances.length} 个实例装不下,超出部分已顺延出盒`);
    instances.forEach((inst, i) => {
      const p = plan.positions[i]!;
      inst.position.set(p.x, p.y, p.z);
      inst.updateMatrix();
    });
  }

  private prefabFileOf(key: string): string {
    const file = this.setting?.prefab_map?.[key];
    if (!file) throw new Error(`prefab_map 中没有 ${key} 的文件映射`);
    return file;
  }

  // ── 装载与状态刷新 ──

  async Mount(container: HTMLElement): Promise<void> {
    if (this.world) return;
    this.world = TwinWorld.create(container);
    if (!this.world) {
      ModelState.error = "当前环境不支持 WebGL,无法渲染 3D 场景";
      return;
    }
    this.container = container;
    const parsed = parseSetting(factorySetting);
    if (!parsed.ok) {
      for (const e of parsed.errors) console.error(`[DTWIN] 配置校验失败: ${e}`);
      ModelState.error = "关注梯度配置校验失败(详见控制台)";
      return;
    }
    this.setting = parsed.setting;
    window.addEventListener("resize", this.onWindowResize);
    this.world.composer.addPass(
      this.outliner.bind(this.world.scene, this.world.camera, new THREE.Vector2(container.clientWidth, container.clientHeight)),
    );
    this.world.addFrameHook((delta) => this.animator.update(delta));
    this.world.start();

    ModelState.loading = true;
    try {
      // root init_func(顶层专属,读取配置后立即执行):加载整个模型
      if (this.setting.init_func) {
        const ok = await this.RunExpr(this.setting.init_func, this.baseVars(), "init_func");
        if (!this.world) return; // 装载期间被卸载(路由切走):world 已销毁,中止后续流程
        if (!ok || !this.factoryLoaded) {
          ModelState.error = "场景加载失败(详见控制台)";
          return;
        }
      }
      // root 帧 + root.enter(顶层在加载完模型后立即触发)
      this.stack = [{ group: this.setting, node: null }];
      if (this.setting.callbacks?.enter) await this.RunExpr(this.setting.callbacks.enter, this.baseVars(), "root.enter");
      if (!this.world) return; // 卸载竞态守卫(同上)
      // root orbit(v3 补应用):自动取景落位(填满屏幕)后取初始快照——返回链 position/target 兜底(3-5)
      await this.ApplyOrbitEnter(this.setting, null);
      if (!this.world) return; // 卸载竞态守卫(下方 initialSnapshot 要解引用 camera/rig)
      this.initialSnapshot = {
        position: this.world.camera.position.clone(),
        target: this.world.rig.controls.target.clone(),
      };
      this.ApplyPickSet();
      ModelState.path = [];
      ModelState.ready = true;
      this.StartPolling();
    } finally {
      ModelState.loading = false;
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

  /** 状态刷新(refreshStatus 回调 + 轮询体):拉设备快照 → 逐台应用视觉(occupied 附配方序列) */
  async RefreshStatus(): Promise<void> {
    await this.EnsureWorkOrders();
    const r = await QueryEquipments();
    if (r.code !== 0) return;
    const equipments = r.data as Equipment[];
    ModelState.equipments = equipments;
    // 顺序对应:快照列表顺序 ↔ 设备实例槽顺序(决议 B2)
    for (let i = 0; i < this.equipmentSlots.length; i++) {
      const slot = this.equipmentSlots[i]!;
      const eq = equipments[i];
      if (eq) this.animator.apply(slot.name, eq.status, slot.object, this.RecipeOf(eq));
    }
  }

  /**
   * 设备材料配方(流水线动画的发射序列):occupied 设备 → 工单 pickedQty(物料编码→数量)按码排序展开,
   * 映射为 prefab 文件名序列(如 {A:2,B:1} → [materialA.json ×2, materialB.json ×1] ≈ AAB 一轮);
   * 非 occupied/无工单/无领料 → 空序列(无材料动画);无 prefab 映射的品类跳过。
   */
  private RecipeOf(eq: Equipment): string[] {
    if (eq.status !== "occupied" || !eq.workOrderId) return [];
    const wo = this.workOrders.find((w) => w.id === eq.workOrderId);
    if (!wo?.pickedQty) return [];
    return Object.entries(wo.pickedQty)
      .sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([code, qty]) => {
        try {
          const file = this.prefabFileOf(code);
          return Array.from({ length: Math.max(0, Math.floor(qty)) }, () => file);
        } catch {
          return []; // prefab_map 无该物料映射:跳过该品类
        }
      });
  }

  /** 刷新状态按钮(契约外便捷入口):重拉快照 + 置脏(下次进层重新装载,数据更新可见) */
  RefreshButton(): void {
    this.dynamicDirty = true;
    void this.RefreshStatus();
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
    ModelState.label = null; // 关注变化后悬停标签随之消失
  }

  /** orbit 前进应用:position/target 存在 → 缓动聚焦;仅 distance/angle → 只更新限制;空 → 保持(相机不动) */
  /**
   * 进层 orbit 应用(v3 自动取景):配置机位(camera_position/target)只表达**方向**,
   * 距离按该层可见模型包围球适配视口(填满高度或宽度的 FILL_RATIO;node 缺省 = root 对准整个场景);
   * 仅配 target 时相机位置不动、注视点缓动转向(叶子层"点击对准"交互);
   * 只配 distance/angle 时相机不动仅限滑轨。返回飞行 Promise(root 初始化处 await 落位后取快照)。
   */
  private async ApplyOrbitEnter(group: ParsedGroup, node: THREE.Object3D | null): Promise<void> {
    if (!this.world) return;
    const resolved: ResolvedOrbit = resolveOrbitOnEnter(group.orbit, this.orbitCtx(node));
    const hasFocus = resolved.position && resolved.target;
    if (hasFocus) {
      const configuredTarget = new THREE.Vector3(resolved.target!.x, resolved.target!.y, resolved.target!.z);
      const dir = new THREE.Vector3(
        resolved.position!.x - configuredTarget.x,
        resolved.position!.y - configuredTarget.y,
        resolved.position!.z - configuredTarget.z,
      );
      if (dir.lengthSq() < 1e-6) dir.set(1, 0.7, 1); // 机位与注视点重合兜底:默认斜俯视
      dir.normalize();
      // 自动取景(v3,用户裁决"该层展示的模型填满屏幕"):配置机位/注视点只表达**方向**,
      // 实际注视点 = fit 参照盒中心(装饰/隐藏外壳不计入),距离按盒适配视口
      const box = this.FitBoxOf(group, node);
      const target = box.isEmpty() ? configuredTarget : box.getCenter(new THREE.Vector3());
      const margin = box.getSize(new THREE.Vector3()).length() * 0.4;
      // 距离下限(取最大):
      // ① 视线出盒距离 + 余量——相机不许落进模型内部(盒内广角透视会四壁围合)
      // ② 盒水平对角 × 2——仅实体层(有 node_name,Inside 内壁盒需要足够俯视纵深,墙投影占比才小);
      //    root 顶层(无 node_name)看的是整群外观,不适用(否则整群取景被推远)
      const horizontalDiagonal = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z);
      const distance = Math.max(
        this.world.rig.fitDistanceToBox(box, FILL_RATIO),
        this.world.rig.rayBoxExit(target, dir, box) + margin,
        group.node_name ? horizontalDiagonal * 2 : 0,
      );
      const position = target.clone().addScaledVector(dir, distance);
      const pose: CameraPose = {
        position,
        target,
        ...(resolved.distance ? { distance: resolved.distance } : {}),
        ...(resolved.angle ? { angle: resolved.angle } : {}),
      };
      await this.world.rig.flyTo(pose);
    } else if (resolved.target) {
      // 仅 target(叶子层"点击对准"交互,v3 用户裁决):相机位置不动,注视点缓动转向 target——
      // 材料子层 orbit = { target: { node: "NODE", y: 2 } },点击哪个模型就对准哪个
      await this.world.rig.flyTo({
        position: this.world.camera.position.clone(),
        target: new THREE.Vector3(resolved.target.x, resolved.target.y, resolved.target.z),
        ...(resolved.distance ? { distance: resolved.distance } : {}),
        ...(resolved.angle ? { angle: resolved.angle } : {}),
      });
    } else {
      if (resolved.distance || resolved.angle) {
        this.world.rig.applyLimits({ ...(resolved.distance ? { distance: resolved.distance } : {}), ...(resolved.angle ? { angle: resolved.angle } : {}) });
      }
    }
  }

  /**
   * fit 参照盒(自动取景):只统计**配置声明覆盖的子树**——本层 node_name 解析节点 ∪ children 各组
   * 解析节点(装饰等未声明背景不计入;外壳 IdXxxModel 已被 enter 隐藏也不计入)。
   * 从 node(缺省 scene 意为全场景)沿可见链遍历,进入覆盖节点后整棵子树计入。
   */
  private FitBoxOf(group: ParsedGroup, node: THREE.Object3D | null): THREE.Box3 {
    const world = this.world;
    if (!world) return new THREE.Box3();
    const covered = new Set<THREE.Object3D>();
    const collect = (name: string | undefined): void => {
      if (!name) return;
      for (const n of resolveGroupNodes<THREE.Object3D>(world.scene, name)) covered.add(n);
    };
    collect(group.node_name);
    for (const child of group.children ?? []) collect(child.node_name);
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    const walk = (o: THREE.Object3D, inCover: boolean): void => {
      if (!o.visible) return;
      const isCovered = inCover || covered.has(o);
      const mesh = o as THREE.Mesh;
      if (isCovered && (mesh as THREE.Mesh).isMesh && mesh.geometry) {
        mesh.updateWorldMatrix(true, false);
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox!;
        for (const x of [bb.min.x, bb.max.x])
          for (const y of [bb.min.y, bb.max.y])
            for (const z of [bb.min.z, bb.max.z]) box.expandByPoint(v.set(x, y, z).applyMatrix4(mesh.matrixWorld));
      }
      for (const child of o.children) walk(child, isCovered);
    };
    walk(node ?? world.scene, false);
    return box;
  }

  /** 点击(焦点在当前层,点击下层配置组节点):先 click 守卫(报错不进层,规则 3/越权防护),通过才进入 */
  private async HandleClickHit(hit: { id: string; node: THREE.Object3D }): Promise<void> {
    const top = this.stack[this.stack.length - 1]!;
    const childGroup = top.group.children?.find((g) => g.node_name === hit.id);
    if (!childGroup) return;
    const vars = this.hitVars(hit.node);
    if (childGroup.callbacks?.click) {
      const r = await runExpression(childGroup.callbacks.click, this.GetCallback, vars);
      if (!r.ok) {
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
    // 装载期全屏菊花(Loading 组件默认插槽 spinner;模型/数据装载可能耗时)
    ModelState.loading = true;
    try {
      if (!(await this.RunExpr(childGroup.callbacks?.dive_from, vars, `${childGroup.node_name}.dive_from`))) return;
    } finally {
      ModelState.loading = false;
    }
    this.stack.push({ group: childGroup, node });
    await this.RunExpr(childGroup.callbacks?.enter, vars, `${childGroup.node_name}.enter`);
    void this.ApplyOrbitEnter(childGroup, node); // 进层飞行不阻塞编排(Loading 已关;缓动期间交互由 IsFlying 守卫)
    ModelState.path = [...ModelState.path, childGroup.layer_name ?? childGroup.node_name ?? ""];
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
    ModelState.path = ModelState.path.slice(0, -1);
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
    ModelState.mousePos = { x: ev.clientX, y: ev.clientY };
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
      ModelState.label = null; // hover_out 后标签自动隐藏(交互常识;配置也可显式 showLabel(null))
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
    ModelState.mousePos = { x: ev.clientX, y: ev.clientY }; // 信息卡跟随坐标(click 直点时 move 未必先到)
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
      const eqData = ModelState.equipments[Number(eq[1]) - 1];
      if (eqData) return eqData.name;
    }
    return null;
  }


  private EquipmentCardOf(node: THREE.Object3D, detailed: boolean): EquipmentCardState {
    const match = /^[A-Za-z]+(\d+)$/.exec(node.name);
    const index = match ? Number(match[1]) - 1 : -1;
    const eq = ModelState.equipments[index] ?? null;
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
      ModelState.leftPanel = null;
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
      title: this.stack[this.stack.length - 1]?.group.layer_name ?? (kind === "material" ? "材料仓库" : "产品仓库"),
      rows,
      capacity: DEMO_CAPACITY,
    };
    ModelState.leftPanel = panel;
  }

  private async ToggleDormitoryPanel(show: unknown): Promise<void> {
    if (show !== true) {
      ModelState.leftPanel = null;
      return;
    }
    await this.EnsureDicts(); // H2：宿舍行带部门后缀
    const r = await QueryEmployees();
    if (r.code !== 0) throw new Error("员工数据获取失败");
    // 宿舍行 = 姓名（部门）+ 工作状态(v2.9/D43；H2 增部门后缀):不显示数量(人不可能有多个),数量仅仓库行使用;
    // D10：已离职（resigned）不进宿舍；待审批入职（pendingOp=create）不出现（同 3D 雇员层）；
    // 待审批辞退行仍显示原在职状态（员工行未被改动）
    ModelState.leftPanel = {
      kind: "dormitory",
      title: this.stack[this.stack.length - 1]?.group.layer_name ?? "员工宿舍",
      rows: (r.data as EmployeeProfile[])
        .filter((e) => e.workStatus !== "resigned" && e.pendingOp !== "create")
        .map((e) => ({
        name: `${e.displayName}（${this.deptNameOf(e.deptId)}）`,
        qty: 1,
        status: e.workStatus,
      })),
      capacity: DEMO_CAPACITY,
    };
  }

  private ClearInfoStates(): void {
    ModelState.label = null;
    ModelState.materialDetail = null;
    ModelState.productDetail = null;
    ModelState.employeeDetail = null;
    ModelState.equipmentBasic = null;
    ModelState.equipmentInfo = null;
    ModelState.leftPanel = null;
    ModelState.mousePos = { x: 0, y: 0 };
    this.workOrders = [];
  }

  /** 会话清理(r26 清理链):引擎销毁 + Model 数据态归零——登出/会话失效/切换账号时由 ResetAll() 调用 */
  Reset(): void {
    this.Unmount();
    ModelState.loading = false;
    ModelState.error = "";
    ModelState.ready = false;
    ModelState.path = [];
    ModelState.equipments = [];
    ModelState.mousePos = { x: 0, y: 0 };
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
