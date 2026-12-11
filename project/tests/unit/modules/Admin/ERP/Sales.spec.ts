// 销售域页面（D4/v1.8 审核流）：列表/审核命令/发货弹窗/删除归档/编辑模式（与采购域同构，覆盖域内差异点）。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/ERP/modules/Sales/views/List.vue";
import Create from "@/modules/Admin/modules/ERP/modules/Sales/views/Create.vue";
import SalesController from "@/modules/Admin/modules/ERP/modules/Sales/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { SalesOrder, User } from "@/modules/Admin/modules/Server/core";

const MOCK_USERS: User[] = [
  { id: "U-001", username: "admin", passwordHash: "x", phone: "18500000000", displayName: "超级管理员", roleIds: [], deleted: false, createdAt: 0, updatedAt: 0 },
];

const MOCK_ORDERS: SalesOrder[] = [
  {
    id: "SO-0001",
    customer: "北方经销",
    lines: [{ productCode: "AA", qty: 30, shippedQty: 10, price: 100 }],
    status: "approved",
    reviewedBy: "U-001",
    approvedAt: 1700000000000,
    deleted: false,
    createdAt: 1700000000000,
    createdBy: "U-001",
    updatedAt: 1700000000000,
  },
];

vi.mock("@/modules/Admin/modules/ERP/modules/Sales/apis", () => ({
  QuerySalesOrders: vi.fn(),
  QueryMaterials: vi.fn(),
  QueryUsers: vi.fn(),
  CreateSo: vi.fn(),
  UpdateSo: vi.fn(),
  AuditSo: vi.fn(),
  ShipSo: vi.fn(),
  DeleteSo: vi.fn(),
  ArchiveSo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ERP/modules/Sales/apis";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";

function restubApis(): void {
  vi.mocked(apis.QuerySalesOrders).mockResolvedValue({ code: 0, data: MOCK_ORDERS });
  vi.mocked(apis.QueryMaterials).mockResolvedValue({
    code: 0,
    data: [
      { code: "A", name: "原料A", type: "raw", price: 40 },
      { code: "AA", name: "成品AA", type: "finished", price: 100 },
    ],
  });
  vi.mocked(apis.QueryUsers).mockResolvedValue({ code: 0, data: MOCK_USERS });
  vi.mocked(apis.CreateSo).mockResolvedValue({ code: 0, data: { id: "SO-0100" } });
  vi.mocked(apis.UpdateSo).mockResolvedValue({ code: 0, data: { id: "SO-0001" } });
  vi.mocked(apis.AuditSo).mockResolvedValue({ code: 0, data: { id: "SO-0001" } });
  vi.mocked(apis.ShipSo).mockResolvedValue({ code: 0, data: { id: "SO-0001", shippedQty: 30 } });
  vi.mocked(apis.DeleteSo).mockResolvedValue({ code: 0, data: { id: "SO-0001" } });
  vi.mocked(apis.ArchiveSo).mockResolvedValue({ code: 0, data: { id: "SO-0001" } });
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/erp/sales/list", name: "erp-sales-list", component: List },
      { path: "/admin/erp/sales/create", name: "erp-sales-create", component: Create },
    ],
  });
}

const NOOP_PERM = { perm: {} };

function resetModel(): void {
  const c = SalesController.Inst;
  c.Orders = [];
  c.Loading = false;
  c.Error = "";
  c.Materials = [];
  c.Users = [];
  c.Customer = "";
  c.Lines = [];
  c.Submitting = false;
  c.CreateError = "";
  useToasts().items.length = 0;
}

describe("销售单列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("approved 抽屉：发货按钮 + 行级发货弹窗预填剩余量并提交 so.ship", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/sales/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("北方经销");
    expect(wrapper.find(".data-table__row").text()).toContain("超级管理员");

    await wrapper.find(".data-table__row").trigger("click");
    expect(wrapper.find(".doc-list__line-btn").text()).toBe("发货");
    await wrapper.find(".doc-list__line-btn").trigger("click");
    const input = wrapper.find(".doc-list__receive-field input");
    expect((input.element as HTMLInputElement).value).toBe("20"); // 预填剩余 30-10
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ShipSo)).toHaveBeenCalledWith("SO-0001", "AA", 20);
    expect(useToasts().items.some((t) => t.message.includes("已发货 AA×20"))).toBe(true);
    wrapper.unmount();
  });

  it("失败路径：服务端库存不足回码 → 错误展示在弹窗内且无成功 Toast", async () => {
    vi.mocked(apis.ShipSo).mockResolvedValue({ code: ERROR_CODE.SO_SHIP_STOCK_SHORT, data: undefined });
    const router = freshRouter();
    await router.push("/admin/erp/sales/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.find(".data-table__row").trigger("click");
    await wrapper.find(".doc-list__line-btn").trigger("click");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(wrapper.find(".doc-list__receive-error").text()).not.toBe("");
    expect(useToasts().items.filter((t) => t.type === "success")).toHaveLength(0);
    wrapper.unmount();
  });

  it("approved 抽屉操作区：仅归档（发货在行级）", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/sales/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.find(".data-table__row").trigger("click");
    const ops = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(ops).toEqual(["归档"]);
    wrapper.unmount();
  });
});

describe("销售单状态推进命令（审核/删除/归档，v1.2-r20 测试补缺）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  function makeSo(partial: Partial<SalesOrder> & { id: string; status: SalesOrder["status"] }): SalesOrder {
    return {
      customer: "北方经销",
      lines: [{ productCode: "AA", qty: 10, shippedQty: 0, price: 0 }],
      reviewedBy: null,
      approvedAt: null,
      deleted: false,
      createdAt: 1700000000000,
      createdBy: "U-001",
      updatedAt: 1700000000000,
      ...partial,
    };
  }

  async function mountList(): Promise<Awaited<ReturnType<typeof mountSalesList>>> {
    return mountSalesList();
  }

  async function mountSalesList() {
    const router = freshRouter();
    await router.push("/admin/erp/sales/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    return wrapper;
  }

  async function clickOp(wrapper: Awaited<ReturnType<typeof mountSalesList>>, label: string): Promise<void> {
    const op = wrapper.findAll(".doc-list__op").find((b) => b.text() === label);
    if (!op) throw new Error(`操作按钮不存在: ${label}`);
    await op.trigger("click");
    await flushPromises();
  }

  it("pending 审核通过：提交 so.audit(pass=true) + Toast", async () => {
    vi.mocked(apis.QuerySalesOrders).mockResolvedValue({ code: 0, data: [makeSo({ id: "SO-0002", status: "pending" })] });
    const wrapper = await mountList();
    await wrapper.find(".data-table__row").trigger("click");
    await clickOp(wrapper, "审核通过");
    expect(vi.mocked(apis.AuditSo)).toHaveBeenCalledWith("SO-0002", true);
    expect(useToasts().items.some((t) => t.message.includes("审核通过"))).toBe(true);
    wrapper.unmount();
  });

  it("pending 删除：提交 so.delete + Toast", async () => {
    vi.mocked(apis.QuerySalesOrders).mockResolvedValue({ code: 0, data: [makeSo({ id: "SO-0002", status: "pending" })] });
    const wrapper = await mountList();
    await wrapper.find(".data-table__row").trigger("click");
    await clickOp(wrapper, "删除");
    expect(vi.mocked(apis.DeleteSo)).toHaveBeenCalledWith("SO-0002");
    expect(useToasts().items.some((t) => t.message.includes("已删除"))).toBe(true);
    wrapper.unmount();
  });

  it("approved 归档：提交 so.archive + Toast", async () => {
    const wrapper = await mountList();
    await wrapper.find(".data-table__row").trigger("click"); // MOCK_ORDERS[0] = SO-0001 approved
    await clickOp(wrapper, "归档");
    expect(vi.mocked(apis.ArchiveSo)).toHaveBeenCalledWith("SO-0001");
    expect(useToasts().items.some((t) => t.message.includes("已归档"))).toBe(true);
    wrapper.unmount();
  });
});

describe("销售单新建/编辑页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("物料下拉只列成品；提交组装 customer+行项目并跳回列表", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/sales/create");
    await router.isReady();
    const wrapper = mount(Create, { global: { plugins: [router], directives: NOOP_PERM } });
    await flushPromises();

    await wrapper.find(".doc-create__line-add").trigger("click");
    const options = wrapper.findAll(".doc-create__line select option").map((o) => o.text());
    expect(options.join()).toContain("成品AA");
    expect(options.join()).not.toContain("原料A");

    await wrapper.find(".doc-create__field input").setValue("北方经销");
    await wrapper.find(".doc-create__line select").setValue("AA");
    await wrapper.find(".doc-create__qty").setValue(30);
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateSo)).toHaveBeenCalledWith({
      customer: "北方经销",
      lines: [{ productCode: "AA", qty: 30 }],
    });
    expect(router.currentRoute.value.name).toBe("erp-sales-list");
    wrapper.unmount();
  });

  it("编辑模式（query.id）：回填并走 so.update", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/sales/create?id=SO-0001");
    await router.isReady();
    const wrapper = mount(Create, { global: { plugins: [router], directives: NOOP_PERM } });
    await flushPromises();
    expect((wrapper.find(".doc-create__field input").element as HTMLInputElement).value).toBe("北方经销");
    await wrapper.find(".doc-create__line select").setValue("AA");
    await wrapper.find(".doc-create__qty").setValue(25);
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.UpdateSo)).toHaveBeenCalledWith("SO-0001", {
      customer: "北方经销",
      lines: [{ productCode: "AA", qty: 25 }],
    });
    wrapper.unmount();
  });
});
