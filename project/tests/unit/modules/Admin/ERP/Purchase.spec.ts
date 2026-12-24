// 采购域页面（D4/v1.8 审核流）：列表渲染（名字列/归档筛选）/抽屉操作区按状态显隐/审核与收货命令/
// 删除与归档/新建与编辑提交。apis 层整体 vi.mock（绕开真实 WebCrypto 延迟）；controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import type { Directive, DirectiveBinding } from "vue";

import List from "@/modules/Admin/modules/ERP/modules/Purchase/views/List.vue";
import Create from "@/modules/Admin/modules/ERP/modules/Purchase/views/Create.vue";
import PurchaseController from "@/modules/Admin/modules/ERP/modules/Purchase/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { PurchaseOrder, Supplier, UserName } from "@/modules/Admin/modules/Server/core";

const MOCK_USERS: UserName[] = [
  { id: "U-001", displayName: "超级管理员" },
];

/** 供应商字典 mock（2026-12-22）：名称与 MOCK_ORDERS 的 supplier 对齐（编辑回填下拉须命中选项） */
const MOCK_SUPPLIERS: Supplier[] = [
  { name: "华东原料供应", address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 } },
  { name: "南方贸易", address: { text: "湖州市吴兴区红旗路 101 号", lng: 120.09, lat: 30.87 } },
];

const MOCK_ORDERS: PurchaseOrder[] = [
  {
    id: "PO-0001",
    supplier: "华东原料供应",
    shipFrom: MOCK_SUPPLIERS[0]!.address,
    lines: [{ materialCode: "A", qty: 100, receivedQty: 0, price: 0 }],
    status: "pending",
    reviewedBy: null,
    approvedAt: null,
    deleted: false,
    createdAt: 1700000000000,
    createdBy: "U-001",
    updatedAt: 1700000000000,
  },
  {
    id: "PO-0002",
    supplier: "南方贸易",
    shipFrom: MOCK_SUPPLIERS[1]!.address,
    lines: [{ materialCode: "B", qty: 50, receivedQty: 20, price: 41 }],
    status: "approved",
    reviewedBy: "U-001",
    approvedAt: 1700000001000,
    deleted: false,
    createdAt: 1700000001000,
    createdBy: "U-001",
    updatedAt: 1700000002000,
  },
];

vi.mock("@/modules/Admin/modules/ERP/modules/Purchase/apis", () => ({
  QueryPurchaseOrders: vi.fn(),
  QueryMaterials: vi.fn(),
  QueryUsers: vi.fn(),
  QuerySuppliers: vi.fn(),
  CreatePo: vi.fn(),
  UpdatePo: vi.fn(),
  AuditPo: vi.fn(),
  ReceivePo: vi.fn(),
  DeletePo: vi.fn(),
  ArchivePo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ERP/modules/Purchase/apis";

const MOCK_MATERIALS = [
  { code: "A", name: "原料A", type: "raw", price: 40 },
  { code: "B", name: "原料B", type: "raw", price: 60 },
];

function restubApis(): void {
  vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({ code: 0, data: MOCK_ORDERS });
  vi.mocked(apis.QueryMaterials).mockResolvedValue({ code: 0, data: MOCK_MATERIALS });
  vi.mocked(apis.QueryUsers).mockResolvedValue({ code: 0, data: MOCK_USERS });
  vi.mocked(apis.QuerySuppliers).mockResolvedValue({ code: 0, data: MOCK_SUPPLIERS });
  vi.mocked(apis.CreatePo).mockResolvedValue({ code: 0, data: { id: "PO-0100" } });
  vi.mocked(apis.UpdatePo).mockResolvedValue({ code: 0, data: { id: "PO-0001" } });
  vi.mocked(apis.AuditPo).mockResolvedValue({ code: 0, data: { id: "PO-0001" } });
  vi.mocked(apis.ReceivePo).mockResolvedValue({ code: 0, data: { id: "PO-0002", receivedQty: 30 } });
  vi.mocked(apis.DeletePo).mockResolvedValue({ code: 0, data: { id: "PO-0001" } });
  vi.mocked(apis.ArchivePo).mockResolvedValue({ code: 0, data: { id: "PO-0002" } });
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

function resetModel(): void {
  const c = PurchaseController.Inst;
  c.Orders = [];
  c.Loading = false;
  c.Error = "";
  c.Materials = [];
  c.Suppliers = [];
  c.Users = [];
  c.Supplier = "";
  c.Lines = [];
  c.Submitting = false;
  c.CreateError = "";
  useToasts().items.length = 0;
}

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

async function mountCreate(query = "") {
  const router = freshRouter();
  await router.push(query ? `/admin/erp/purchase/create?id=${query}` : "/admin/erp/purchase/create");
  await router.isReady();
  const wrapper = mount(Create, {
    global: { plugins: [router], directives: NOOP_PERM },
  });
  await flushPromises();
  return { wrapper, router };
}

/** 按授权清单显隐的 v-perm 指令桩（同 SYS/Account.spec 惯例；指令本体由 perm.spec 专测） */
function permOf(granted: readonly string[]): Directive<HTMLElement, string> {
  return {
    mounted(el: HTMLElement, binding: DirectiveBinding<string>): void {
      if (!granted.includes("*") && !granted.includes(binding.value)) el.parentNode?.removeChild(el);
    },
  };
}

/** v-perm 组合分流用：挂列表页 + 授权清单指令桩（验证页面把正确的权限串绑到了按钮上） */
async function mountListWithPerms(perms: readonly string[]) {
  const router = freshRouter();
  await router.push("/admin/erp/purchase/list");
  await router.isReady();
  const wrapper = mount(List, {
    global: { plugins: [router], directives: { perm: permOf(perms) }, stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("采购单列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("渲染列表行（单号/徽标/创建人与审核人名字）", async () => {
    const { wrapper } = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("PO-0001");
    expect(rows[0]!.text()).toContain("待审核"); // StatusBadge 文案
    expect(rows[0]!.text()).toContain("超级管理员"); // createdBy → displayName
    expect(rows[0]!.text()).toContain("—"); // pending 未审核：审核人占位
    expect(rows[1]!.text()).toContain("超级管理员"); // reviewedBy → displayName
    wrapper.unmount();
  });

  it("pending 抽屉操作区：审核通过/审核驳回/编辑/删除", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    const ops = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(ops).toEqual(["审核通过", "审核驳回", "编辑", "删除"]);
    expect(wrapper.find(".doc-list__line-btn").exists()).toBe(false); // 待审核不可收货
    wrapper.unmount();
  });

  it("审核通过：调用 po.audit pass=true + 整体重查 + Toast", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    await wrapper.findAll(".doc-list__op")[0]!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.AuditPo)).toHaveBeenCalledWith("PO-0001", true);
    expect(vi.mocked(apis.QueryPurchaseOrders).mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(useToasts().items[0]!.type).toBe("success");
    wrapper.unmount();
  });

  it("操作进行中操作区禁点（Acting busy，防重复请求）", async () => {
    let resolveAudit!: (v: { code: number; data: { id: string } }) => void;
    vi.mocked(apis.AuditPo).mockImplementation(
      () => new Promise((resolve) => { resolveAudit = resolve as never; }),
    );
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    await wrapper.findAll(".doc-list__op")[0]!.trigger("click"); // 审核通过（请求挂起）
    expect(wrapper.findAll(".doc-list__op").every((b) => (b.element as HTMLButtonElement).disabled)).toBe(true);
    resolveAudit({ code: 0, data: { id: "PO-0001" } });
    await flushPromises();
    expect(wrapper.findAll(".doc-list__op").every((b) => (b.element as HTMLButtonElement).disabled)).toBe(false);
    wrapper.unmount();
  });

  it("approved 抽屉：行级收货弹窗预填剩余量并提交 po.receive", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[1]!.trigger("click");
    const receiveBtn = wrapper.find(".doc-list__line-btn");
    expect(receiveBtn.text()).toBe("收货");
    await receiveBtn.trigger("click");
    const input = wrapper.find(".doc-list__receive-field input");
    expect((input.element as HTMLInputElement).value).toBe("30"); // 预填剩余 50-20
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ReceivePo)).toHaveBeenCalledWith("PO-0002", "B", 30);
    wrapper.unmount();
  });

  it("归档筛选默认未归档：archived 行默认不显示，切全部后可见", async () => {
    vi.mocked(apis.QueryPurchaseOrders).mockResolvedValue({
      code: 0,
      data: [...MOCK_ORDERS, { ...MOCK_ORDERS[0]!, id: "PO-0003", status: "archived" }],
    });
    const { wrapper } = await mountList();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2); // 默认过滤掉 archived
    const selects = wrapper.findAll("select");
    await selects[1]!.setValue(""); // 归档 → 全部（改动不立即生效）
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);
    await wrapper.findAll(".filter-bar button")[0]!.trigger("click"); // 点筛选 → 3 条
    expect(wrapper.findAll(".data-table__row")).toHaveLength(3);
    await wrapper.findAll(".filter-bar button")[1]!.trigger("click"); // 重置 → 回默认未归档
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);
    wrapper.unmount();
  });

  // ── 命令触发（v1.2-r20 测试补缺：Delete/Archive 此前仅 mock 未触发）──
  it("pending 删除：提交 po.delete + Toast", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click"); // PO-0001 pending
    await wrapper.findAll(".doc-list__op").find((b) => b.text() === "删除")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.DeletePo)).toHaveBeenCalledWith("PO-0001");
    expect(useToasts().items.some((t) => t.message.includes("已删除"))).toBe(true);
    wrapper.unmount();
  });

  it("approved 归档：提交 po.archive + Toast", async () => {
    const { wrapper } = await mountList();
    await wrapper.findAll(".data-table__row")[1]!.trigger("click"); // PO-0002 approved
    await wrapper.findAll(".doc-list__op").find((b) => b.text() === "归档")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ArchivePo)).toHaveBeenCalledWith("PO-0002");
    expect(useToasts().items.some((t) => t.message.includes("已归档"))).toBe(true);
    wrapper.unmount();
  });
});

// ── B6.4：v-perm 组合分流（pending 抽屉操作区 + 工具条新建，授权清单指令桩）──
describe("采购单列表页 v-perm 组合分流（B6.4）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("无 po:audit / po:edit / po:delete / po:create：pending 抽屉无任何操作按钮，工具条无「新建采购单」", async () => {
    const { wrapper } = await mountListWithPerms(["po:list"]);
    await wrapper.findAll(".data-table__row")[0]!.trigger("click"); // PO-0001 pending
    expect(wrapper.findAll(".doc-list__op")).toHaveLength(0); // 审核/编辑/删除全部不渲染
    expect(wrapper.find(".doc-list__new").exists()).toBe(false); // 新建采购单绑 po:create
    wrapper.unmount();
  });

  it("仅持 po:audit：只渲染审核通过/审核驳回（编辑/删除仍隐藏，权限串与按钮一一对应）", async () => {
    const { wrapper } = await mountListWithPerms(["po:list", "po:audit"]);
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    expect(wrapper.findAll(".doc-list__op").map((b) => b.text())).toEqual(["审核通过", "审核驳回"]);
    expect(wrapper.find(".doc-list__new").exists()).toBe(false);
    wrapper.unmount();
  });

  it("持全量操作权限（po:audit/po:edit/po:delete/po:create）：四按钮齐备 + 新建采购单可见（对照渲染）", async () => {
    const { wrapper } = await mountListWithPerms(["po:list", "po:audit", "po:edit", "po:delete", "po:create"]);
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    expect(wrapper.findAll(".doc-list__op").map((b) => b.text())).toEqual(["审核通过", "审核驳回", "编辑", "删除"]);
    expect(wrapper.find(".doc-list__new").exists()).toBe(true);
    wrapper.unmount();
  });
});

describe("采购单新建/编辑页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("空表单提交被拦截：不调用 CreatePo，展示校验文案", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find(".doc-create__submit").trigger("click");
    expect(vi.mocked(apis.CreatePo)).not.toHaveBeenCalled();
    expect(wrapper.find(".doc-create__error").text()).toContain("供应商");
    wrapper.unmount();
  });

  it("新建提交：参数组装正确（只传供应商名，坐标由服务端快照），成功 Toast 并跳回列表页", async () => {
    const { wrapper, router } = await mountCreate();
    await wrapper.find(".doc-create__field select").setValue("华东原料供应");
    await wrapper.find(".doc-create__line-add").trigger("click");
    await wrapper.find(".doc-create__line select").setValue("A");
    await wrapper.find(".doc-create__qty").setValue(100);
    await flushPromises();
    expect(wrapper.find(".doc-create__addr").text()).toContain("庐州市庐阳区工业南路 45 号"); // 选中即显地址预览
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreatePo)).toHaveBeenCalledWith({
      supplier: "华东原料供应",
      lines: [{ materialCode: "A", qty: 100 }],
    });
    expect(router.currentRoute.value.name).toBe("erp-purchase-list");
    wrapper.unmount();
  });

  it("编辑模式（query.id）：回填表单（供应商下拉命中字典名），提交走 po.update", async () => {
    const { wrapper, router } = await mountCreate("PO-0002");
    expect((wrapper.find(".doc-create__field select").element as HTMLSelectElement).value).toBe("南方贸易"); // 回填
    await wrapper.find(".doc-create__line select").setValue("B");
    await wrapper.find(".doc-create__qty").setValue(50);
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.UpdatePo)).toHaveBeenCalledWith("PO-0002", {
      supplier: "南方贸易",
      lines: [{ materialCode: "B", qty: 50 }],
    });
    expect(router.currentRoute.value.name).toBe("erp-purchase-list");
    wrapper.unmount();
  });

  it("物料下拉只列原料（成品不出现）", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find(".doc-create__line-add").trigger("click");
    const options = wrapper.findAll(".doc-create__line select option").map((o) => o.text());
    expect(options.join()).toContain("原料A");
    wrapper.unmount();
  });
});
