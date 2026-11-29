// StatCard 受控行为：纯展示 props 渲染（label/value/unit/hint/direction）。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import StatCard from "@/components/StatCard/index.vue";

describe("StatCard", () => {
  it("渲染数值/单位/标签/趋势", () => {
    const wrapper = mount(StatCard, {
      props: { label: "在库原料", value: 176, unit: "件", hint: "较昨日 +12", direction: "up" as const },
    });
    expect(wrapper.text()).toContain("在库原料");
    expect(wrapper.text()).toContain("176");
    expect(wrapper.find(".stat-card__unit").text()).toBe("件");
    expect(wrapper.find(".stat-card__hint").classes()).toContain("is-up");
  });

  it("无 hint 时不渲染趋势行", () => {
    const wrapper = mount(StatCard, { props: { label: "设备空闲", value: "3/3" } });
    expect(wrapper.find(".stat-card__hint").exists()).toBe(false);
  });
});
