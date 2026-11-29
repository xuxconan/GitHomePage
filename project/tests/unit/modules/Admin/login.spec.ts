// 登录页组件烟测（新结构：modules/Login/views + controller 单例 MVC）。
// 用例顺序有依赖（单例 KV 冷却/uuid 跨用例复用）：渲染 → 预填 → 本地拦截 → 发送回显
// → 改错账号提交（1009 + 提示清空）→ 同码改对密码提交成功。全程仅一次发送，避开 60s 冷却。
import { beforeEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Login from "@/modules/Admin/modules/Login/views/index.vue";
import LoginController from "@/modules/Admin/modules/Login/controller";

/** 加密链路含真实网络波动延迟（200~1500ms）与多层 WebCrypto 异步——轮询等待条件成立（上限 5s） */
async function settleFor(cond: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!cond() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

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

describe("login 登录页（四要素 MVC 化）", () => {
  let sentSmsCode = ""; // 发送用例回显的验证码（hint 是 view 局部 ref，跨用例经变量传递）


  beforeEach(() => {
    window.localStorage.clear(); // 清会话（业务 KV 为内存态，不受影响）
    // controller/model 是模块级单例：重置表单态防跨用例泄漏（SmsUuid 保留——发送后的用例复用同一验证码会话）
    LoginController.Inst.Username = "";
    LoginController.Inst.Password = "";
    LoginController.Inst.Phone = "";
    LoginController.Inst.SmsCode = "";
  });

  it("渲染四要素表单与使用测试账号按钮", async () => {
    const { wrapper } = await mountLogin();
    for (const placeholder of ["账号", "密码", "手机号", "短信验证码"]) {
      expect(wrapper.find(`input[placeholder="${placeholder}"]`).exists()).toBe(true);
    }
    expect(wrapper.find(".login__demo").text()).toBe("使用测试账号");
    wrapper.unmount();
  });

  it("使用测试账号 → 一键预填账号/密码/手机号", async () => {
    const { wrapper } = await mountLogin();
    await wrapper.find(".login__demo").trigger("click");
    await flushPromises();
    expect((wrapper.find('input[placeholder="账号"]').element as HTMLInputElement).value).toBe("admin");
    expect((wrapper.find('input[placeholder="密码"]').element as HTMLInputElement).value).toBe("88888888");
    expect((wrapper.find('input[placeholder="手机号"]').element as HTMLInputElement).value).toBe("18500000000");
    wrapper.unmount();
  });

  it("手机号缺失/格式错误 → 本地拦截提示（不发请求）", async () => {
    const { wrapper } = await mountLogin();
    await wrapper.find(".login__send").trigger("click"); // 未填手机号
    await settleFor(() => wrapper.find(".login__error").exists());
    expect(wrapper.find(".login__error").text()).toBe("请输入手机号");
    await wrapper.find('input[placeholder="手机号"]').setValue("12345");
    await wrapper.find(".login__send").trigger("click"); // 格式错误
    await settleFor(() => wrapper.find(".login__error").text() === "请输入正确的手机号");
    expect(wrapper.find(".login__error").text()).toBe("请输入正确的手机号");
    expect(wrapper.find(".login__send").text()).toBe("发送验证码"); // 未进入冷却 = 未发送
    wrapper.unmount();
  });

  it("发送验证码 → 提示显示在验证码输入框上方（回显 6 位码 + 模拟标记）", async () => {
    const { wrapper } = await mountLogin();
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000000");
    await wrapper.find(".login__send").trigger("click");
    await settleFor(() => wrapper.find(".login__sms-hint").exists());
    const hint = wrapper.find(".login__sms-hint");
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("验证码已发送");
    expect(hint.text()).toContain("模拟短信");
    expect(hint.text()).toMatch(/\d{6}/);
    sentSmsCode = hint.text().match(/\d{6}/)![0];
    // 位置：提示元素紧邻验证码输入框之前
    const smsInput = wrapper.find('input[placeholder="短信验证码"]');
    expect(smsInput.element.previousElementSibling).toBe(hint.element);
    wrapper.unmount(); // uuid/倒计时保留在 controller/model 单例，供后续用例复用
  });

  it("改错账号提交（验证码正确）→ 登录信息错误文案（1009），且验证码提示被清空", async () => {
    const { wrapper } = await mountLogin();
    await wrapper.find('input[placeholder="账号"]').setValue("nope");
    await wrapper.find('input[placeholder="密码"]').setValue("88888888");
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000000"); // 仅账号错（其余要素正确）
    await wrapper.find('input[placeholder="短信验证码"]').setValue(sentSmsCode);
    await wrapper.find("form").trigger("submit");
    await settleFor(() => wrapper.find(".login__error").exists());
    expect(wrapper.find(".login__error").text()).toBe("账号、密码或手机号不匹配"); // 非"验证码错误"
    expect(wrapper.find(".login__sms-hint").exists()).toBe(false); // 提交开始即清掉提示
    wrapper.unmount();
  });

  it("同码改对账号提交 → 登录成功跳转 /admin（登录信息错误不消费验证码）", async () => {
    const { wrapper, router } = await mountLogin();
    await wrapper.find(".login__demo").trigger("click"); // 预填正确账号/密码/手机号
    await wrapper.find('input[placeholder="短信验证码"]').setValue(sentSmsCode);
    await wrapper.find("form").trigger("submit");
    await settleFor(() => router.currentRoute.value.path === "/admin");
    expect(router.currentRoute.value.path).toBe("/admin");
    wrapper.unmount();
  });
});
