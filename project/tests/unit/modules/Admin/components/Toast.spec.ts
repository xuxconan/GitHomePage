// Toast 服务与 host：showToast 入栈/自动出栈、类型语义 class、host 渲染（v1.2-r12）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";

import ToastHost from "@/modules/Admin/components/Toast/index.vue";
import { dismissToast, showToast, useToasts } from "@/modules/Admin/components/Toast/toast";

describe("Toast 服务与 host", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const item of [...useToasts().items]) dismissToast(item.id); // 清栈防跨用例泄漏
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("showToast 入栈（默认 success），到时自动出栈", () => {
    showToast("采购单创建成功");
    expect(useToasts().items).toHaveLength(1);
    expect(useToasts().items[0]).toMatchObject({ message: "采购单创建成功", type: "success" });
    vi.advanceTimersByTime(2600);
    expect(useToasts().items).toHaveLength(0);
  });

  it("host 渲染栈内容并带语义 class；多条并存", () => {
    showToast("第一条", "success");
    showToast("第二条", "error");
    const wrapper = mount(ToastHost, { global: { stubs: { teleport: true } } }); // Teleport 内联才能查 DOM
    const items = wrapper.findAll(".toast-stack__item");
    expect(items).toHaveLength(2);
    expect(items[0]!.classes()).toContain("is-success");
    expect(items[1]!.classes()).toContain("is-error");
    wrapper.unmount();
  });

  it("dismissToast 可手动移除", () => {
    showToast("手动关闭", "info");
    const id = useToasts().items[0]!.id;
    dismissToast(id);
    expect(useToasts().items).toHaveLength(0);
  });
});
