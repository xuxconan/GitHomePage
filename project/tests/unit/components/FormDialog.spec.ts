// FormDialog 受控行为：modelValue 显隐、confirm/cancel 仅 emit 不自行关闭、busy 抑制、遮罩开关。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import FormDialog from "@/components/FormDialog/index.vue";

describe("FormDialog", () => {
  it("modelValue=true 渲染标题与内容；false 不渲染", () => {
    const on = mount(FormDialog, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "新建采购单" }, slots: { default: "<input />" } });
    expect(on.text()).toContain("新建采购单");
    expect(on.find("input").exists()).toBe(true);
    const off = mount(FormDialog, { global: { stubs: { teleport: true } }, props: { modelValue: false, title: "x" } });
    expect(off.find(".form-dialog").exists()).toBe(false);
  });

  it("确定仅 emit confirm（不自行关闭）；取消 emit update:modelValue=false", async () => {
    const wrapper = mount(FormDialog, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "t" } });
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    expect(wrapper.emitted("confirm")).toHaveLength(1);
    expect(wrapper.emitted("update:modelValue")).toBeUndefined(); // 不自行关闭
    await wrapper.findAll(".form-dialog__btn")[0]!.trigger("click");
    expect(wrapper.emitted("update:modelValue")![0]).toEqual([false]);
  });

  it("busy 时确定被抑制且按钮禁用", async () => {
    const wrapper = mount(FormDialog, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "t", busy: true } });
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    expect(wrapper.emitted("confirm")).toBeUndefined();
    expect(wrapper.find(".form-dialog__btn--primary").attributes("disabled")).toBeDefined();
  });

  it("遮罩点击关闭（closeOnMask=false 时不关）", async () => {
    const on = mount(FormDialog, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "t" } });
    await on.find(".form-dialog__mask").trigger("click");
    expect(on.emitted("update:modelValue")![0]).toEqual([false]);
    const off = mount(FormDialog, { global: { stubs: { teleport: true } }, props: { modelValue: true, title: "t", closeOnMask: false } });
    await off.find(".form-dialog__mask").trigger("click");
    expect(off.emitted("update:modelValue")).toBeUndefined();
  });
});
