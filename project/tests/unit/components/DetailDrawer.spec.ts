// DetailDrawer 受控行为：显隐、遮罩关闭、插槽内容。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import DetailDrawer from "@/components/DetailDrawer/index.vue";

describe("DetailDrawer", () => {
  it("modelValue=true 渲染抽屉与内容；false 不渲染", () => {
    const on = mount(DetailDrawer, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "单据详情" }, slots: { default: "<p>明细</p>" } });
    expect(on.text()).toContain("单据详情");
    expect(on.text()).toContain("明细");
    const off = mount(DetailDrawer, { global: { stubs: { teleport: true } }, props: { modelValue: false, title: "x" } });
    expect(off.find(".detail-drawer").exists()).toBe(false);
  });

  it("关闭按钮与遮罩点击均 emit update:modelValue=false", async () => {
    const wrapper = mount(DetailDrawer, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "t" } });
    await wrapper.find(".detail-drawer__close").trigger("click");
    expect(wrapper.emitted("update:modelValue")![0]).toEqual([false]);
    const mask = mount(DetailDrawer, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "t" } });
    await mask.find(".detail-drawer__mask").trigger("click");
    expect(mask.emitted("update:modelValue")!.length).toBe(1);
  });
});
