// 个人工作台页视图（S4）：问候区（会话昵称）/ 三统计卡 / 待办段按会话审核权限显隐（v-perm 语义在
// 视图 hasPerm）+ 创建人翻名 / 我发起按 createdBy 收窄（CurrentUser mock 供会话 id）/ 快捷入口按权限过滤 /
// 任一资源失败整体报错。apis 层整体 vi.mock；Login/apis 的 CurrentUser mock 供会话身份。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import LoginController from "@/modules/Admin/modules/Login/controller";
import Workbench from "@/modules/Admin/modules/ESS/modules/Workbench/views/Workbench.vue";
import WorkbenchController from "@/modules/Admin/modules/ESS/modules/Workbench/controller";

import type { Notification, ProductionOrder, PurchaseOrder, SalesOrder, UserName, WorkOrder } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/ESS/modules/Workbench/apis", () => ({
  QueryNotifications: vi.fn(),
  QueryPurchaseOrders: vi.fn(),
  QuerySalesOrders: vi.fn(),
  QueryProductionOrders: vi.fn(),
  QueryWorkOrders: vi.fn(),
  QueryUserNames: vi.fn(),
}));

// 会话身份（CurrentUser 读 localStorage 非响应式——mock 固定为 admin，与派生断言同一事实源）
vi.mock("@/modules/Admin/modules/Login/apis", () => ({
  CurrentUser: () => ({ id: "U-001", username: "admin", displayName: "超级管理员", roleIds: [], permissions: ["*"], dataScope: "all" as const, level: 9 }),
}));

import * as apis from "@/modules/Admin/modules/ESS/modules/Workbench/apis";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

const MOCK_NOTIFICATIONS: Notification[] = [
  { id: "NT-0001", recipientId: "U-001", kind: "state", title: "生产订单 MO-0001 已下达", refType: "mo", refId: "MO-0001", createdAt: NOW, read: false },
  { id: "NT-0002", recipientId: "U-001", kind: "audit", title: "采购单 PO-0002 审核通过", refType: "po", refId: "PO-0002", createdAt: NOW - DAY, read: true },
];
const MOCK_POS: PurchaseOrder[] = [
  { id: "PO-0001", status: "pending", createdBy: "U-007", createdAt: NOW - 3600_000, supplier: "华东原料", lines: [], reviewedBy: null, approvedAt: null, deleted: false, shipFrom: { text: "", lng: 0, lat: 0 }, updatedAt: NOW },
  { id: "PO-0002", status: "completed", createdBy: "U-001", createdAt: NOW - 2 * DAY, supplier: "华东原料", lines: [], reviewedBy: null, approvedAt: null, deleted: false, shipFrom: { text: "", lng: 0, lat: 0 }, updatedAt: NOW - DAY },
];
const MOCK_SOS: SalesOrder[] = [
  { id: "SO-0001", status: "pending", createdBy: "U-007", createdAt: NOW - 7200_000, customer: "南方电子", lines: [], reviewedBy: null, approvedAt: null, deleted: false, updatedAt: NOW },
];
const MOCK_MOS: ProductionOrder[] = [
  { id: "MO-0001", status: "in_production", createdBy: "U-001", createdAt: NOW - 3 * DAY, productCode: "AA", qty: 10, completedQty: 4, scrappedQty: 0, reviewedBy: null, approvedAt: null, deleted: false, updatedAt: NOW },
];
const MOCK_WOS: WorkOrder[] = [
  { id: "WO-0001", status: "in_progress", createdBy: "U-008", createdAt: NOW - 4 * DAY, productionOrderId: "MO-0001", productCode: "AA", qty: 10, bomId: "BOM-AA-v1", pickedQty: {}, completedQty: 0, scrappedQty: 0, equipmentId: null, updatedAt: NOW },
];
const MOCK_NAMES: UserName[] = [
  { id: "U-001", displayName: "超级管理员" },
  { id: "U-007", displayName: "张三" },
  { id: "U-008", displayName: "李四" },
];

function resetModel(): void {
  const c = WorkbenchController.Inst;
  c.Notifications = [];
  c.Pos = [];
  c.Sos = [];
  c.Mos = [];
  c.Wos = [];
  c.Names = [];
  c.Loading = false;
  c.Error = "";
}

async function mountWorkbench() {
  const wrapper = mount(Workbench, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

describe("个人工作台页视图（S4）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryNotifications).mockResolvedValue({ code: 0, data: MOCK_NOTIFICATIONS });
    vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({ code: 0, data: MOCK_POS });
    vi.mocked(apis.QuerySalesOrders).mockResolvedValue({ code: 0, data: MOCK_SOS });
    vi.mocked(apis.QueryProductionOrders).mockResolvedValue({ code: 0, data: MOCK_MOS });
    vi.mocked(apis.QueryWorkOrders).mockResolvedValue({ code: 0, data: MOCK_WOS });
    vi.mocked(apis.QueryUserNames).mockResolvedValue({ code: 0, data: MOCK_NAMES });
    resetModel();
    LoginController.Inst.DisplayName = "超级管理员";
    LoginController.Inst.Permissions = ["*"];
  });

  it("问候区显示会话昵称；三统计卡：未读 1 / 待我审核 2（po+so pending）/ 我发起 2（po+mo createdBy=U-001）", async () => {
    const wrapper = await mountWorkbench();
    expect(wrapper.find(".wb__hello").text()).toBe("你好，超级管理员");
    expect(wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""))).toEqual([
      "未读通知1", "待我审核2", "近30天我发起2", // StatCard 文本抽取去空白，含空格 label 同步压缩
    ]);
    wrapper.unmount();
  });

  it("待办段：pending 单据创建人翻名（张三）；无审核权限 → 整段隐藏", async () => {
    const wrapper = await mountWorkbench();
    const rows = wrapper.findAll(".data-table__row");
    const todoRow = rows.find((r) => r.text().includes("PO-0001"))!;
    expect(todoRow.text()).toContain("张三"); // names 字典翻名
    expect(todoRow.text()).toContain("采购单");
    wrapper.unmount();

    LoginController.Inst.Permissions = ["workbench:view"]; // 无任何审核权限
    const limited = await mountWorkbench();
    expect(limited.findAll(".wb__card")).toHaveLength(1); // 待办段整卡隐藏，仅剩"我发起"卡
    limited.unmount();
  });

  it("我发起：只收 createdBy=U-001 的单据（PO-0002/MO-0001），张三/李四的不混入；状态徽标渲染", async () => {
    const wrapper = await mountWorkbench();
    const mineSection = wrapper.findAll(".wb__card").at(-1)!;
    expect(mineSection.text()).toContain("PO-0002");
    expect(mineSection.text()).toContain("MO-0001");
    expect(mineSection.text()).not.toContain("PO-0001");
    expect(mineSection.text()).not.toContain("WO-0001"); // 李四发起的工单
    expect(mineSection.text()).toContain("已完成"); // MO_STATUS_META 状态徽标
    wrapper.unmount();
  });

  it("快捷入口按权限过滤：通配全出；无审批权限只剩通知中心", async () => {
    const wrapper = await mountWorkbench();
    const links = wrapper.findAll(".wb__quick-btn").map((b) => b.text());
    expect(links).toContain("通知中心");
    expect(links).toContain("采购审批");
    expect(links).toContain("工单执行");
    wrapper.unmount();

    LoginController.Inst.Permissions = ["menu:portal", "notif:view", "workbench:view"];
    const limited = await mountWorkbench();
    const limitedLinks = limited.findAll(".wb__quick-btn").map((b) => b.text());
    expect(limitedLinks).toEqual(["通知中心"]);
    limited.unmount();
  });

  it("任一资源失败 → 整体报错（宁缺毋错）", async () => {
    vi.mocked(apis.QueryUserNames).mockResolvedValue({ code: 1001 });
    resetModel();
    const wrapper = await mountWorkbench();
    expect(wrapper.find(".doc-list__error").text()).toBe("登录已失效或无权限");
    wrapper.unmount();
  });
});
