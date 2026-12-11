// 工单域页面（D5）：列表/新建/执行工作台（mock apis 层，绕开真实 WebCrypto 延迟；对齐 ERP 域 spec 模式）。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/MES/modules/Workorder/views/List.vue";
import Create from "@/modules/Admin/modules/MES/modules/Workorder/views/Create.vue";
import Execute from "@/modules/Admin/modules/MES/modules/Workorder/views/Execute.vue";
import WorkorderController from "@/modules/Admin/modules/MES/modules/Workorder/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { Bom, Equipment, InventoryItem, InventoryMovement, ProductionOrder, User, WorkOrder } from "@/modules/Admin/modules/Server/core";

const MOCK_USERS: User[] = [
  { id: "U-001", username: "admin", passwordHash: "x", phone: "18500000000", displayName: "超级管理员", roleIds: [], deleted: false, createdAt: 0, updatedAt: 0 },
];

const MOCK_MOS: ProductionOrder[] = [
  {
    id: "MO-0001", productCode: "AA", qty: 50, completedQty: 0, scrappedQty: 0,
    status: "released", reviewedBy: "U-001", approvedAt: 1700000000000, deleted: false,
    createdAt: 1700000000000, createdBy: "U-001", updatedAt: 1700000000000,
  },
  {
    id: "MO-0002", productCode: "AB", qty: 2, completedQty: 2, scrappedQty: 0,
    status: "completed", reviewedBy: "U-001", approvedAt: 1700000000000, deleted: false,
    createdAt: 1700000000000, createdBy: "U-001", updatedAt: 1700000000000,
  },
];

const MOCK_BOMS: Bom[] = [
  { id: "BOM-AA-v1", productCode: "AA", version: 1, lines: [{ materialCode: "A", qty: 2 }], status: "active", ecoId: null, createdAt: 1700000000000 },
  { id: "BOM-AB-v1", productCode: "AB", version: 1, lines: [{ materialCode: "A", qty: 1 }, { materialCode: "B", qty: 1 }], status: "active", ecoId: null, createdAt: 1700000000000 },
];

const MOCK_INVENTORY: InventoryItem[] = [
  { materialCode: "A", qty: 80, openingBalance: 0 },
  { materialCode: "B", qty: 100, openingBalance: 0 },
];

const MOCK_EQUIPMENTS: Equipment[] = [
  { id: "EQ-001", name: "CNC-01", status: "occupied", workOrderId: "WO-0003" },
  { id: "EQ-002", name: "CNC-02", status: "idle", workOrderId: null },
  { id: "EQ-003", name: "ASM-01", status: "maintenance", workOrderId: null },
];

// 工单材料台账流水（D26）：WO-0002 领料 A×20；WO-0004 成品入库 AA×10
const MOCK_MOVEMENTS: InventoryMovement[] = [
  { id: "MV-0001", at: 1700000000000, materialCode: "A", qty: 20, direction: "out", refType: "wo_picking", refId: "WO-0002" },
  { id: "MV-0002", at: 1700000001000, materialCode: "AA", qty: 10, direction: "in", refType: "wo_finished_in", refId: "WO-0004" },
];

function makeWo(partial: Partial<WorkOrder> & { id: string; status: WorkOrder["status"] }): WorkOrder {
  return {
    productionOrderId: "MO-0001",
    productCode: "AA",
    qty: 10,
    bomId: "BOM-AA-v1",
    pickedQty: {},
    completedQty: 0,
    scrappedQty: 0,
    equipmentId: null,
    createdAt: 1700000000000,
    createdBy: "U-001",
    updatedAt: 1700000000000,
    ...partial,
  };
}

const MOCK_WORK_ORDERS: WorkOrder[] = [
  makeWo({ id: "WO-0001", status: "created" }),
  makeWo({ id: "WO-0002", status: "picked", pickedQty: { A: 20 } }),
  makeWo({ id: "WO-0003", status: "in_progress", pickedQty: { A: 20 }, equipmentId: "EQ-001" }),
  makeWo({ id: "WO-0004", status: "completed", completedQty: 10, productionOrderId: "MO-0002", productCode: "AB" }),
  makeWo({ id: "WO-0005", status: "cancelled" }),
];

vi.mock("@/modules/Admin/modules/MES/modules/Workorder/apis", () => ({
  QueryWorkOrders: vi.fn(),
  QueryProductionOrders: vi.fn(),
  QueryBoms: vi.fn(),
  QueryInventory: vi.fn(),
  QueryUsers: vi.fn(),
  QueryEquipments: vi.fn(),
  QueryMovements: vi.fn(),
  CreateWo: vi.fn(),
  PickWo: vi.fn(),
  StartWo: vi.fn(),
  ReportWo: vi.fn(),
  CancelWo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/MES/modules/Workorder/apis";

function restubApis(): void {
  vi.mocked(apis.QueryWorkOrders).mockResolvedValue({ code: 0, data: MOCK_WORK_ORDERS });
  vi.mocked(apis.QueryProductionOrders).mockResolvedValue({ code: 0, data: MOCK_MOS });
  vi.mocked(apis.QueryBoms).mockResolvedValue({ code: 0, data: MOCK_BOMS });
  vi.mocked(apis.QueryInventory).mockResolvedValue({ code: 0, data: MOCK_INVENTORY });
  vi.mocked(apis.QueryUsers).mockResolvedValue({ code: 0, data: MOCK_USERS });
  vi.mocked(apis.QueryEquipments).mockResolvedValue({ code: 0, data: MOCK_EQUIPMENTS });
  vi.mocked(apis.QueryMovements).mockResolvedValue({ code: 0, data: MOCK_MOVEMENTS });
  vi.mocked(apis.CreateWo).mockResolvedValue({ code: 0, data: { id: "WO-0100" } });
  vi.mocked(apis.PickWo).mockResolvedValue({ code: 0, data: { id: "WO-0001", pickedQty: { A: 20 } } });
  vi.mocked(apis.StartWo).mockResolvedValue({ code: 0, data: { id: "WO-0002", equipmentId: "EQ-002" } });
  vi.mocked(apis.ReportWo).mockResolvedValue({ code: 0, data: { id: "WO-0003", qualified: 3, defective: 7 } });
  vi.mocked(apis.CancelWo).mockResolvedValue({ code: 0, data: { id: "WO-0002", qualified: 0, defective: 0 } });
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/mes/workorder/list", name: "mes-workorder-list", component: List },
      { path: "/admin/mes/workorder/create", name: "mes-workorder-create", component: Create },
      { path: "/admin/mes/workorder/execute", name: "mes-workorder-execute", component: Execute },
    ],
  });
}

const NOOP_PERM = { perm: {} };

function resetModel(): void {
  const c = WorkorderController.Inst;
  c.Orders = [];
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
  c.ProductionOrders = [];
  c.Boms = [];
  c.InventoryItems = [];
  c.Users = [];
  c.Equipments = [];
  c.Movements = [];
  c.SelectedId = "";
  c.CreateMoId = "";
  c.CreateQty = 0;
  c.Submitting = false;
  c.CreateError = "";
  useToasts().items.length = 0;
}

describe("工单列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("渲染全部工单行 + 状态徽标文案 + 创建人名字", async () => {
    const router = freshRouter();
    await router.push("/admin/mes/workorder/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(5);
    const firstRow = wrapper.find(".data-table__row");
    expect(firstRow.text()).toContain("AA");
    expect(firstRow.text()).toContain("待领料");
    expect(firstRow.text()).toContain("超级管理员");
    wrapper.unmount();
  });

  it("picked 抽屉：材料台账显示领料流水 + 取消为确认式纯取消（D29 未开工不申报）", async () => {
    const router = freshRouter();
    await router.push("/admin/mes/workorder/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    // picked 行（第 2 行）：台账按 refId 聚合显示领料出库流水
    await wrapper.findAll(".data-table__row")[1]!.trigger("click");
    const ledger = wrapper.find(".doc-list__lines");
    expect(ledger.text()).toContain("领料出库");
    expect(ledger.text()).toContain("20");

    // 取消 → 确认式弹窗（无申报输入框，D29）→ 提交 0/0 全额退料
    await wrapper.find(".doc-list__op").trigger("click");
    expect(wrapper.find(".doc-list__receive").text()).toContain("已领料未开工");
    expect(wrapper.findAll(".doc-list__receive-field input")).toHaveLength(0);
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CancelWo)).toHaveBeenCalledWith("WO-0002", 0, 0);
    expect(useToasts().items.some((t) => t.message.includes("工单已取消"))).toBe(true);
    wrapper.unmount();
  });

  it("取消结清申报：加工中工单录入合格/报废提交（D26）", async () => {
    const router = freshRouter();
    await router.push("/admin/mes/workorder/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[2]!.trigger("click"); // WO-0003 in_progress，批量 10
    await wrapper.find(".doc-list__op").trigger("click");
    const inputs = wrapper.findAll(".doc-list__receive-field input");
    await inputs[0]!.setValue("2");
    await inputs[1]!.setValue("1");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CancelWo)).toHaveBeenCalledWith("WO-0003", 2, 1);
    expect(useToasts().items.some((t) => t.message.includes("取消结清"))).toBe(true);
    wrapper.unmount();
  });

  it("取消结清守卫拦截：申报和 > 批量拦截（5010 预检）；= 批量满额补报合法（D28）", async () => {
    const router = freshRouter();
    await router.push("/admin/mes/workorder/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[2]!.trigger("click"); // WO-0003 in_progress 批量 10
    await wrapper.find(".doc-list__op").trigger("click");
    const inputs = wrapper.findAll(".doc-list__receive-field input");
    // 和 > 批量 → 拦截
    await inputs[0]!.setValue("6");
    await inputs[1]!.setValue("5"); // 6+5 = 11 > 10
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    expect(wrapper.find(".doc-list__receive-error").text()).toContain("超过工单批量");
    expect(vi.mocked(apis.CancelWo)).not.toHaveBeenCalled();
    // 和 = 批量 → 满额补报放行（D28）
    await inputs[0]!.setValue("10");
    await inputs[1]!.setValue("0");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CancelWo)).toHaveBeenCalledWith("WO-0003", 10, 0);
    wrapper.unmount();
  });
});

describe("工单新建页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  function mountCreate() {
    const router = freshRouter();
    return { router, wrapper: mount(Create, { global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } } }) };
  }

  it("MO 下拉仅列 released/in_production（completed 不可选）", async () => {
    const { router, wrapper } = mountCreate();
    await router.isReady();
    await flushPromises();
    const options = wrapper.findAll("select option").map((o) => o.text());
    expect(options.join("|")).toContain("MO-0001");
    expect(options.join("|")).not.toContain("MO-0002"); // completed 不可开工单
    wrapper.unmount();
  });

  it("配额 0 的已下达 MO 不进下拉（v1.2-r20）", async () => {
    vi.mocked(apis.QueryProductionOrders).mockResolvedValue({
      code: 0,
      data: [
        ...MOCK_MOS,
        { id: "MO-0003", productCode: "BB", qty: 2, completedQty: 0, scrappedQty: 0, status: "released", reviewedBy: null, approvedAt: null, deleted: false, createdAt: 1700000000000, createdBy: "U-001", updatedAt: 1700000000000 },
      ],
    });
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({
      code: 0,
      data: [
        ...MOCK_WORK_ORDERS,
        makeWo({ id: "WO-0006", productionOrderId: "MO-0003", productCode: "BB", qty: 2, status: "picked", pickedQty: { B: 4 }, bomId: "BOM-BB-v1" }),
      ],
    });
    const { router, wrapper } = mountCreate();
    await router.isReady();
    await flushPromises();
    const options = wrapper.findAll("select option").map((o) => o.text());
    expect(options.join("|")).toContain("MO-0001"); // 配额 20 > 0 可选
    expect(options.join("|")).not.toContain("MO-0003"); // 配额 0 被滤掉
    wrapper.unmount();
  });

  it("选择 MO 后批量预填补产配额缺口（50 − 有效占用 30 = 20）", async () => {
    const { router, wrapper } = mountCreate();
    await router.isReady();
    await flushPromises();
    await wrapper.find("select").setValue("MO-0001");
    expect(WorkorderController.Inst.CreateQty).toBe(20); // MO.qty 50 − Σ有效工单 30（WO-0004 属 MO-0002 不计）
    wrapper.unmount();
  });

  it("校验拦截：批量 0 / 超配额不发请求", async () => {
    const { router, wrapper } = mountCreate();
    await router.isReady();
    await flushPromises();
    await wrapper.find("select").setValue("MO-0001");
    const c = WorkorderController.Inst;
    c.CreateQty = 0;
    await wrapper.find(".doc-create__submit").trigger("click");
    expect(c.CreateError).toContain("正整数");
    c.CreateQty = 21; // 配额 20
    await wrapper.find(".doc-create__submit").trigger("click");
    expect(c.CreateError).toContain("超出补产配额");
    expect(vi.mocked(apis.CreateWo)).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("提交成功：调用 wo.create 参数组装正确 + Toast + 跳回列表", async () => {
    const { router, wrapper } = mountCreate();
    await router.isReady();
    await flushPromises();
    await wrapper.find("select").setValue("MO-0001");
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateWo)).toHaveBeenCalledWith("MO-0001", 20);
    expect(useToasts().items.some((t) => t.message.includes("WO-0100"))).toBe(true);
    expect(router.currentRoute.value.name).toBe("mes-workorder-list");
    wrapper.unmount();
  });
});

describe("工单执行页（工作台）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  function mountExecute() {
    const router = freshRouter();
    return { router, wrapper: mount(Execute, { global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } } }) };
  }

  it("左清单仅列活动工单且按状态优先排序；选中后面板显示需料对照", async () => {
    const { router, wrapper } = mountExecute();
    await router.isReady();
    await flushPromises();
    const items = wrapper.findAll(".wo-execute__item");
    expect(items).toHaveLength(3); // created/picked/in_progress；completed/cancelled 不进清单
    expect(items[0]!.text()).toContain("WO-0001"); // created 优先
    expect(items[2]!.text()).toContain("WO-0003");

    await items[0]!.trigger("click");
    expect(wrapper.find(".wo-execute__title").text()).toContain("WO-0001");
    const table = wrapper.find(".wo-execute__table");
    expect(table.text()).toContain("20"); // 需料 = 2 × 10
    expect(table.text()).toContain("80"); // 现库存
    expect(table.text()).toContain("充足");
    expect(wrapper.findAll(".wo-execute__table tr.is-short")).toHaveLength(0);
    wrapper.unmount();
  });

  it("库存不足行标红（is-short）；操作区按状态显隐", async () => {
    // 定制一张大批量工单制造不足场景（need 100 > stock 80），不影响其他用例
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({
      code: 0,
      data: [makeWo({ id: "WO-0001", status: "created", qty: 50 })],
    });
    const { router, wrapper } = mountExecute();
    await router.isReady();
    await flushPromises();
    await wrapper.find(".wo-execute__item").trigger("click");
    const shortRow = wrapper.find(".wo-execute__table tr.is-short");
    expect(shortRow.exists()).toBe(true);
    expect(shortRow.text()).toContain("不足");
    expect(wrapper.find(".doc-list__op").text()).toBe("领料"); // created → 仅领料 + 取消

    // picked → 开工（mock 覆盖后经 controller 重查刷新面板）
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({
      code: 0,
      data: [makeWo({ id: "WO-0002", status: "picked", pickedQty: { A: 20 } })],
    });
    await WorkorderController.Inst.LoadOrders();
    await flushPromises();
    await wrapper.find(".wo-execute__item").trigger("click");
    const ops = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(ops).toContain("开工");
    expect(ops).not.toContain("领料");

    // in_progress → 报工 + 占用设备展示
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({
      code: 0,
      data: [makeWo({ id: "WO-0003", status: "in_progress", pickedQty: { A: 20 }, equipmentId: "EQ-001" })],
    });
    await WorkorderController.Inst.LoadOrders();
    await flushPromises();
    await wrapper.find(".wo-execute__item").trigger("click");
    expect(wrapper.find(".wo-execute__panel").text()).toContain("EQ-001");
    expect(wrapper.findAll(".doc-list__op").map((b) => b.text())).toContain("报工");
    wrapper.unmount();
  });

  it("报工弹窗：预填全合格、改合格数联动报废数、守恒拦截、提交参数正确", async () => {
    const { router, wrapper } = mountExecute();
    await router.isReady();
    await flushPromises();
    const items = wrapper.findAll(".wo-execute__item");
    await items[2]!.trigger("click"); // WO-0003 in_progress
    await wrapper.findAll(".doc-list__op").find((b) => b.text() === "报工")!.trigger("click");

    const inputs = wrapper.findAll(".wo-execute__report-field input");
    expect((inputs[0]!.element as HTMLInputElement).value).toBe("10"); // 预填合格 = 批量
    expect((inputs[1]!.element as HTMLInputElement).value).toBe("0");

    // 改合格数 3 → 报废数联动 7
    await inputs[0]!.setValue("3");
    expect((inputs[1]!.element as HTMLInputElement).value).toBe("7");

    // 破坏守恒（合格 3 + 报废 2 ≠ 10）→ 拦截不发请求
    await inputs[1]!.setValue("2");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    expect(wrapper.find(".wo-execute__report-error").text()).toContain("必须等于批量");
    expect(vi.mocked(apis.ReportWo)).not.toHaveBeenCalled();

    // 修正报废数 7 → 提交 wo.report
    await inputs[1]!.setValue("7");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ReportWo)).toHaveBeenCalledWith("WO-0003", 3, 7);
    expect(useToasts().items.some((t) => t.message.includes("已入库"))).toBe(true);
    wrapper.unmount();
  });

  it("开工命令：提交 wo.start 并 Toast（v1.2-r20 测试补缺）", async () => {
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({
      code: 0,
      data: [makeWo({ id: "WO-0002", status: "picked", pickedQty: { A: 20 } })],
    });
    const { router, wrapper } = mountExecute();
    await router.isReady();
    await flushPromises();
    await wrapper.find(".wo-execute__item").trigger("click");
    await wrapper.findAll(".doc-list__op").find((b) => b.text() === "开工")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.StartWo)).toHaveBeenCalledWith("WO-0002");
    expect(useToasts().items.some((t) => t.message.includes("已开工"))).toBe(true);
    wrapper.unmount();
  });

  it("领料命令经 controller 提交 wo.pick 并 Toast；库存字典同步重查（现存量即时更新，r19）", async () => {
    const { router, wrapper } = mountExecute();
    await router.isReady();
    await flushPromises();
    expect(vi.mocked(apis.QueryInventory)).toHaveBeenCalledTimes(1); // onMounted 装载
    await wrapper.find(".wo-execute__item").trigger("click"); // WO-0001 created
    await wrapper.find(".doc-list__op").trigger("click"); // 领料
    await flushPromises();
    expect(vi.mocked(apis.PickWo)).toHaveBeenCalledWith("WO-0001");
    expect(vi.mocked(apis.QueryInventory)).toHaveBeenCalledTimes(2); // 命令后重查 → 现库存列刷新
    expect(useToasts().items.some((t) => t.message.includes("领料完成"))).toBe(true);
    wrapper.unmount();
  });
});
