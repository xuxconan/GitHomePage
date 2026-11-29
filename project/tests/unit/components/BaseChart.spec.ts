// BaseChart 受控行为：SVG 渲染容器、option 更新、loading 切换（echarts 实例生命周期由组件管理）。
// jsdom 无 ResizeObserver —— 以最小桩替代（observe/disconnect 空实现）。
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

import { mount } from "@vue/test-utils";
import BaseChart from "@/components/BaseChart/index.vue";

const option = {
  xAxis: { type: "category" as const, data: ["A", "B"] },
  yAxis: { type: "value" as const },
  series: [{ type: "bar" as const, data: [1, 2] }],
};

describe("BaseChart", () => {
  it("挂载后初始化 SVG 图表（渲染管线生效，输出轴刻度）", () => {
    const wrapper = mount(BaseChart, { props: { option } });
    expect(wrapper.find(".base-chart__canvas svg").exists()).toBe(true);
    // jsdom 无布局（容器 0 宽），类目标签可能被裁剪——断言刻度文本已渲染即证明管线生效
    expect(wrapper.find(".base-chart__canvas").text()).not.toBe("");
  });

  it("option 变更（深更）→ 图表重绘", async () => {
    const wrapper = mount(BaseChart, { props: { option } });
    await wrapper.setProps({ option: { ...option, series: [{ type: "bar", data: [9, 9] }] } });
    expect(wrapper.find(".base-chart__canvas svg").exists()).toBe(true); // 重绘不崩
  });

  it("卸载不抛错（dispose）", async () => {
    const wrapper = mount(BaseChart, { props: { option } });
    await wrapper.unmount();
    expect(document.querySelectorAll(".base-chart")).toHaveLength(0);
  });
});
