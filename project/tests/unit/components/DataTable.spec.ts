// DataTable 受控行为：列头/行渲染、cell 插槽、row-click emit、空文案、条纹——无内部状态。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import DataTable from "@/components/DataTable/index.vue";

const columns = [
  { key: "code", label: "编码" },
  { key: "qty", label: "数量", align: "right" as const },
];

describe("DataTable", () => {
  it("渲染列头与行（值为 String 回退）", () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows: [{ code: "PO-0001", qty: 100, extra: 1 }] },
    });
    expect(wrapper.findAll("th").map((th) => th.text())).toEqual(["编码", "数量"]);
    const firstRow = wrapper.findAll("tbody tr")[0]!;
    expect(firstRow.text()).toContain("PO-0001");
    expect(firstRow.text()).toContain("100");
    // 未提供插槽的字段渲染 String(value ?? "")
    expect(firstRow.text()).not.toContain("undefined");
  });

  // minWidth 下限（2026-12-30）：固定格式列（单号/时间等）注入 th min-width，收缩时不折行
  it("列 minWidth 注入 th style；无 width/minWidth 的列不注入", () => {
    const wrapper = mount(DataTable, {
      props: {
        columns: [
          { key: "code", label: "单号", minWidth: 90 },
          { key: "at", label: "创建时间", minWidth: 140, sortable: true, sortField: "at" },
          { key: "qty", label: "数量" },
        ],
        rows: [{ code: "PO-0001", at: 1, qty: 1 }],
      },
    });
    const ths = wrapper.findAll("thead th");
    expect(ths[0]!.attributes("style")).toContain("min-width: 90px");
    expect(ths[1]!.attributes("style")).toContain("min-width: 140px");
    expect(ths[2]!.attributes("style")).toBeUndefined();
  });

  it("cell-<key> 插槽自定义单元格", () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows: [{ code: "PO-0001", qty: 3 }] },
      slots: { "cell-qty": "<b class='x'>三</b>" },
    });
    expect(wrapper.find("b.x").exists()).toBe(true);
    expect(wrapper.find("b.x").text()).toBe("三");
  });

  it("行点击 emit row-click 携带整行", async () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows: [{ code: "PO-0002", qty: 1 }] },
    });
    await wrapper.findAll("tbody tr")[0]!.trigger("click");
    expect(wrapper.emitted("row-click")![0]![0]).toMatchObject({ code: "PO-0002" });
  });

  it("空数据渲染 emptyText", () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows: [], emptyText: "暂无单据" },
    });
    expect(wrapper.find(".data-table__empty").text()).toBe("暂无单据");
  });
});

// v1.2-r14 排序：sortable th 点击循环 desc → asc → 取消，emit sort-change（受控，服务端执行排序）
describe("DataTable 排序", () => {
  const COLS = [
    { key: "createdAtText", label: "创建时间", sortable: true, sortField: "createdAt" },
    { key: "supplier", label: "供应商" },
  ];
  const ROWS = [
    { createdAtText: "2026-01-02", supplier: "乙" },
    { createdAtText: "2026-01-01", supplier: "甲" },
  ];

  function mountSort(sort: { key: string; order: "asc" | "desc" } | null) {
    return mount(DataTable, { props: { columns: COLS, rows: ROWS, rowKey: "supplier", sort } });
  }

  it("非排序列点击无 emit；sortable th 点击 emit desc（首次），父级应用后高亮 ↓ 箭头", async () => {
    const wrapper = mountSort(null);
    await wrapper.find("th:nth-child(2)").trigger("click");
    expect(wrapper.emitted("sort-change")).toBeUndefined(); // 供应商列不可排序
    await wrapper.find("th:nth-child(1)").trigger("click");
    expect(wrapper.emitted("sort-change")?.[0]).toEqual([{ key: "createdAt", order: "desc" }]);
    // 受控组件：指示符跟随 sort prop（父级应用 emit 后回传）
    await wrapper.setProps({ sort: { key: "createdAt", order: "desc" } });
    expect(wrapper.find(".data-table__sort-arrow.is-on").text()).toBe("↓"); // desc 高亮 ↓
    expect(wrapper.findAll(".data-table__sort-arrow.is-on")).toHaveLength(1);
    wrapper.unmount();
  });

  it("受控 sort prop 驱动循环：desc 点击 emit asc；asc 点击 emit 取消", async () => {
    const wrapper = mountSort({ key: "createdAt", order: "desc" });
    await wrapper.find("th:nth-child(1)").trigger("click");
    expect(wrapper.emitted("sort-change")?.[0]).toEqual([{ key: "createdAt", order: "asc" }]);
    await wrapper.setProps({ sort: { key: "createdAt", order: "asc" } });
    expect(wrapper.find(".data-table__sort-arrow.is-on").text()).toBe("↑"); // asc 高亮 ↑
    await wrapper.find("th:nth-child(1)").trigger("click");
    expect(wrapper.emitted("sort-change")?.[1]).toEqual([null]); // 第三次点击取消
    await wrapper.setProps({ sort: null });
    expect(wrapper.findAll(".data-table__sort-arrow.is-on")).toHaveLength(0); // 取消后双箭头暗显
    wrapper.unmount();
  });

  it("未排序时双箭头暗显（无 is-on）", () => {
    const wrapper = mountSort(null);
    expect(wrapper.findAll(".data-table__sort-arrow")).toHaveLength(2); // 上下细箭头常驻
    expect(wrapper.findAll(".data-table__sort-arrow.is-on")).toHaveLength(0);
    wrapper.unmount();
  });
});
