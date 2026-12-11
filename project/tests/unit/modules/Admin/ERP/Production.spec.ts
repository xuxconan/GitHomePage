// 生产域页面（D4/v1.8 审核流）：审核/下达/删除/归档按状态显隐（无 active BOM 错误路径）、单产品单数量新建/编辑。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/ERP/modules/Production/views/List.vue";
import Create from "@/modules/Admin/modules/ERP/modules/Production/views/Create.vue";
import ProductionController from "@/modules/Admin/modules/ERP/modules/Production/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { ProductionOrder, User } from "@/modules/Admin/modules/Server/core";

const MOCK_USERS: User[] = [
  { id: "U-001", username: "admin", passwordHash: "x", phone: "18500000000", displayName: "超级管理员", roleIds: [], deleted: false, createdAt: 0, updatedAt: 0 },
];

const MOCK_ORDERS: ProductionOrder[] = [
  {
    id: "MO-0001",
    productCode: "AA",
    qty: 20,
    completedQty: 0,
    scrappedQty: 0,
    status: "pending",
    reviewedBy: null,
    approvedAt: null,
    deleted: false,
    createdAt: 1700000000000,
    createdBy: "U-001",
    updatedAt: 1700000000000,
  },
  {
    id: "MO-0002",
    productCode: "BB",
    qty: 10,
    completedQty: 4,
    scrappedQty: 1,
    status: "in_production",
    reviewedBy: "U-001",
    approvedAt: 1700000001000,
    deleted: false,
    createdAt: 1700000001000,
    createdBy: "U-001",
    updatedAt: 1700000002000,
  },
];

vi.mock("@/modules/Admin/modules/ERP/modules/Production/apis", () => ({
  QueryProductionOrders: vi.fn(),
  QueryMaterials: vi.fn(),
  QueryUsers: vi.fn(),
  CreateMo: vi.fn(),
  UpdateMo: vi.fn(),
  AuditMo: vi.fn(),
  DeleteMo: vi.fn(),
  ReleaseMo: vi.fn(),
  CancelMo: vi.fn(),
  ArchiveMo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ERP/modules/Production/apis";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";

function restubApis(): void {
  vi.mocked(apis.QueryProductionOrders).mockResolvedValue({ code: 0, data: MOCK_ORDERS });
  vi.mocked(apis.QueryMaterials).mockResolvedValue({
    code: 0,
    data: [
      { code: "A", name: "原料A", type: "raw", price: 40 },
      { code: "AA", name: "成品AA", type: "finished", price: 100 },
      { code: "BB", name: "成品BB", type: "finished", price: 90 },
    ],
  });
  vi.mocked(apis.QueryUsers).mockResolvedValue({ code: 0, data: MOCK_USERS });
  vi.mocked(apis.CreateMo).mockResolvedValue({ code: 0, data: { id: "MO-0100" } });
  vi.mocked(apis.UpdateMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
  vi.mocked(apis.AuditMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
  vi.mocked(apis.DeleteMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
  vi.mocked(apis.ReleaseMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
  vi.mocked(apis.CancelMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
  vi.mocked(apis.ArchiveMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/erp/production/list", name: "erp-production-list", component: List },
      { path: "/admin/erp/production/create", name: "erp-production-create", component: Create },
    ],
  });
}

const NOOP_PERM = { perm: {} };

function resetModel(): void {
  const c = ProductionController.Inst;
  c.Orders = [];
  c.Loading = false;
  c.Error = "";
  c.Materials = [];
  c.Users = [];
  c.ProductCode = "";
  c.Qty = 1;
  c.Submitting = false;
  c.CreateError = "";
  useToasts().items.length = 0;
}

describe("生产订单列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("渲染数量/已完成/报废列与审核人名字", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);
    expect(wrapper.find(".data-table__row").text()).toContain("MO-0001");
    expect(wrapper.find(".data-table__row").text()).toContain("超级管理员");
    const statText = wrapper.find(".doc-list__stats").text();
    expect(statText).toContain("累计报废");
    wrapper.unmount();
  });

  it("pending 抽屉：审核通过/驳回 + 编辑/删除；审核通过后下达失败（无 active BOM）Toast error 保留抽屉", async () => {
    vi.mocked(apis.ReleaseMo).mockResolvedValue({ code: ERROR_CODE.MO_NO_ACTIVE_BOM, data: undefined });
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    const ops = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(ops).toEqual(["审核通过", "审核驳回", "编辑", "删除", "取消"]); // v1.2-r20 补 pending 取消入口
    // 先审核通过 → 重查（mock 更新为 approved 快照）→ 操作区切为 [下达, 归档]
    await wrapper.findAll(".doc-list__op")[0]!.trigger("click");
    await flushPromises();
    expect(useToasts().items[0]!.type).toBe("success");
    vi.mocked(apis.QueryProductionOrders).mockResolvedValue({
      code: 0,
      data: [{ ...MOCK_ORDERS[0]!, status: "approved" }],
    });
    await ProductionController.Inst.LoadOrders();
    await flushPromises();
    // 重新点击行 → 抽屉 current 同步为 approved 快照（视图态语义）
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    const opsAfter = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(opsAfter).toEqual(["下达", "归档"]);
    // 下达失败（无 active BOM）→ error Toast + 抽屉保留
    await wrapper.findAll(".doc-list__op")[0]!.trigger("click");
    await flushPromises();
    expect(useToasts().items[1]!.type).toBe("error");
    expect(wrapper.find(".detail-drawer").exists()).toBe(true);
    wrapper.unmount();
  });

  it("in_production 抽屉：仅取消（MES 域职责，只读推进）", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[1]!.trigger("click");
    const ops = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(ops).toEqual(["取消"]);
    wrapper.unmount();
  });

  // ── 命令触发（v1.2-r20 测试补缺：Delete/Cancel/Archive 此前仅 mock 未触发）──
  it("pending 删除：提交 mo.delete + Toast", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click"); // MO-0001 pending
    await wrapper.findAll(".doc-list__op").find((b) => b.text() === "删除")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.DeleteMo)).toHaveBeenCalledWith("MO-0001");
    expect(useToasts().items.some((t) => t.message.includes("已删除"))).toBe(true);
    wrapper.unmount();
  });

  it("in_production 取消：提交 mo.cancel + Toast", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[1]!.trigger("click"); // MO-0002 in_production
    await wrapper.find(".doc-list__op").trigger("click"); // 仅"取消"按钮
    await flushPromises();
    expect(vi.mocked(apis.CancelMo)).toHaveBeenCalledWith("MO-0002");
    expect(useToasts().items.some((t) => t.message.includes("已取消"))).toBe(true);
    wrapper.unmount();
  });

  it("approved 归档：提交 mo.archive + Toast", async () => {
    vi.mocked(apis.QueryProductionOrders).mockResolvedValue({
      code: 0,
      data: [{ ...MOCK_ORDERS[0]!, id: "MO-0003", productCode: "AA", qty: 5, status: "approved" as const }],
    });
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.find(".data-table__row").trigger("click");
    const archiveOp = wrapper.findAll(".doc-list__op").find((b) => b.text() === "归档");
    expect(archiveOp).toBeTruthy(); // approved → 下达 + 归档
    await archiveOp!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ArchiveMo)).toHaveBeenCalledWith("MO-0003");
    expect(useToasts().items.some((t) => t.message.includes("已归档"))).toBe(true);
    wrapper.unmount();
  });
});

describe("生产订单新建/编辑页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("未选成品提交被拦截；选成品+数量提交组装 mo.create 并跳回列表", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/create");
    await router.isReady();
    const wrapper = mount(Create, { global: { plugins: [router], directives: NOOP_PERM } });
    await flushPromises();

    await wrapper.find(".doc-create__submit").trigger("click");
    expect(vi.mocked(apis.CreateMo)).not.toHaveBeenCalled();
    expect(wrapper.find(".doc-create__error").text()).toContain("成品");

    await wrapper.find("select").setValue("AA");
    await wrapper.find(".doc-create__qty").setValue(20);
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateMo)).toHaveBeenCalledWith("AA", 20);
    expect(router.currentRoute.value.name).toBe("erp-production-list");
    wrapper.unmount();
  });

  it("编辑模式（query.id）：回填并走 mo.update", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/create?id=MO-0002");
    await router.isReady();
    const wrapper = mount(Create, { global: { plugins: [router], directives: NOOP_PERM } });
    await flushPromises();
    expect((wrapper.find("select").element as HTMLSelectElement).value).toBe("BB"); // 回填
    await wrapper.find("select").setValue("AA");
    await wrapper.find(".doc-create__qty").setValue(12);
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.UpdateMo)).toHaveBeenCalledWith("MO-0002", "AA", 12);
    wrapper.unmount();
  });
});
