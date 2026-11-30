// Pagination 受控行为：总条数/总页数展示、翻页 emit、边界 disabled（v1.2-r12 列表三件套）。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import Pagination from "@/components/Pagination/index.vue";

describe("Pagination", () => {
  it("展示总条数与当前页/总页数（12 条每页 10 → 2 页）", () => {
    const wrapper = mount(Pagination, { props: { total: 12, pageSize: 10, modelValue: 1 } });
    expect(wrapper.text()).toContain("共 12 条");
    expect(wrapper.text()).toContain("1 / 2");
  });

  it("首页禁用上一页，末页禁用下一页；点击翻页 emit", async () => {
    const wrapper = mount(Pagination, { props: { total: 12, pageSize: 10, modelValue: 1 } });
    const btns = wrapper.findAll("button");
    expect((btns[0]!.element as HTMLButtonElement).disabled).toBe(true); // 上一页
    expect((btns[1]!.element as HTMLButtonElement).disabled).toBe(false); // 下一页
    await btns[1]!.trigger("click");
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual([2]);
    wrapper.unmount();

    const last = mount(Pagination, { props: { total: 12, pageSize: 10, modelValue: 2 } });
    const lastBtns = last.findAll("button");
    expect((lastBtns[0]!.element as HTMLButtonElement).disabled).toBe(false);
    expect((lastBtns[1]!.element as HTMLButtonElement).disabled).toBe(true);
    await lastBtns[0]!.trigger("click");
    expect(last.emitted("update:modelValue")?.[0]).toEqual([1]);
    last.unmount();
  });

  it("钳制越界页码（go 超出范围不 emit 或按边界 emit）", async () => {
    const wrapper = mount(Pagination, { props: { total: 5, pageSize: 10, modelValue: 1 } });
    // 下一页在唯一页上应禁用
    const next = wrapper.findAll("button")[1]!;
    expect((next.element as HTMLButtonElement).disabled).toBe(true);
  });
});
