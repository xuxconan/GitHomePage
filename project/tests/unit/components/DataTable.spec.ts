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

  it("空数据渲染 emptyText；stripe 类生效", () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows: [], emptyText: "暂无单据", stripe: true },
    });
    expect(wrapper.find(".data-table__empty").text()).toBe("暂无单据");
    expect(wrapper.classes()).toContain("is-stripe");
  });
});
