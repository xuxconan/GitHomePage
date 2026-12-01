// ListView 组合组件：筛选过滤、分页切片、筛选变化重置页码、row-click 与 cell 插槽透传（v1.2-r12）。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import ListView from "@/components/ListView/index.vue";

const COLUMNS = [
  { key: "id", label: "单号", sortable: true, sortField: "createdAt" },
  { key: "status", label: "状态" },
];

const ROWS = Array.from({ length: 13 }, (_, i) => ({
  id: `PO-${String(i + 1).padStart(4, "0")}`,
  status: i < 11 ? "pending" : "approved",
}));

const FILTERS = [
  {
    key: "status",
    label: "状态",
    options: [
      { label: "全部", value: "" },
      { label: "待审核", value: "pending" },
      { label: "已审核", value: "approved" },
    ],
  },
];

function mountList(extraProps: Record<string, unknown> = {}, slots: Record<string, any> = {}) {
  return mount(ListView, {
    props: { columns: COLUMNS, rows: ROWS, rowKey: "id", pageSize: 10, filters: FILTERS, ...extraProps },
    slots,
  });
}

describe("ListView", () => {
  it("默认渲染第 1 页切片（13 行 → 首页 10 行）", () => {
    const wrapper = mountList();
    expect(wrapper.findAll(".data-table__row")).toHaveLength(10);
    expect(wrapper.text()).toContain("共 13 条");
    expect(wrapper.text()).toContain("1 / 2");
  });

  it("翻页后渲染第 2 页切片", async () => {
    const wrapper = mountList();
    await wrapper.findAll(".pagination__btn")[1]!.trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(3);
    expect(wrapper.findAll(".data-table__row")[0]!.text()).toContain("PO-0011");
  });

  it("改动筛选不立即生效，点「筛选」按钮才应用并回第 1 页", async () => {
    const wrapper = mountList();
    await wrapper.findAll(".pagination__btn")[1]!.trigger("click"); // 到第 2 页
    await wrapper.find("select").setValue("pending"); // 改动：仍显示旧筛选结果（13 行第 2 页 3 行）
    expect(wrapper.findAll(".data-table__row")).toHaveLength(3);
    const btns = wrapper.findAll(".filter-bar button");
    await btns[0]!.trigger("click"); // 点筛选 → 11 行草稿，回第 1 页
    expect(wrapper.findAll(".data-table__row")).toHaveLength(10);
    expect(wrapper.text()).toContain("共 11 条");
    expect(wrapper.text()).toContain("1 / 2");
  });

  it("「重置」一键还原初始筛选并立即生效", async () => {
    const wrapper = mountList();
    await wrapper.find("select").setValue("approved"); // 只剩 2 行
    const allBtns = wrapper.findAll(".filter-bar button");
    await allBtns[0]!.trigger("click"); // 筛选
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);
    // 重渲染后 DOMWrapper 引用会失活，重置前须重新查询
    await wrapper.findAll(".filter-bar button")[1]!.trigger("click"); // 重置 → 全部 13 行 + 下拉还原
    expect(wrapper.text()).toContain("共 13 条"); // 重置后回到全部
    expect((wrapper.find("select").element as HTMLSelectElement).value).toBe(""); // 下拉还原初始值
    expect((wrapper.find("select").element as HTMLSelectElement).value).toBe("");
  });

  it("sort-change 透传（v1.2-r14）：sortable 列点击 emit 给页面触发服务端重查，页码回 1", async () => {
    const wrapper = mountList();
    await wrapper.findAll(".pagination__btn")[1]!.trigger("click"); // 第 2 页
    const th = wrapper.find("th.is-sortable");
    await th.trigger("click");
    expect(wrapper.emitted("sort-change")?.[0]).toEqual([{ key: "createdAt", order: "desc" }]);
    expect(wrapper.text()).toContain("1 / 2"); // 页码回 1
    wrapper.unmount();
  });

  it("row-click 透传对应行数据", async () => {
    const wrapper = mountList();
    await wrapper.find(".data-table__row").trigger("click");
    expect(wrapper.emitted("row-click")?.[0]?.[0]).toMatchObject({ id: "PO-0001" });
  });

  it("cell 插槽透传 DataTable（StatusBadge 式自定义单元格）", () => {
    const wrapper = mountList({}, {
      "cell-status": `<template #cell-status="{ value }"><b class="badge-x">{{ value }}</b></template>`,
    });
    expect(wrapper.findAll(".badge-x")).toHaveLength(10);
    expect(wrapper.find(".badge-x").text()).toBe("pending");
  });

  it("actions 插槽渲染工具按钮；无 filters 时 actions 直接渲染", () => {
    const withFilters = mountList({}, { actions: "<button class='new'>新建</button>" });
    expect(withFilters.find(".filter-bar__actions button.new").exists()).toBe(true);
    withFilters.unmount();

    const noFilters = mount(ListView, {
      props: { columns: COLUMNS, rows: ROWS.slice(0, 3), pageSize: 10 },
      slots: { actions: "<button class='new'>新建</button>" },
    });
    expect(noFilters.find("select").exists()).toBe(false); // 无筛选定义不渲染 FilterBar
    expect(noFilters.find("button.new").exists()).toBe(true);
  });
});
