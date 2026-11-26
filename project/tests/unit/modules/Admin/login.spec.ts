// 登录页组件烟测（架构文档 §6 Phase B）：双通道渲染、错误文案（C14）、成功跳转、验证码回显横幅。
// 运行于真实 stub/core 单例（jsdom localStorage），每用例前清空存储。
import { beforeEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Login from "@/modules/Admin/views/login/index.vue";
import { transportStub } from "@/modules/Admin/stub";

async function mountLogin() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login", name: "login", component: Login },
      { path: "/admin", name: "admin", component: { template: "<div>admin</div>" } },
    ],
  });
  await router.push("/login");
  await router.isReady();
  const wrapper = mount(Login, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

/** 加密链路是多层真实 WebCrypto 异步（线程池回包跨宏任务），用真实时间间隔轮询等待状态稳定 */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("login 登录页", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("渲染双通道 Tab 与演示提示", async () => {
    const { wrapper } = await mountLogin();
    expect(wrapper.text()).toContain("账密登录");
    expect(wrapper.text()).toContain("验证码登录");
    expect(wrapper.text()).toContain("admin / 88888888");
  });

  it("错密登录 → 错误提示读自 error-codes 文案（1009）", async () => {
    const { wrapper } = await mountLogin();
    await wrapper.find('input[placeholder="用户名"]').setValue("admin");
    await wrapper.find('input[placeholder="密码"]').setValue("wrong");
    await wrapper.find("form").trigger("submit");
    await settle();
    expect(wrapper.find(".login__error").text()).toBe("用户名或密码错误");
    wrapper.unmount();
  });

  it("正确登录 → 跳转 /admin 且会话缓存建立", async () => {
    const { wrapper, router } = await mountLogin();
    await wrapper.find('input[placeholder="用户名"]').setValue("admin");
    await wrapper.find('input[placeholder="密码"]').setValue("88888888");
    await wrapper.find("form").trigger("submit");
    await settle();
    expect(router.currentRoute.value.path).toBe("/admin");
    expect(transportStub.hasSession()).toBe(true);
    wrapper.unmount();
    await transportStub.logout(); // 清理单例会话，避免影响后续用例
  });

  it("验证码通道：发送 → 横幅回显模拟发送标记与 6 位验证码", async () => {
    const { wrapper } = await mountLogin();
    await wrapper.findAll(".login__tab")[1]!.trigger("click"); // 切到验证码通道
    expect(wrapper.find('input[placeholder="手机号"]').exists()).toBe(true);
    await wrapper.find(".login__send").trigger("click");
    await settle();
    const banner = wrapper.find(".login__banner").text();
    expect(banner).toContain("模拟发送");
    expect(banner).toMatch(/\d{6}/);
    wrapper.unmount();
  });
});
