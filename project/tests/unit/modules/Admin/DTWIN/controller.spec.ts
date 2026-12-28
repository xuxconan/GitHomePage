// 数字孪生编排层 controller(d8)单元测试:回调注册表分发、点击进层守卫、Back 返回链时序、
// RunExpr 表达式语义、Mount/Unmount 卸载竞态(A3 三守卫)、Reset 会话清理。
// jsdom 裸用 THREE(bindings.spec 先例);WebGL/网络/资产三路依赖经 vi.mock 绕开——
// TwinWorld.create 返回最小 fake world(真实 Scene/Camera + stub composer/rig/start),
// instantiatePrefab 可控 deferred(装载挂起点),apis 五 Query 全 stub。
// 每用例 new Controller()(不触碰静态单例);私有态按测试惯例 (c as any) 穿透。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";

import { TwinWorld } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/world";
import { instantiatePrefab } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/loader";
import * as apis from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/apis";
import Controller from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/controller";
import { ModelState } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/controller/model";
import type { Equipment, EmployeeProfile, Material, WorkOrder } from "../../../../../src/modules/Admin/modules/Server/core";

// ── 模块 mock(WebGL/资产/网络一律不落真实代码路径) ──

vi.mock("../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/world", async () => {
  const { vi: v } = await import("vitest");
  return { TwinWorld: { create: v.fn() } };
});
vi.mock("../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/loader", async () => {
  const { vi: v } = await import("vitest");
  return { instantiatePrefab: v.fn() };
});
vi.mock("../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/apis", async () => {
  const { vi: v } = await import("vitest");
  const ok = (data: unknown) => ({ code: 0, data });
  return {
    QueryEquipments: v.fn(async () => ok([])),
    QueryMaterials: v.fn(async () => ok([])),
    QueryInventoryItems: v.fn(async () => ok([])),
    QueryEmployees: v.fn(async () => ok([])),
    QueryWorkOrders: v.fn(async () => ok([])),
    QueryDepartments: v.fn(async () => ok([])), // D10：雇员装载/宿舍面板前 EnsureDicts 需要
    QueryPositions: v.fn(async () => ok([])),
  };
});

// ── 测试辅助 ──

type MockFn = ReturnType<typeof vi.fn>;

/** 最小 fake world:真实 Scene/Camera(jsdom 裸 THREE),渲染链/滑轨/循环全 stub */
function buildFakeWorld() {
  const scene = new THREE.Scene();
  return {
    scene,
    camera: new THREE.PerspectiveCamera(55, 1.6, 0.1, 1000),
    renderer: { domElement: document.createElement("canvas") },
    composer: { addPass: vi.fn(), dispose: vi.fn() },
    rig: {
      controls: { target: new THREE.Vector3(0, 3, 0) },
      IsFlying: false,
      flyTo: vi.fn(() => Promise.resolve()),
      fitDistanceToBox: vi.fn(() => 30),
      rayBoxExit: vi.fn(() => 30),
      applyLimits: vi.fn(),
      dispose: vi.fn(),
    },
    instanceRoot: new THREE.Group(),
    addFrameHook: vi.fn(),
    start: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
  };
}
type FakeWorld = ReturnType<typeof buildFakeWorld>;

/** 受控延迟:手动 resolve 的 promise(装载/飞行挂起点用) */
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r as (v: T) => void; });
  return { promise, resolve };
}

/** jsdom 元素 clientWidth 恒 0:Outliner.bind 需要非零尺寸,直塞定值 */
function makeContainer(): HTMLElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "clientWidth", { value: 800 });
  Object.defineProperty(el, "clientHeight", { value: 600 });
  return el;
}

/** 配置组裸对象(ParsedGroup 形状,as any 注入 stack) */
function groupOf(shape: Partial<{ node_name: string; layer_name: string; orbit: unknown; callbacks: Record<string, string>; children: unknown[] }> = {}) {
  return { children: [], ...shape } as never;
}

/** 造一台设备快照 */
function equipmentOf(id: string, name: string, status: "idle" | "occupied" | "maintenance", workOrderId: string | null = null): Equipment {
  return { id, name, status, workOrderId } as Equipment;
}

/** 当前用例的 controller 与 fake world(Mount 用例之外手工注入私有态) */
let c: Controller;
let fakeWorld: FakeWorld;
let errSpy: MockFn;
let logSpy: MockFn;
let warnSpy: MockFn;

beforeEach(() => {
  vi.resetAllMocks(); // 清调用记录 + 恢复各 mock 工厂的初始实现
  Object.assign(ModelState, {
    loading: false, error: "", ready: false, path: [], equipments: [],
    mousePos: { x: 0, y: 0 }, label: null, materialDetail: null, productDetail: null,
    employeeDetail: null, equipmentBasic: null, equipmentInfo: null, leftPanel: null,
  });
  fakeWorld = buildFakeWorld();
  vi.mocked(TwinWorld.create).mockImplementation(() => fakeWorld as never);
  c = new Controller();
  errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  c.Unmount(); // 兜底清理(轮询 timer/resize 监听/world)
  vi.restoreAllMocks();
});

// ── 1. Callbacks 注册表分发 ──

describe("Callbacks 注册表分发", () => {
  it("consoleLog:参数透传并带 [DTWIN callback] 前缀,调用不抛出", () => {
    expect(() => c.Callbacks.consoleLog("a", 1)).not.toThrow();
    expect(logSpy).toHaveBeenCalledWith("[DTWIN callback]", "a", 1);
  });

  it("showLabel null/undefined 形态:ModelState.label 置 null(隐藏标签)", () => {
    ModelState.label = { text: "旧标签" };
    c.Callbacks.showLabel(null, { x: 1, y: 2 });
    expect(ModelState.label).toBeNull();
    c.Callbacks.showLabel(undefined, null);
    expect(ModelState.label).toBeNull();
  });

  it("showLabel 文本+坐标:写入 label.text", () => {
    c.Callbacks.showLabel("车间", { x: 1, y: 2 });
    expect(ModelState.label).toEqual({ text: "车间" });
  });

  it("showLabel 三参 NODE 形态:材料实例槽命中 → 文本追加数据名", () => {
    const node = new THREE.Group();
    node.name = "Material_A_1";
    const material = { code: "A", name: "原材料A", type: "raw", safetyStock: 0, price: 10 } as Material;
    (c as any).materialSlots = [{ name: node.name, object: node, data: material }];
    c.Callbacks.showLabel("原材料", { x: 1, y: 2 }, node);
    expect(ModelState.label).toEqual({ text: "原材料 · 原材料A" });
  });

  it("showLabel 三参 NODE:雇员槽取 displayName;槽未命中且非设备命名 → 不追加后缀", () => {
    const node = new THREE.Group();
    node.name = "Employee1";
    const profile = { id: "E-1", displayName: "张三", employeeNo: "EMP001", workStatus: "on_duty" } as EmployeeProfile;
    (c as any).employeeSlots = [{ name: node.name, object: node, data: profile }];
    c.Callbacks.showLabel("雇员", { x: 1, y: 2 }, node);
    expect(ModelState.label).toEqual({ text: "雇员 · 张三" });
    const stranger = new THREE.Group();
    stranger.name = "Untracked";
    c.Callbacks.showLabel("悬停", { x: 1, y: 2 }, stranger);
    expect(ModelState.label).toEqual({ text: "悬停" });
  });

  it("showLabel 三参 NODE 设备命名模式(Equipment2):从 ModelState.equipments 按序号取设备名", () => {
    ModelState.equipments = [equipmentOf("EQ-001", "车床", "idle"), equipmentOf("EQ-002", "注塑机", "idle")];
    const node = new THREE.Group();
    node.name = "Equipment2";
    c.Callbacks.showLabel("设备", { x: 1, y: 2 }, node);
    expect(ModelState.label).toEqual({ text: "设备 · 注塑机" });
  });

  it("showMaterialInfo/showProductInfo/showEmployeeInfo 的 false 分支:对应详情卡置 null", () => {
    ModelState.materialDetail = { name: "x", price: 1 };
    ModelState.productDetail = { name: "y", price: 2 };
    ModelState.employeeDetail = { name: "z", employeeNo: "E", deptName: "", positionName: "", genderAge: "", education: "", workStatusText: "" };
    c.Callbacks.showMaterialInfo(false);
    c.Callbacks.showProductInfo(false);
    c.Callbacks.showEmployeeInfo(false);
    expect(ModelState.materialDetail).toBeNull();
    expect(ModelState.productDetail).toBeNull();
    expect(ModelState.employeeDetail).toBeNull();
  });

  it("showMaterialInfo true+槽命中:结构化详情(name/price);槽未命中 price 兜底 null;showEmployeeInfo true:带工号", () => {
    const node = new THREE.Group();
    node.name = "Material_A_1";
    const material = { code: "A", name: "原材料A", type: "raw", safetyStock: 0, price: 10 } as Material;
    (c as any).materialSlots = [{ name: node.name, object: node, data: material }];
    c.Callbacks.showMaterialInfo(true, node);
    expect(ModelState.materialDetail).toEqual({ name: "原材料A", price: 10 });
    c.Callbacks.showMaterialInfo(true, new THREE.Group()); // 槽未命中:只显名字
    expect(ModelState.materialDetail).toEqual({ name: "", price: null });
    const emp = new THREE.Group();
    emp.name = "Employee1";
    (c as any).employeeSlots = [{ name: emp.name, object: emp, data: { id: "E", displayName: "张三", employeeNo: "EMP001", workStatus: "on_duty", deptId: "DEP-03", positionId: "POS-04", gender: "male", age: 32, education: "本科" } as EmployeeProfile }];
    c.Callbacks.showEmployeeInfo(true, emp);
    // H2 扩展：字典未装载（单测无部门数据）→ 翻名兜底回显 id；性别/年龄/学历/在岗状态随真实体就绪
    expect(ModelState.employeeDetail).toEqual({
      name: "张三", employeeNo: "EMP001", deptName: "DEP-03", positionName: "POS-04",
      genderAge: "男 · 32 岁", education: "本科", workStatusText: "在岗",
    });
  });

  it("showEquipmentBasic 坐标缺失 → 清空;正常形态 → 简卡(displayName/status 取设备快照)", () => {
    c.Callbacks.showEquipmentBasic(null);
    expect(ModelState.equipmentBasic).toBeNull();
    ModelState.equipments = [equipmentOf("EQ-001", "注塑机", "occupied", "WO-0001")];
    const node = new THREE.Group();
    node.name = "Equipment1";
    c.Callbacks.showEquipmentBasic({ x: 5, y: 6 }, node);
    expect(ModelState.equipmentBasic).toEqual({
      name: "Equipment1", displayName: "注塑机", status: "occupied", workOrderText: null, productText: null, progressText: null,
    });
  });

  it("showEquipmentInfo true:先拉工单快照,详情卡带工单/产品/进度;false 清空", async () => {
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({
      code: 0, data: [{ id: "WO-0001", productCode: "AA", qty: 10, completedQty: 3, pickedQty: {} }] as unknown as WorkOrder[],
    } as never);
    ModelState.equipments = [equipmentOf("EQ-001", "注塑机", "occupied", "WO-0001")];
    const node = new THREE.Group();
    node.name = "Equipment1";
    await c.Callbacks.showEquipmentInfo(true, node);
    expect(vi.mocked(apis.QueryWorkOrders)).toHaveBeenCalled();
    expect(ModelState.equipmentInfo).toEqual({
      name: "Equipment1", displayName: "注塑机", status: "occupied", workOrderText: "WO-0001", productText: "AA", progressText: "3/10",
    });
    c.Callbacks.showEquipmentInfo(false);
    expect(ModelState.equipmentInfo).toBeNull();
  });

  it("hideTree/showTree/translucent 无 world(scene null):直接 throw(报错交引擎中止链)", () => {
    expect(() => c.Callbacks.hideTree("IdWorkShopInside")).toThrow(/hideTree 失败/);
    expect(() => c.Callbacks.showTree("IdWorkShopInside")).toThrow(/showTree 失败/);
    expect(() => c.Callbacks.translucent("Factory", 0.5)).toThrow(/translucent 失败/);
  });

  it("注入 fake scene:树操作命中子树生效(visible/不抛);名字未命中 throw", () => {
    (c as any).world = fakeWorld; // scene getter 走 world.scene
    const factory = new THREE.Group();
    factory.name = "Factory";
    const inside = new THREE.Group();
    inside.name = "IdWorkShopInside";
    fakeWorld.scene.add(factory, inside);
    expect(() => c.Callbacks.hideTree("IdWorkShopInside")).not.toThrow();
    expect(inside.visible).toBe(false);
    expect(() => c.Callbacks.showTree("IdWorkShopInside")).not.toThrow();
    expect(inside.visible).toBe(true);
    expect(() => c.Callbacks.translucent("Factory", 0.5)).not.toThrow();
    expect(() => c.Callbacks.hideTree("Nope")).toThrow(/hideTree 失败/);
  });

  it("refreshStatus:重拉设备快照并更新 ModelState(无实例槽时仅数据刷新)", async () => {
    vi.mocked(apis.QueryEquipments).mockResolvedValue({
      code: 0, data: [equipmentOf("EQ-001", "注塑机", "idle")],
    } as never);
    await c.Callbacks.refreshStatus();
    expect(ModelState.equipments).toHaveLength(1);
    expect(ModelState.equipments[0]!.name).toBe("注塑机");
  });
});

// ── 2. HandleClick 进层守卫 ──

describe("HandleClick 进层守卫", () => {
  it("无 world 点击:安全 return(不抛、stack 不动、mousePos 不更新)", () => {
    expect(() => c.HandleClick({ clientX: 10, clientY: 10 })).not.toThrow();
    expect((c as any).stack).toEqual([]);
    expect(ModelState.mousePos).toEqual({ x: 0, y: 0 });
  });

  it("IsFlying 飞行中点击:拾取不执行(mousePos 不更新、picker.pick 未调)", () => {
    fakeWorld.rig.IsFlying = true;
    (c as any).world = fakeWorld;
    const pickSpy = vi.spyOn((c as any).picker, "pick");
    c.HandleClick({ clientX: 10, clientY: 10 });
    expect(pickSpy).not.toHaveBeenCalled();
    expect(ModelState.mousePos).toEqual({ x: 0, y: 0 });
  });

  it("命中组不在当前层配置(children 无该 node_name):直接返回,stack 不变", async () => {
    (c as any).world = fakeWorld;
    (c as any).stack = [{ group: groupOf(), node: null }];
    await (c as any).HandleClickHit({ id: "Unknown", node: new THREE.Group() });
    expect((c as any).stack).toHaveLength(1);
    expect(ModelState.path).toEqual([]);
  });

  // click 守卫取 runExpression 结果的 ok 布尔(与 RunExpr 内部同款写法):失败拦截进层(规则 3/越权防护)
  it("click 表达式抛错:守卫拦截不进层(规则 3)——记录链失败,stack/path 不动", async () => {
    (c as any).world = fakeWorld;
    const shop = groupOf({ node_name: "WorkShopGroup", layer_name: "车间", callbacks: { click: 'boom("权限失败")' } });
    (c as any).stack = [{ group: groupOf({ children: [shop] }), node: null }];
    (c as any).Callbacks.boom = () => { throw new Error("权限失败"); };
    await (c as any).HandleClickHit({ id: "WorkShopGroup", node: new THREE.Group() });
    expect(errSpy).toHaveBeenCalledWith("[DTWIN] 回调链执行失败,已中止该链:", expect.any(Error)); // 引擎侧失败可见
    expect((c as any).stack).toHaveLength(1); // click 失败:不进入下一层
    expect(ModelState.path).toEqual([]);
  });

  it("click 通过:进层编排完成——stack 增长、path 增长(layer_name)、Loading 复位", async () => {
    (c as any).world = fakeWorld;
    const node = new THREE.Group();
    const shop = groupOf({ node_name: "WorkShopGroup", layer_name: "车间", callbacks: {} });
    (c as any).stack = [{ group: groupOf({ children: [shop] }), node: null }];
    await (c as any).HandleClickHit({ id: "WorkShopGroup", node });
    expect((c as any).stack).toHaveLength(2); // root + 车间
    expect(ModelState.path).toEqual(["车间"]);
    expect(ModelState.loading).toBe(false); // dive_from 的 Loading 在 finally 复位
  });
});

// ── 3. Back 返回链 ──

describe("Back 返回链", () => {
  /** 两层 stack(root + 车间)+ 初始快照——Back 用例的标准装载态(表达式一律双引号,callback-expr 文法只认双引号字符串) */
  function loadStack(extraCurrent: Record<string, string> = {}, extraRoot: Record<string, string> = {}) {
    const shop = groupOf({ node_name: "WorkShopGroup", layer_name: "车间", callbacks: { back_to: "consoleLog(\"bt\")", leave: "consoleLog(\"l\")", ...extraCurrent } });
    const root = groupOf({ callbacks: { back_from: "consoleLog(\"bf\")", enter: "consoleLog(\"e\")", ...extraRoot } });
    (c as any).stack = [{ group: root, node: null }, { group: shop, node: new THREE.Group() }];
    (c as any).initialSnapshot = { position: new THREE.Vector3(60, 40, 60), target: new THREE.Vector3(0, 3, 0) };
    (c as any).world = fakeWorld;
    ModelState.path = ["车间"];
  }

  it("无 world / IsFlying / stack≤1:Back 安全 return(不动任何状态)", async () => {
    await c.Back(); // 无 world
    expect(ModelState.path).toEqual([]);
    (c as any).world = fakeWorld;
    fakeWorld.rig.IsFlying = true;
    await c.Back(); // 飞行中
    expect(ModelState.path).toEqual([]);
    fakeWorld.rig.IsFlying = false;
    (c as any).stack = [{ group: groupOf(), node: null }];
    await c.Back(); // 仅 root 层
    expect((c as any).stack).toHaveLength(1);
    expect(fakeWorld.rig.flyTo).not.toHaveBeenCalled();
  });

  it("多层返回:RunExpr 按序 back_to → leave → back_from → enter,path 缩短,flyTo 应用初始快照位姿", async () => {
    loadStack();
    const runSpy = vi.spyOn(c as any, "RunExpr");
    await c.Back();
    expect(runSpy.mock.calls.map((r) => r[2])).toEqual([
      "WorkShopGroup.back_to", "WorkShopGroup.leave", "undefined.back_from", "undefined.enter",
    ]);
    expect((c as any).stack).toHaveLength(1); // 已弹栈
    expect(ModelState.path).toEqual([]);
    expect(fakeWorld.rig.flyTo).toHaveBeenCalledTimes(1);
    const pose = (fakeWorld.rig.flyTo.mock.calls as unknown[][])[0]![0] as { position: THREE.Vector3; target: THREE.Vector3 };
    expect(pose.position).toBeInstanceOf(THREE.Vector3);
    expect(ModelState.loading).toBe(false);
  });

  it("back_to 失败:链中止——leave/back_from/enter 不执行、stack/path 不动、flyTo 未调", async () => {
    loadStack({ back_to: "boom()" });
    (c as any).Callbacks.boom = () => { throw new Error("x"); };
    const runSpy = vi.spyOn(c as any, "RunExpr");
    await c.Back();
    expect(runSpy.mock.calls.map((r) => r[2])).toEqual(["WorkShopGroup.back_to"]); // 后续全部中止
    expect((c as any).stack).toHaveLength(2);
    expect(ModelState.path).toEqual(["车间"]);
    expect(fakeWorld.rig.flyTo).not.toHaveBeenCalled();
  });

  it("leave 失败同样中止:back_from/enter 不执行、stack/path 不动", async () => {
    loadStack({ leave: "boom()" });
    (c as any).Callbacks.boom = () => { throw new Error("x"); };
    const runSpy = vi.spyOn(c as any, "RunExpr");
    await c.Back();
    expect(runSpy.mock.calls.map((r) => r[2])).toEqual(["WorkShopGroup.back_to", "WorkShopGroup.leave"]);
    expect((c as any).stack).toHaveLength(2); // 未弹栈
    expect(ModelState.path).toEqual(["车间"]);
    expect(fakeWorld.rig.flyTo).not.toHaveBeenCalled();
  });

  it("back_from 失败:enter 不执行、flyTo 未调、path 不变(弹栈已发生为现状行为)", async () => {
    loadStack({}, { back_from: "boom()" });
    (c as any).Callbacks.boom = () => { throw new Error("x"); };
    const runSpy = vi.spyOn(c as any, "RunExpr");
    await c.Back();
    expect(runSpy.mock.calls.map((r) => r[2])).toEqual([
      "WorkShopGroup.back_to", "WorkShopGroup.leave", "undefined.back_from",
    ]);
    expect(fakeWorld.rig.flyTo).not.toHaveBeenCalled();
    expect(ModelState.path).toEqual(["车间"]); // path 缩短只在链走完后
  });

  it("enter 失败只记录:层切换照常完成——path 缩短、flyTo 应用", async () => {
    loadStack({}, { enter: "boom()" });
    (c as any).Callbacks.boom = () => { throw new Error("x"); };
    await c.Back();
    expect((c as any).stack).toHaveLength(1);
    expect(ModelState.path).toEqual([]);
    expect(fakeWorld.rig.flyTo).toHaveBeenCalledTimes(1);
  });
});

// ── 4. RunExpr 表达式语义 ──

describe("RunExpr 表达式语义", () => {
  it("src 为 undefined:无回调直接通过(返回 true)", async () => {
    await expect((c as any).RunExpr(undefined, {}, "任意时机")).resolves.toBe(true);
  });

  it("表达式抛错:返回 false + console.error(带时机名),不 throw", async () => {
    const ok = await (c as any).RunExpr('hideTree("Nope")', {}, "leave"); // 无 world 时 hideTree throw → 链失败
    expect(ok).toBe(false);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("leave 回调失败"));
  });

  it("注册表缺失的方法名:引擎 warn 跳过不算失败(返回 true)", async () => {
    const ok = await (c as any).RunExpr("notRegistered()", {}, "enter");
    expect(ok).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("notRegistered"));
  });

  it("注册表正常方法:执行成功返回 true", async () => {
    const ok = await (c as any).RunExpr('consoleLog("hi")', {}, "enter");
    expect(ok).toBe(true);
    expect(logSpy).toHaveBeenCalledWith("[DTWIN callback]", "hi");
  });
});

// ── 5. Mount/Unmount 卸载竞态(验证 A3 三守卫) ──

describe("Mount/Unmount 卸载竞态(A3 修复)", () => {
  it("守卫1:init_func 装载挂起期间 Unmount → Mount 正常 resolve 不抛 TypeError,不置错误、不写快照", async () => {
    const gate = deferred<THREE.Object3D>();
    vi.mocked(instantiatePrefab).mockImplementation(() => gate.promise);
    const mountPromise = c.Mount(makeContainer());
    await vi.waitFor(() => expect(vi.mocked(instantiatePrefab)).toHaveBeenCalledTimes(1)); // LoadPrefab 已挂起在实例化
    c.Unmount(); // 竞态:装载期间路由切走
    gate.resolve(new THREE.Group());
    await expect(mountPromise).resolves.toBeUndefined(); // A3 前这里会冒 TypeError
    expect(ModelState.ready).toBe(false);
    expect(ModelState.error).toBe(""); // 守卫先于"场景加载失败"判定,卸载不误报
    expect(ModelState.loading).toBe(false); // finally 复位
    expect((c as any).initialSnapshot).toBeNull();
    expect((c as any).stack).toEqual([]); // 守卫1 在 stack 赋值前,卸载后不被重写
    expect((c as any).pollTimer).toBe(0); // 未启动轮询
  });

  it("守卫3:orbit flyTo 挂起期间 Unmount → 初始快照不写入(world.camera 解引用被守卫拦截)", async () => {
    vi.mocked(instantiatePrefab).mockResolvedValue(new THREE.Group());
    const flyGate = deferred<void>();
    fakeWorld.rig.flyTo = vi.fn(() => flyGate.promise);
    const mountPromise = c.Mount(makeContainer());
    await vi.waitFor(() => expect(fakeWorld.rig.flyTo).toHaveBeenCalledTimes(1)); // root orbit 自动取景挂起
    c.Unmount();
    flyGate.resolve();
    await expect(mountPromise).resolves.toBeUndefined();
    expect(ModelState.ready).toBe(false);
    expect((c as any).initialSnapshot).toBeNull(); // 守卫3 在 initialSnapshot 解引用 camera 之前
    expect(ModelState.loading).toBe(false);
  });

  it("完整 Mount 成功:ready=true、快照落位、轮询启动、引擎 start;Unmount 全量清理", async () => {
    vi.mocked(instantiatePrefab).mockResolvedValue(new THREE.Group());
    await c.Mount(makeContainer());
    expect(ModelState.ready).toBe(true);
    expect(ModelState.loading).toBe(false);
    expect(ModelState.error).toBe("");
    expect((c as any).factoryLoaded).toBe(true); // init_func → loadPrefab("Factory") 置装载标记
    expect((c as any).stack).toHaveLength(1); // root 帧入栈
    const snapshot = (c as any).initialSnapshot as { position: THREE.Vector3; target: THREE.Vector3 };
    expect(snapshot.position).toBeInstanceOf(THREE.Vector3);
    expect(snapshot.target).toEqual(fakeWorld.rig.controls.target); // target 取自滑轨注视点(clone 同值)
    expect(fakeWorld.start).toHaveBeenCalledTimes(1);
    expect(fakeWorld.composer.addPass).toHaveBeenCalledTimes(1); // Outliner 描边 pass 装配
    expect((c as any).pollTimer).not.toBe(0); // StartPolling 生效
    c.Unmount();
    expect((c as any).world).toBeNull();
    expect((c as any).pollTimer).toBe(0);
    expect(fakeWorld.dispose).toHaveBeenCalledTimes(1);
  });

  it("Mount 幂等:world 已挂载时再次 Mount 直接返回,不重复创建引擎", async () => {
    vi.mocked(instantiatePrefab).mockResolvedValue(new THREE.Group());
    await c.Mount(makeContainer());
    await c.Mount(makeContainer());
    expect(vi.mocked(TwinWorld.create)).toHaveBeenCalledTimes(1);
    expect(fakeWorld.start).toHaveBeenCalledTimes(1);
  });

  it("卸载后 ready/path 数据态保留(Unmount 范围),仅 Reset 归零——清理范围对照", async () => {
    vi.mocked(instantiatePrefab).mockResolvedValue(new THREE.Group());
    await c.Mount(makeContainer());
    ModelState.path = ["车间"];
    c.Unmount();
    expect(ModelState.ready).toBe(true); // Unmount 不清 ready(重进 Mount 前仍为旧值)
    expect(ModelState.path).toEqual(["车间"]);
    expect(ModelState.label).toBeNull(); // 信息态随卸载清空
    c.Reset();
    expect(ModelState.ready).toBe(false);
    expect(ModelState.path).toEqual([]);
  });
});

// ── 6. Reset 会话清理 ──

describe("Reset 会话清理", () => {
  it("装载过态 Reset:stack/装载标记/实例槽/setting/快照/工单 与 ModelState 全归零", () => {
    const node = new THREE.Group();
    node.name = "Equipment1";
    (c as any).world = fakeWorld;
    (c as any).stack = [{ group: groupOf(), node: null }, { group: groupOf(), node }];
    (c as any).factoryLoaded = true;
    (c as any).equipmentsLoaded = true;
    (c as any).materialSlots = [{ name: "M", object: node, data: {} }];
    (c as any).equipmentSlots = [{ name: "Equipment1", object: node, data: {} }];
    (c as any).setting = { prefab_map: {} } as never;
    (c as any).initialSnapshot = { position: new THREE.Vector3(), target: new THREE.Vector3() };
    (c as any).workOrders = [{ id: "WO-0001" }];
    Object.assign(ModelState, {
      loading: true, error: "旧错误", ready: true, path: ["车间"],
      equipments: [equipmentOf("EQ-001", "注塑机", "idle")], label: { text: "标签" },
      materialDetail: { name: "原材料A", price: 10 }, leftPanel: { kind: "material", title: "t", rows: [], capacity: 500 },
      mousePos: { x: 9, y: 9 },
    });
    c.Reset();
    expect((c as any).world).toBeNull();
    expect((c as any).stack).toEqual([]);
    expect((c as any).factoryLoaded).toBe(false);
    expect((c as any).equipmentsLoaded).toBe(false);
    expect((c as any).equipmentSlots).toEqual([]);
    expect((c as any).materialSlots).toEqual([]);
    expect((c as any).setting).toBeNull();
    expect((c as any).initialSnapshot).toBeNull();
    expect((c as any).workOrders).toEqual([]);
    expect(ModelState.loading).toBe(false);
    expect(ModelState.error).toBe("");
    expect(ModelState.ready).toBe(false);
    expect(ModelState.path).toEqual([]);
    expect(ModelState.equipments).toEqual([]);
    expect(ModelState.label).toBeNull();
    expect(ModelState.materialDetail).toBeNull();
    expect(ModelState.leftPanel).toBeNull();
    expect(ModelState.mousePos).toEqual({ x: 0, y: 0 });
  });
});

// ── 7. D10 已离职过滤（审批流联动） ──

describe("D10 已离职过滤(审批流联动)", () => {
  it("3D 雇员层与宿舍面板均剔除 resigned;showEmployeeInfo 文案三态(在岗/请假/已离职)", async () => {
    vi.mocked(instantiatePrefab).mockResolvedValue(new THREE.Group());
    await c.Mount(makeContainer()); // 需要 world + setting（LoadDynamic 前置）
    const mk = (id: string, name: string, workStatus: string): EmployeeProfile =>
      ({
        id, name, pinyin: "testemp", displayName: name, employeeNo: `EMP-${id}`, workStatus, deptId: "DEP-01", positionId: "POS-01",
        phone: "", photo: "", address: { text: "", lng: 0, lat: 0 }, age: 30, gender: "male", salary: 1000,
        certificates: [], education: "本科", userId: null, approvalId: null, annualLeaveDays: 10, leaderId: null, createdAt: 0, createdBy: "", updatedAt: 0,
      }) as EmployeeProfile;
    const pendingCreate = { ...mk("EE-0004", "待入职者", "on_duty"), pendingOp: "create" };
    const list = [mk("EE-0001", "在职者", "on_duty"), mk("EE-0002", "请假者", "leave"), mk("EE-0003", "离职者", "resigned"), pendingCreate];
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 0, data: list } as never);

    await (c as any).LoadDynamic("employees", null, null);
    expect((c as any).employeeSlots).toHaveLength(2); // 已离职 + 待审批入职（pendingOp=create）均不进车间场景
    expect((c as any).employeeSlots.map((s: { data: EmployeeProfile }) => s.data.workStatus)).toEqual(["on_duty", "leave"]);

    await (c as any).ToggleDormitoryPanel(true);
    expect(ModelState.leftPanel!.rows).toHaveLength(2); // 已离职 + 待审批入职均不进宿舍
    expect(ModelState.leftPanel!.rows.map((r) => r.status)).toEqual(["on_duty", "leave"]);

    const inNode = new THREE.Group();
    inNode.name = (c as any).employeeSlots[0].name;
    c.Callbacks.showEmployeeInfo(true, inNode);
    expect(ModelState.employeeDetail!.workStatusText).toBe("在岗");

    const restNode = new THREE.Group();
    restNode.name = (c as any).employeeSlots[1].name;
    c.Callbacks.showEmployeeInfo(true, restNode);
    expect(ModelState.employeeDetail!.workStatusText).toBe("请假");

    // resigned 文案：历史槽命中时兜底三态映射（已离职员工可能已不在新列表）
    const goneNode = new THREE.Group();
    goneNode.name = "EmployeeGone";
    (c as any).employeeSlots.push({ name: goneNode.name, object: goneNode, data: mk("EE-0009", "离职者", "resigned") });
    c.Callbacks.showEmployeeInfo(true, goneNode);
    expect(ModelState.employeeDetail!.workStatusText).toBe("已离职");
  });
});
