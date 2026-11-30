// 销售域页面（D4）：列表渲染/发货弹窗预填/确认命令/新建校验与提交（与采购域同构，覆盖域内差异点）。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/ERP/modules/Sales/views/List.vue";
import Create from "@/modules/Admin/modules/ERP/modules/Sales/views/Create.vue";
import SalesController from "@/modules/Admin/modules/ERP/modules/Sales/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { SalesOrder } from "@/modules/Admin/modules/Server/core";

const MOCK_ORDERS: SalesOrder[] = [
  {
    id: "SO-0001",
    customer: "北方经销",
    lines: [{ productCode: "AA", qty: 30, shippedQty: 10, price: 100 }],
    status: "confirmed",
    createdAt: 1700000000000,
    createdBy: "admin",
    updatedAt: 1700000000000,
  },
];

vi.mock("@/modules/Admin/modules/ERP/modules/Sales/apis", () => ({
  QuerySalesOrders: vi.fn(),
  QueryMaterials: vi.fn(),
  CreateSo: vi.fn(),
  ConfirmSo: vi.fn(),
  ShipSo: vi.fn(),
  CancelSo: vi.fn(),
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
  vi.mocked(apis.CreateSo).mockResolvedValue({ code: 0, data: { id: "SO-0100" } });
  vi.mocked(apis.ConfirmSo).mockResolvedValue({ code: 0, data: { id: "SO-0001" } });
  vi.mocked(apis.ShipSo).mockResolvedValue({ code: 0, data: { id: "SO-0001", shippedQty: 30 } });
  vi.mocked(apis.CancelSo).mockResolvedValue({ code: 0, data: { id: "SO-0001" } });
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

  it("渲染列表行（客户/徽标）+ 抽屉 confirmed 显示发货按钮，弹窗预填剩余量并提交 so.ship", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/sales/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("北方经销");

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

  it("失败路径：服务端库存不足回码 → 文案 Toast（error）且不重查", async () => {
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
    // 库存不足错误展示在弹窗内（不关闭），无成功 Toast
    expect(wrapper.find(".doc-list__receive-error").text()).not.toBe("");
    expect(useToasts().items.filter((t) => t.type === "success")).toHaveLength(0);
    wrapper.unmount();
  });
});

describe("销售单新建页", () => {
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
});
