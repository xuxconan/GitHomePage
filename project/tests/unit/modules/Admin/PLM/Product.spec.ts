// BOM 版本页（D6，只读）：渲染/徽标/筛选/只读抽屉明细名称关联（mock apis 层，对齐域 spec 模式）。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import BomList from "@/modules/Admin/modules/PLM/modules/Product/views/BomList.vue";
import ProductController from "@/modules/Admin/modules/PLM/modules/Product/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { Bom, Material } from "@/modules/Admin/modules/Server/core";

const MOCK_MATERIALS: Material[] = [
  { code: "A", name: "原料 A", type: "raw", unit: "件", safetyStock: 50, price: 10 },
  { code: "B", name: "原料 B", type: "raw", unit: "件", safetyStock: 50, price: 20 },
];

const MOCK_BOMS: Bom[] = [
  { id: "BOM-AA-v1", productCode: "AA", version: 1, lines: [{ materialCode: "A", qty: 2 }], status: "active", ecoId: null, createdAt: 1700000000000 },
  { id: "BOM-AB-v1", productCode: "AB", version: 1, lines: [{ materialCode: "A", qty: 1 }, { materialCode: "B", qty: 1 }], status: "superseded", ecoId: "ECO-0001", createdAt: 1700000000000 },
  { id: "BOM-AB-v2", productCode: "AB", version: 2, lines: [{ materialCode: "A", qty: 2 }, { materialCode: "B", qty: 1 }], status: "active", ecoId: "ECO-0001", createdAt: 1700000001000 },
];

vi.mock("@/modules/Admin/modules/PLM/modules/Product/apis", () => ({
  QueryBoms: vi.fn(),
  QueryMaterials: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/PLM/modules/Product/apis";

function restubApis(): void {
  vi.mocked(apis.QueryBoms).mockResolvedValue({ code: 0, data: MOCK_BOMS });
  vi.mocked(apis.QueryMaterials).mockResolvedValue({ code: 0, data: MOCK_MATERIALS });
}

const NOOP_PERM = { perm: {} };

function resetModel(): void {
  const c = ProductController.Inst;
  c.Boms = [];
  c.Loading = false;
  c.Error = "";
  c.Materials = [];
  useToasts().items.length = 0;
}

describe("BOM 版本页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  async function mountList() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/admin/plm/product/bom", name: "plm-product-bom", component: BomList }],
    });
    await router.push("/admin/plm/product/bom");
    await router.isReady();
    const wrapper = mount(BomList, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    return wrapper;
  }

  it("渲染全部 BOM 行 + 状态徽标 + 产生变更单列（种子版本显示—）", async () => {
    const wrapper = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.text()).toContain("生效");
    expect(rows[0]!.text()).toContain("—（种子版本）"); // ecoId null
    expect(rows[1]!.text()).toContain("已替代");
    expect(rows[1]!.text()).toContain("ECO-0001"); // release 产生的版本
    expect(rows[2]!.text()).toContain("A×2 + B×1"); // 明细摘要
    wrapper.unmount();
  });

  it("状态筛选：仅显示已替代版本", async () => {
    const wrapper = await mountList();
    // FilterBar 编辑态选中后须点「筛选」应用（两层筛选 v1.2-r13）
    await wrapper.find("select").setValue("superseded");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("BOM-AB-v1");
    wrapper.unmount();
  });

  it("只读抽屉：明细名称关联 + 无操作区（I7 生效后不可变，变更入口在 ECO）", async () => {
    const wrapper = await mountList();
    await wrapper.findAll(".data-table__row")[2]!.trigger("click"); // BOM-AB-v2
    await flushPromises();
    const drawer = wrapper.find(".detail-drawer");
    expect(drawer.text()).toContain("v2");
    expect(drawer.text()).toContain("原料 A"); // 物料名称关联
    expect(drawer.text()).toContain("ECO-0001");
    expect(drawer.text()).toContain("变更管理"); // 引导文案
    expect(wrapper.find(".doc-list__ops").exists()).toBe(false); // 无操作区
    wrapper.unmount();
  });
});
