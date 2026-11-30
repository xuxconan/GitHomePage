// 生产域页面（D4）：下达/取消按状态显隐（含无 active BOM 错误路径）、单产品单数量新建。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/ERP/modules/Production/views/List.vue";
import Create from "@/modules/Admin/modules/ERP/modules/Production/views/Create.vue";
import ProductionController from "@/modules/Admin/modules/ERP/modules/Production/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { ProductionOrder } from "@/modules/Admin/modules/Server/core";

const MOCK_ORDERS: ProductionOrder[] = [
  {
    id: "MO-0001",
    productCode: "AA",
    qty: 20,
    completedQty: 0,
    scrappedQty: 0,
    status: "draft",
    createdAt: 1700000000000,
    createdBy: "admin",
    updatedAt: 1700000000000,
  },
  {
    id: "MO-0002",
    productCode: "BB",
    qty: 10,
    completedQty: 4,
    scrappedQty: 1,
    status: "in_production",
    createdAt: 1700000001000,
    createdBy: "admin",
    updatedAt: 1700000002000,
  },
];

vi.mock("@/modules/Admin/modules/ERP/modules/Production/apis", () => ({
  QueryProductionOrders: vi.fn(),
  QueryMaterials: vi.fn(),
  CreateMo: vi.fn(),
  ReleaseMo: vi.fn(),
  CancelMo: vi.fn(),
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
    ],
  });
  vi.mocked(apis.CreateMo).mockResolvedValue({ code: 0, data: { id: "MO-0100" } });
  vi.mocked(apis.ReleaseMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
  vi.mocked(apis.CancelMo).mockResolvedValue({ code: 0, data: { id: "MO-0001" } });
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

  it("渲染数量/已完成/报废列与累计报废统计", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);
    expect(wrapper.find(".data-table__row").text()).toContain("MO-0001");
    const statText = wrapper.find(".doc-list__stats").text();
    expect(statText).toContain("累计报废");
    wrapper.unmount();
  });

  it("draft 抽屉显示下达；下达失败（无 active BOM）Toast error 且保留抽屉", async () => {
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
    expect(ops).toEqual(["下达", "取消"]);
    await wrapper.findAll(".doc-list__op")[0]!.trigger("click");
    await flushPromises();
    expect(useToasts().items[0]!.type).toBe("error");
    expect(wrapper.find(".detail-drawer").exists()).toBe(true); // 抽屉保留
    wrapper.unmount();
  });

  it("in_production 单据抽屉无推进按钮（MES 域职责，只读）", async () => {
    const router = freshRouter();
    await router.push("/admin/erp/production/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[1]!.trigger("click");
    expect(wrapper.findAll(".doc-list__op")).toHaveLength(1); // 仅剩取消
    wrapper.unmount();
  });
});

describe("生产订单新建页", () => {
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
});
