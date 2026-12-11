// 变更域页面（D6）：列表/新建（mock apis 层，绕开真实 WebCrypto 延迟；对齐 ERP/MES 域 spec 模式）。
// 重点锁定 d6-plm-pages.md 两项裁决：①新建页选成品载入 active BOM 预填 + 基线对照
// ②发布/取消确认弹窗（发布预览 NextBomIdOf 新版本号），submit/approve/reject 直接按钮。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/PLM/modules/Eco/views/List.vue";
import Create from "@/modules/Admin/modules/PLM/modules/Eco/views/Create.vue";
import EcoController from "@/modules/Admin/modules/PLM/modules/Eco/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { Bom, Eco, Material, User } from "@/modules/Admin/modules/Server/core";

const MOCK_USERS: User[] = [
  { id: "U-001", username: "admin", passwordHash: "x", phone: "18500000000", displayName: "超级管理员", roleIds: [], deleted: false, createdAt: 0, updatedAt: 0 },
];

const MOCK_MATERIALS: Material[] = [
  { code: "A", name: "原料 A", type: "raw", unit: "件", safetyStock: 50, price: 10 },
  { code: "B", name: "原料 B", type: "raw", unit: "件", safetyStock: 50, price: 20 },
  { code: "AA", name: "成品 AA", type: "finished", unit: "件", safetyStock: 0, price: 80 },
  { code: "AB", name: "成品 AB", type: "finished", unit: "件", safetyStock: 0, price: 70 },
  { code: "BB", name: "成品 BB", type: "finished", unit: "件", safetyStock: 0, price: 60 }, // 无 BOM（基线警示用例）
];

const MOCK_BOMS: Bom[] = [
  { id: "BOM-AA-v1", productCode: "AA", version: 1, lines: [{ materialCode: "A", qty: 2 }], status: "active", ecoId: null, createdAt: 1700000000000 },
  { id: "BOM-AB-v1", productCode: "AB", version: 1, lines: [{ materialCode: "A", qty: 1 }, { materialCode: "B", qty: 1 }], status: "active", ecoId: null, createdAt: 1700000000000 },
];

function makeEco(partial: Partial<Eco> & { id: string; status: Eco["status"] }): Eco {
  return {
    productCode: "AB",
    baseBomId: "BOM-AB-v1",
    newLines: [{ materialCode: "A", qty: 2 }, { materialCode: "B", qty: 1 }],
    reason: "",
    newBomId: null,
    createdAt: 1700000000000,
    createdBy: "U-001",
    updatedAt: 1700000000000,
    ...partial,
  };
}

const MOCK_ECOS: Eco[] = [
  makeEco({ id: "ECO-0001", status: "draft", baseBomId: "", reason: "工艺升级" }), // draft 基线空串
  makeEco({ id: "ECO-0002", status: "submitted" }),
  makeEco({ id: "ECO-0003", status: "approved" }),
  makeEco({ id: "ECO-0004", status: "released", newBomId: "BOM-AB-v2" }),
  makeEco({ id: "ECO-0005", status: "rejected" }),
  makeEco({ id: "ECO-0006", status: "cancelled" }),
  makeEco({ id: "ECO-0007", status: "obsolete" }), // 已失效（D30：同基线竞争单被他单批准/发布自动置入）
];

vi.mock("@/modules/Admin/modules/PLM/modules/Eco/apis", () => ({
  QueryEcos: vi.fn(),
  QueryMaterials: vi.fn(),
  QueryBoms: vi.fn(),
  QueryUsers: vi.fn(),
  CreateEco: vi.fn(),
  SubmitEco: vi.fn(),
  ApproveEco: vi.fn(),
  RejectEco: vi.fn(),
  ReleaseEco: vi.fn(),
  CancelEco: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/PLM/modules/Eco/apis";

function restubApis(): void {
  vi.mocked(apis.QueryEcos).mockResolvedValue({ code: 0, data: MOCK_ECOS });
  vi.mocked(apis.QueryMaterials).mockResolvedValue({ code: 0, data: MOCK_MATERIALS });
  vi.mocked(apis.QueryBoms).mockResolvedValue({ code: 0, data: MOCK_BOMS });
  vi.mocked(apis.QueryUsers).mockResolvedValue({ code: 0, data: MOCK_USERS });
  vi.mocked(apis.CreateEco).mockResolvedValue({ code: 0, data: { id: "ECO-0100" } });
  vi.mocked(apis.SubmitEco).mockResolvedValue({ code: 0, data: { id: "ECO-0001", baseBomId: "BOM-AB-v1" } });
  vi.mocked(apis.ApproveEco).mockResolvedValue({ code: 0, data: { id: "ECO-0002" } });
  vi.mocked(apis.RejectEco).mockResolvedValue({ code: 0, data: { id: "ECO-0002" } });
  vi.mocked(apis.ReleaseEco).mockResolvedValue({ code: 0, data: { id: "ECO-0003", bomId: "BOM-AB-v2" } });
  vi.mocked(apis.CancelEco).mockResolvedValue({ code: 0, data: { id: "ECO-0001" } });
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/plm/eco/list", name: "plm-eco-list", component: List },
      { path: "/admin/plm/eco/create", name: "plm-eco-create", component: Create },
    ],
  });
}

const NOOP_PERM = { perm: {} };

function resetModel(): void {
  const c = EcoController.Inst;
  c.Ecos = [];
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
  c.Materials = [];
  c.Boms = [];
  c.Users = [];
  c.ProductCode = "";
  c.Lines = [];
  c.Reason = "";
  c.Submitting = false;
  c.CreateError = "";
  useToasts().items.length = 0;
}

describe("变更列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  async function mountList() {
    const router = freshRouter();
    await router.push("/admin/plm/eco/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    return { wrapper, router };
  }

  async function openDrawer(wrapper: Awaited<ReturnType<typeof mountList>>["wrapper"], index: number) {
    await wrapper.findAll(".data-table__row")[index]!.trigger("click");
    await flushPromises();
  }

  it("渲染全部变更单行 + 状态徽标 + 基线/新版本列（draft 基线显示—，obsolete=已失效）", async () => {
    const { wrapper } = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(7);
    expect(rows[0]!.text()).toContain("草稿");
    expect(rows[0]!.text()).toContain("—"); // draft 基线空串显示—
    expect(rows[2]!.text()).toContain("已批准");
    expect(rows[3]!.text()).toContain("BOM-AB-v2"); // released 新版本列
    expect(rows[6]!.text()).toContain("已失效"); // obsolete 徽标（D30）
    wrapper.unmount();
  });

  it("抽屉操作按状态显隐：draft 显提交+取消、submitted 显批准+驳回、approved 显发布、终态无操作", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    expect(wrapper.find(".doc-list__ops").text()).toContain("提交审核");
    expect(wrapper.find(".doc-list__ops").text()).toContain("取消变更");

    await openDrawer(wrapper, 1);
    expect(wrapper.find(".doc-list__ops").text()).toContain("批准");
    expect(wrapper.find(".doc-list__ops").text()).toContain("驳回");

    await openDrawer(wrapper, 2);
    expect(wrapper.find(".doc-list__ops").text()).toContain("发布变更");

    await openDrawer(wrapper, 3); // released 终态无按钮
    expect(wrapper.find(".doc-list__ops").text().trim()).toBe("");
    wrapper.unmount();
  });

  it("提交审核/批准/驳回为直接按钮：调用命令 + Toast（同 ERP 审核流）", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await wrapper.find(".doc-list__op.is-primary").trigger("click"); // 提交审核
    await flushPromises();
    expect(vi.mocked(apis.SubmitEco)).toHaveBeenCalledWith("ECO-0001");
    expect(useToasts().items.some((t) => t.message.includes("基线已锁定"))).toBe(true);

    await openDrawer(wrapper, 1);
    const ops = wrapper.findAll(".doc-list__op");
    await ops[0]!.trigger("click"); // 批准
    await flushPromises();
    expect(vi.mocked(apis.ApproveEco)).toHaveBeenCalledWith("ECO-0002");
    expect(useToasts().items.some((t) => t.message.includes("已批准"))).toBe(true);

    await ops[1]!.trigger("click"); // 驳回
    await flushPromises();
    expect(vi.mocked(apis.RejectEco)).toHaveBeenCalledWith("ECO-0002");
    wrapper.unmount();
  });

  it("发布确认弹窗预览新版本号（决议②）→ 确认调 ReleaseEco + Toast 带新版本", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 2); // approved ECO-0003
    await wrapper.find(".doc-list__op.is-primary").trigger("click"); // 发布变更 → 弹窗
    await flushPromises();
    // 预览 = 同产品 max(version)+1（BOM-AB-v1 → BOM-AB-v2）
    expect(wrapper.find(".form-dialog__body").text()).toContain("BOM-AB-v2");

    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ReleaseEco)).toHaveBeenCalledWith("ECO-0003");
    expect(useToasts().items.some((t) => t.message.includes("BOM-AB-v2"))).toBe(true);
    wrapper.unmount();
  });

  it("取消确认弹窗（draft 不可恢复提示）→ 确认调 CancelEco", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    const ops = wrapper.findAll(".doc-list__op");
    await ops[1]!.trigger("click"); // 取消变更 → 弹窗
    await flushPromises();
    expect(wrapper.find(".form-dialog__body").text()).toContain("不可恢复");

    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CancelEco)).toHaveBeenCalledWith("ECO-0001");
    wrapper.unmount();
  });

  it("已失效单（D30）：终态无操作 + 状态筛选", async () => {
    const { wrapper } = await mountList();
    await wrapper.find("select").setValue("obsolete");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("ECO-0007");
    // 抽屉：已失效为终态，操作区无按钮
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    await flushPromises();
    expect(wrapper.find(".doc-list__ops").text().trim()).toBe("");
    wrapper.unmount();
  });

  it("状态筛选：仅显示草稿", async () => {
    const { wrapper } = await mountList();
    // FilterBar 编辑态选中后须点「筛选」应用（两层筛选 v1.2-r13）
    await wrapper.find("select").setValue("draft");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("ECO-0001");
    wrapper.unmount();
  });
});

describe("变更新建页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  async function mountCreate() {
    const router = freshRouter();
    await router.push("/admin/plm/eco/create");
    await router.isReady();
    const wrapper = mount(Create, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    return { wrapper, router };
  }

  it("选成品载入 active BOM 明细预填 + 基线对照文案（决议①）", async () => {
    const { wrapper } = await mountCreate();
    // 第一个 select = 被变更成品
    await wrapper.find("select").setValue("AB");
    await flushPromises();
    // 行明细深拷贝 BOM-AB-v1（A×1 + B×1）
    expect(EcoController.Inst.Lines).toEqual([{ materialCode: "A", qty: 1 }, { materialCode: "B", qty: 1 }]);
    expect(wrapper.find(".eco-create__baseline").text()).toContain("基于 BOM-AB-v1（当前生效版本）修改");
    wrapper.unmount();
  });

  it("选无 BOM 成品：明细清空 + 基线警示文案（不阻断建草稿）", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find("select").setValue("BB");
    await flushPromises();
    expect(EcoController.Inst.Lines).toEqual([]);
    expect(wrapper.find(".eco-create__baseline").text()).toContain("暂无生效 BOM");
    expect(wrapper.find(".eco-create__baseline").classes()).toContain("is-warning");
    wrapper.unmount();
  });

  it("校验拦截：未选成品提交不发请求", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateEco)).not.toHaveBeenCalled();
    expect(wrapper.find(".doc-create__error").text()).toContain("请选择被变更成品");
    wrapper.unmount();
  });

  it("预检拦截（D31）：不改预填明细直接提交 → 阻断不发请求（与现 BOM 相同）", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find("select").setValue("AB"); // 预填 BOM-AB-v1 原样
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateEco)).not.toHaveBeenCalled();
    expect(wrapper.find(".doc-create__error").text()).toContain("与当前生效 BOM 相同，无实质变更");
    wrapper.unmount();
  });

  it("提交参数组装（预填明细修改后 + 原因 trim）→ 成功跳回列表（无编辑模式）", async () => {
    const { wrapper, router } = await mountCreate();
    await wrapper.find("select").setValue("AB"); // 预填 A×1 + B×1
    // 修改明细产生实质变更（D31 预检要求）：A 1→3
    EcoController.Inst.Lines = [{ materialCode: "A", qty: 3 }, { materialCode: "B", qty: 1 }];
    await wrapper.find('input[placeholder*="工艺升级"]').setValue("  成本优化  ");
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateEco)).toHaveBeenCalledWith({
      productCode: "AB",
      newLines: [{ materialCode: "A", qty: 3 }, { materialCode: "B", qty: 1 }],
      reason: "成本优化",
    });
    expect(router.currentRoute.value.name).toBe("plm-eco-list");
    expect(useToasts().items.some((t) => t.message.includes("ECO-0100"))).toBe(true);
    wrapper.unmount();
  });
});
