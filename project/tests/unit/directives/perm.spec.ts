// v-perm 指令（createPermDirective 工厂）：有权限保留 / 无权限移除 / 空绑定值不设限（v1.2-r12）。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";

import { createPermDirective } from "@/directives";

const HOST = {
  template: `<div><button id="a" v-perm="'po:confirm'">确认</button><button id="b" v-perm="'po:cancel'">取消</button><button id="c" v-perm="''">不限</button></div>`,
};

function mountWith(perms: string[]) {
  return mount(HOST, {
    global: {
      directives: { perm: createPermDirective((p) => perms.includes("*") || perms.includes(p)) },
    },
  });
}

describe("v-perm 指令", () => {
  it("有权限的元素保留，无权限的元素移除", () => {
    const wrapper = mountWith(["po:confirm"]);
    expect(wrapper.find("#a").exists()).toBe(true);
    expect(wrapper.find("#b").exists()).toBe(false);
    expect(wrapper.find("#c").exists()).toBe(true); // 空绑定值不设限
  });

  it('超管 ["*"] 通配全部保留', () => {
    const wrapper = mountWith(["*"]);
    expect(wrapper.find("#a").exists()).toBe(true);
    expect(wrapper.find("#b").exists()).toBe(true);
  });
});
