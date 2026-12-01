// 库存查询页（D4，只读）：Tab 切换、现存量物料字典关联、低安全库存标红、流水倒序与受控映射。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import List from "@/modules/Admin/modules/ERP/modules/Inventory/views/List.vue";
import InventoryController from "@/modules/Admin/modules/ERP/modules/Inventory/controller";

import type { InventoryItem, InventoryMovement, Material } from "@/modules/Admin/modules/Server/core";

const MOCK_ITEMS: InventoryItem[] = [
  { materialCode: "A", qty: 300, openingBalance: 0 },
  { materialCode: "AA", qty: 5, openingBalance: 0 }, // 低于安全库存
];
const MOCK_MATERIALS: Material[] = [
  { code: "A", name: "原料A", type: "raw", unit: "件", safetyStock: 100, price: 40 },
  { code: "AA", name: "成品AA", type: "finished", unit: "件", safetyStock: 20, price: 100 },
];
const MOCK_MOVEMENTS: InventoryMovement[] = [
  { id: "MV-0001", at: 1700000000000, materialCode: "A", qty: 100, direction: "in", refType: "init", refId: "SEED" },
  { id: "MV-0002", at: 1700000100000, materialCode: "A", qty: 40, direction: "out", refType: "wo_picking", refId: "WO-0001" },
];

vi.mock("@/modules/Admin/modules/ERP/modules/Inventory/apis", () => ({
  QueryInventoryItems: vi.fn(),
  QueryMovements: vi.fn(),
  QueryMaterials: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ERP/modules/Inventory/apis";

function restubApis(): void {
  vi.mocked(apis.QueryInventoryItems).mockResolvedValue({ code: 0, data: MOCK_ITEMS });
  vi.mocked(apis.QueryMovements).mockResolvedValue({ code: 0, data: MOCK_MOVEMENTS });
  vi.mocked(apis.QueryMaterials).mockResolvedValue({ code: 0, data: MOCK_MATERIALS });
}

describe("库存查询页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    const c = InventoryController.Inst;
    c.Items = [];
    c.Movements = [];
    c.Materials = [];
    c.Loading = false;
    c.Error = "";
  });

  async function mountPage() {
    const wrapper = mount(List, { global: { stubs: { teleport: true } } });
    await flushPromises();
    return wrapper;
  }

  it("现存量关联物料字典：名称/类型中文、缺口计算、低安全库存整行标红", async () => {
    const wrapper = await mountPage();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("原料A");
    expect(rows[0]!.text()).not.toContain("缺"); // 300 ≥ 100 不缺
    expect(rows[1]!.classes()).toContain("is-low"); // AA 5 < 20 整行标红
    expect(rows[1]!.text()).toContain("缺 15");
    expect(wrapper.find(".doc-create__error").exists()).toBe(false);
    wrapper.unmount();
  });

  it("Tab 切到流水：按时间倒序、方向与来源受控徽标", async () => {
    const wrapper = await mountPage();
    await wrapper.find('[role="tab"]:nth-of-type(2)').trigger("click");
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("WO-0001"); // at 更晚的在前
    expect(rows[0]!.text()).toContain("出库");
    expect(rows[0]!.text()).toContain("工单领料");
    wrapper.unmount();
  });

  it("StatCard 统计：物料种数/库存总量/低预警数", async () => {
    const wrapper = await mountPage();
    const text = wrapper.find(".doc-list__stats").text();
    expect(text).toContain("物料种数");
    expect(text).toContain("低预警");
    wrapper.unmount();
  });
});
