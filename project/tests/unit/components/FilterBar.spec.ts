// FilterBar 受控行为：字段渲染、选择 emit 整值对象、actions 插槽（v1.2-r12 列表三件套）。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import FilterBar, { type FilterField } from "@/components/FilterBar/index.vue";

const FIELDS: FilterField[] = [
  { key: "status", label: "状态", options: [{ label: "全部", value: "" }, { label: "草稿", value: "draft" }] },
];

describe("FilterBar", () => {
  it("按字段渲染筛选器与选项", () => {
    const wrapper = mount(FilterBar, { props: { fields: FIELDS, modelValue: { status: "" } } });
    expect(wrapper.find("select").exists()).toBe(true);
    expect(wrapper.findAll("option").map((o) => o.text())).toEqual(["全部", "草稿"]);
  });

  it("选择项 emit 整个筛选值对象（不可变更新）", async () => {
    const wrapper = mount(FilterBar, { props: { fields: FIELDS, modelValue: { status: "" } } });
    await wrapper.find("select").setValue("draft");
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual([{ status: "draft" }]);
  });

  it("actions 插槽渲染工具按钮", () => {
    const wrapper = mount(FilterBar, {
      props: { fields: FIELDS, modelValue: {} },
      slots: { actions: "<button class='new'>新建</button>" },
    });
    expect(wrapper.find(".filter-bar__actions button.new").exists()).toBe(true);
  });

  it("loading=true 时筛选/重置禁点（防连击产生大量请求，v1.2-r13 验收）", async () => {
    const busy = mount(FilterBar, { props: { fields: FIELDS, modelValue: {}, queryable: true, loading: true } });
    for (const btn of busy.findAll(".filter-bar__btn")) {
      expect((btn.element as HTMLButtonElement).disabled).toBe(true);
    }
    busy.unmount();
    const idle = mount(FilterBar, { props: { fields: FIELDS, modelValue: {}, queryable: true, loading: false } });
    for (const btn of idle.findAll(".filter-bar__btn")) {
      expect((btn.element as HTMLButtonElement).disabled).toBe(false);
    }
    idle.unmount();
  });

  it("queryable 渲染筛选/重置按钮并 emit query/reset；缺省不渲染", async () => {
    const on = mount(FilterBar, { props: { fields: FIELDS, modelValue: {}, queryable: true } });
    const btns = on.findAll(".filter-bar__btn");
    expect(btns.map((b) => b.text())).toEqual(["筛选", "重置"]);
    await btns[0]!.trigger("click");
    expect(on.emitted("query")).toHaveLength(1);
    await btns[1]!.trigger("click");
    expect(on.emitted("reset")).toHaveLength(1);
    on.unmount();

    const off = mount(FilterBar, { props: { fields: FIELDS, modelValue: {} } });
    expect(off.findAll(".filter-bar__btn")).toHaveLength(0);
    off.unmount();
  });
});
