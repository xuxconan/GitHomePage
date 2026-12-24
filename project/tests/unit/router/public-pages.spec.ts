// 免权限页面回归（架构文档 v1.2-r9 PUBLIC_PATHS）：登录页与错误页永不被权限拦截——
// 未登录直访可达且登录页渲染完整表单（用户反馈回归：登录页曾被误拦）。
import { describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";

import App from "@/App.vue";
import router, { initRoutes } from "@/router";
import { setRouter } from "@/modules/Admin/router/registry";

setRouter(router);

describe("免权限页面（PUBLIC_PATHS）", () => {
  it("未登录直访 /admin/login → 渲染登录表单（四要素齐全）", { timeout: 20000 }, async () => {
    await initRoutes();
    window.localStorage.clear();
    const app = mount(App, { attachTo: document.body, global: { plugins: [createPinia(), router] } }); // 先挂载（初始路由 /）
    await router.push("/admin/login"); // 后导航：懒 chunk 完成后 RouterView 正常渲染
    // 登录视图为懒加载 chunk：轮询等待渲染完成（输入框出现，上限 8s）
    const deadline = Date.now() + 15000;
    while (!app.find('input[placeholder="账号"]').exists() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await flushPromises();
    }
    expect(router.currentRoute.value.name).toBe("login");
    for (const placeholder of ["账号", "密码", "手机号", "短信验证码"]) {
      expect(app.find(`input[placeholder="${placeholder}"]`).exists()).toBe(true);
    }
    expect(app.find(".login__demo").text()).toBe("使用测试账号");
    app.unmount();
  });

  it("顶层错误页未登录可直接访问（404/403）", async () => {
    await router.push("/404");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("404");
    await router.push("/403");
    expect(router.currentRoute.value.name).toBe("403");
  });

  it("顶层错误页未登录可直接访问 /401 与 /500（B6.7 补：push 可达 + 组件渲染断言）", async () => {
    const app = mount(App, { attachTo: document.body, global: { plugins: [createPinia(), router] } }); // 先挂载（初始路由保持当前页）
    for (const name of ["401", "500"] as const) {
      await router.push(`/${name}`); // 后导航：懒 chunk 完成后 RouterView 正常渲染
      const deadline = Date.now() + 15000;
      while (!app.text().includes(name) && Date.now() < deadline) { // 错误页本体 = 纯文本（"401"/"500"）
        await new Promise((resolve) => setTimeout(resolve, 25));
        await flushPromises();
      }
      expect(router.currentRoute.value.name).toBe(name);
      expect(app.text()).toContain(name); // 组件存在且已渲染（App 内含面包屑，取 contains 断言页面本体）
    }
    app.unmount();
  });

  it("未登录访问业务页 → 100% 重定向登录页（守卫兜底不失效）", async () => {
    window.localStorage.clear();
    await router.push("/admin/erp/purchase/list");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("login");
  });
});
