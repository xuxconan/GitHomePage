// StatusBadge 受控行为：映射命中/未命中兜底/响应更新——映射完全由使用方传入（零默认数据）。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import StatusBadge from "@/components/StatusBadge/index.vue";

const map = {
  draft: { label: "草稿", type: "info" as const },
  completed: { label: "已完成", type: "success" as const },
  cancelled: { label: "已取消", type: "danger" as const },
};

describe("StatusBadge", () => {
  it("映射命中：显示业务文案与语义色调类", () => {
    const wrapper = mount(StatusBadge, { props: { status: "completed", map } });
    expect(wrapper.text()).toBe("已完成");
    expect(wrapper.classes()).toContain("is-success");
  });

  it("未命中的状态原样展示（中性灰兜底，不推断）", () => {
    const wrapper = mount(StatusBadge, { props: { status: "mystery", map } });
    expect(wrapper.text()).toBe("mystery");
    expect(wrapper.classes()).toContain("is-info");
  });

  it("status 更新响应式切换", async () => {
    const wrapper = mount(StatusBadge, { props: { status: "draft", map } });
    expect(wrapper.text()).toBe("草稿");
    await wrapper.setProps({ status: "cancelled" });
    expect(wrapper.text()).toBe("已取消");
    expect(wrapper.classes()).toContain("is-danger");
  });
});
