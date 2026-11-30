// 采购域页面（D4）：列表渲染/抽屉操作区按状态显隐/确认与收货命令/新建表单校验与提交跳转。
// apis 层整体 vi.mock（绕开真实 WebCrypto 延迟）；controller 走真实实例（业务编排被覆盖）。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/ERP/modules/Purchase/views/List.vue";
import Create from "@/modules/Admin/modules/ERP/modules/Purchase/views/Create.vue";
import PurchaseController from "@/modules/Admin/modules/ERP/modules/Purchase/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { PurchaseOrder } from "@/modules/Admin/modules/Server/core";

const MOCK_ORDERS: PurchaseOrder[] = [
  {
    id: "PO-0001",
    supplier: "华东原料供应",
    lines: [{ materialCode: "A", qty: 100, receivedQty: 0, price: 0 }],
    status: "draft",
    createdAt: 1700000000000,
    createdBy: "admin",
    updatedAt: 1700000000000,
  },
  {
    id: "PO-0002",
    supplier: "南方贸易",
    lines: [{ materialCode: "B", qty: 50, receivedQty: 20, price: 41 }],
    status: "confirmed",
    createdAt: 1700000001000,
    createdBy: "admin",
    updatedAt: 1700000002000,
  },
];

vi.mock("@/modules/Admin/modules/ERP/modules/Purchase/apis", () => ({
  QueryPurchaseOrders: vi.fn(),
  QueryMaterials: vi.fn(),
  CreatePo: vi.fn(),
  ConfirmPo: vi.fn(),
  ReceivePo: vi.fn(),
  CancelPo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ERP/modules/Purchase/apis";

const MOCK_MATERIALS = [
  { code: "A", name: "原料A", type: "raw", price: 40 },
  { code: "B", name: "原料B", type: "raw", price: 60 },
  { code: "AA", name: "成品AA", type: "product", price: 100 },
];

/** 每例重设默认返回（工厂内不能引用顶层变量——vi.mock 会提升到文件顶） */
function restubApis(): void {
  vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({ code: 0, data: MOCK_ORDERS });
  vi.mocked(apis.QueryMaterials).mockResolvedValue({ code: 0, data: MOCK_MATERIALS });
  vi.mocked(apis.CreatePo).mockResolvedValue({ code: 0, data: { id: "PO-0100" } });
  vi.mocked(apis.ConfirmPo).mockResolvedValue({ code: 0, data: { id: "PO-0001" } });
  vi.mocked(apis.ReceivePo).mockResolvedValue({ code: 0, data: { id: "PO-0002", receivedQty: 30 } });
  vi.mocked(apis.CancelPo).mockResolvedValue({ code: 0, data: { id: "PO-0001" } });
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/erp/purchase/list", name: "erp-purchase-list", component: List },
      { path: "/admin/erp/purchase/create", name: "erp-purchase-create", component: Create },
    ],
  });
}

const NOOP_PERM = { perm: {} }; // 指令逻辑由 perm.spec 专测，此处注入空指令防解析告警

async function mountList() {
  const router = freshRouter();
  await router.push("/admin/erp/purchase/list");
  await router.isReady();
  const wrapper = mount(List, {
    global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

async function mountCreate() {
  const router = freshRouter();
  await router.push("/admin/erp/purchase/create");
  await router.isReady();
  const wrapper = mount(Create, {
    global: { plugins: [router], directives: NOOP_PERM },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("采购单列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    const c = PurchaseController.Inst;
    c.Orders = [];
    c.Loading = false;
    c.Error = "";
    c.Materials = [];
    c.Supplier = "";
    c.Lines = [];
    c.Submitting = false;
    c.CreateError = "";
    useToasts().items.length = 0;
  });

  it("渲染列表行（单号/供应商/徽标文案）与 StatCard 统计", async () => {
    const { wrapper } = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("PO-0001");
    expect(rows[0]!.text()).toContain("华东原料供应");
    expect(rows[0]!.text()).toContain("草稿"); // StatusBadge 文案
    expect(wrapper.findAll(".stat-card")).toHaveLength(4);
    wrapper.unmount();
  });

  it("row-click 打开抽屉：draft 显示确认/取消、无收货按钮", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    expect(wrapper.find(".detail-drawer").exists()).toBe(true);
    expect(wrapper.find(".detail-drawer").text()).toContain("华东原料供应");
    const ops = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(ops).toEqual(["确认", "取消"]);
    expect(wrapper.find(".doc-list__line-btn").exists()).toBe(false); // draft 无收货
    wrapper.unmount();
  });

  it("confirmed 单据抽屉出现行级收货按钮，弹窗预填剩余量并提交命令", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[1]!.trigger("click");
    const receiveBtn = wrapper.find(".doc-list__line-btn");
    expect(receiveBtn.exists()).toBe(true);
    await receiveBtn.trigger("click");
    expect(wrapper.find(".form-dialog").exists()).toBe(true);
    const input = wrapper.find(".doc-list__receive-field input");
    expect((input.element as HTMLInputElement).value).toBe("30"); // 预填剩余 50-20
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ReceivePo)).toHaveBeenCalledWith("PO-0002", "B", 30);
    expect(useToasts().items.some((t) => t.message.includes("已收货 B×30"))).toBe(true);
    wrapper.unmount();
  });

  it("抽屉确认命令：调用 po.confirm + 整体重查 + Toast", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    await wrapper.findAll(".doc-list__op")[0]!.trigger("click"); // 确认
    await flushPromises();
    expect(vi.mocked(apis.ConfirmPo)).toHaveBeenCalledWith("PO-0001");
    expect(vi.mocked(apis.QueryPurchaseOrders).mock.calls.length).toBeGreaterThanOrEqual(2); // 初始 + 重查
    expect(useToasts().items[0]!.type).toBe("success");
    wrapper.unmount();
  });
});

describe("采购单新建页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    const c = PurchaseController.Inst;
    c.Orders = [];
    c.Error = "";
    c.Materials = [];
    c.Supplier = "";
    c.Lines = [];
    c.Submitting = false;
    c.CreateError = "";
    useToasts().items.length = 0;
  });

  it("空表单提交被拦截：不调用 CreatePo，展示校验文案", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find(".doc-create__submit").trigger("click");
    expect(vi.mocked(apis.CreatePo)).not.toHaveBeenCalled();
    expect(wrapper.find(".doc-create__error").text()).toContain("供应商");
    wrapper.unmount();
  });

  it("填表提交：参数组装正确（supplier+行项目），成功 Toast 并跳回列表页", async () => {
    const { wrapper, router } = await mountCreate();
    await wrapper.find(".doc-create__field input").setValue("华东原料供应");
    await wrapper.find(".doc-create__line-add").trigger("click");
    await wrapper.find(".doc-create__line select").setValue("A");
    await wrapper.find(".doc-create__qty").setValue(100);
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreatePo)).toHaveBeenCalledWith({
      supplier: "华东原料供应",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(router.currentRoute.value.name).toBe("erp-purchase-list");
    wrapper.unmount();
  });

  it("物料下拉只列原料（成品不出现）", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find(".doc-create__line-add").trigger("click");
    const options = wrapper.findAll(".doc-create__line select option").map((o) => o.text());
    expect(options.join()).toContain("原料A");
    expect(options.join()).not.toContain("成品AA");
    wrapper.unmount();
  });
});
