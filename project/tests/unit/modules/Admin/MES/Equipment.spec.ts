// 设备域页面（D5）：状态徽标 + 当前工单列 + 维护/恢复操作列按状态与权限显隐。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/MES/modules/Equipment/views/List.vue";
import EquipmentController from "@/modules/Admin/modules/MES/modules/Equipment/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { Equipment } from "@/modules/Admin/modules/Server/core";

const MOCK_EQUIPMENTS: Equipment[] = [
  { id: "EQ-001", name: "CNC-01", status: "occupied", workOrderId: "WO-0003" },
  { id: "EQ-002", name: "CNC-02", status: "idle", workOrderId: null },
  { id: "EQ-003", name: "ASM-01", status: "maintenance", workOrderId: null },
];

vi.mock("@/modules/Admin/modules/MES/modules/Equipment/apis", () => ({
  QueryEquipments: vi.fn(),
  MaintainEq: vi.fn(),
  ResumeEq: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/MES/modules/Equipment/apis";

function restubApis(): void {
  vi.mocked(apis.QueryEquipments).mockResolvedValue({ code: 0, data: MOCK_EQUIPMENTS });
  vi.mocked(apis.MaintainEq).mockResolvedValue({ code: 0, data: { id: "EQ-002" } });
  vi.mocked(apis.ResumeEq).mockResolvedValue({ code: 0, data: { id: "EQ-003" } });
}

const NOOP_PERM = { perm: {} };

function resetModel(): void {
  const c = EquipmentController.Inst;
  c.Equipments = [];
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
  useToasts().items.length = 0;
}

describe("设备状态页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  async function mountList() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/admin/mes/equipment/list", name: "mes-equipment-list", component: List }],
    });
    await router.push("/admin/mes/equipment/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
    });
    await flushPromises();
    return wrapper;
  }

  it("渲染全部设备行 + 状态徽标 + 当前工单列（I9 双向引用展示）", async () => {
    const wrapper = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.text()).toContain("加工中");
    expect(rows[0]!.text()).toContain("WO-0003"); // occupied 显示占用工单
    expect(rows[1]!.text()).toContain("空闲");
    expect(rows[2]!.text()).toContain("维护中");
    wrapper.unmount();
  });

  it("操作列按状态：idle→维护、maintenance→恢复、occupied→—", async () => {
    const wrapper = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows[0]!.text()).toContain("—"); // occupied 无操作（须先完成/取消工单）
    expect(rows[1]!.find(".doc-list__line-btn").text()).toBe("维护");
    expect(rows[2]!.find(".doc-list__line-btn").text()).toBe("恢复");
    wrapper.unmount();
  });

  it("维护按钮提交 eq.maintain 并 Toast；恢复按钮提交 eq.resume", async () => {
    const wrapper = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    await rows[1]!.find(".doc-list__line-btn").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.MaintainEq)).toHaveBeenCalledWith("EQ-002");
    expect(useToasts().items.some((t) => t.message.includes("已转维护"))).toBe(true);

    await rows[2]!.find(".doc-list__line-btn").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ResumeEq)).toHaveBeenCalledWith("EQ-003");
    expect(useToasts().items.some((t) => t.message.includes("已恢复空闲"))).toBe(true);
    wrapper.unmount();
  });

  it("状态筛选：仅显示维护中", async () => {
    const wrapper = await mountList();
    // FilterBar 编辑态选中后须点「筛选」应用（两层筛选 v1.2-r13）
    await wrapper.find("select").setValue("maintenance");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("ASM-01");
    wrapper.unmount();
  });
});
