// StatCard 受控行为：纯展示 props 渲染（label/value）。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import StatCard from "@/components/StatCard/index.vue";

describe("StatCard", () => {
  it("渲染标签与数值（数值支持字符串与数字）", () => {
    const wrapper = mount(StatCard, { props: { label: "在库原料", value: 176 } });
    expect(wrapper.text()).toContain("在库原料");
    expect(wrapper.text()).toContain("176");

    const str = mount(StatCard, { props: { label: "设备空闲", value: "3/3" } });
    expect(str.text()).toContain("3/3");
  });
});
