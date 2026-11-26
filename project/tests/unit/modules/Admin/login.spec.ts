// 登录页组件烟测（架构文档 §6 v1.2-r3 交互定稿）：四要素表单、测试账号预填、
// 手机号前置拦截、验证码提示位置（输入框上方）、登录失败清提示、成功跳转。
// 通过 TRANSPORT_STUB_KEY 注入 fresh stub（避免单例冷却/会话跨用例污染）。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Login from "@/modules/Admin/views/login/index.vue";
import {
  TRANSPORT_STUB_KEY,
  createTransportStub,
  type TransportStub,
} from "@/modules/Admin/stub";
import { createCore } from "@/modules/Admin/modules/Server/core";
import { createMemoryStorage } from "@/modules/Admin/modules/Server/core/data/storage";
import { createClock, seqRandom } from "./Server/core/harness";

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
}

function freshStub(): TransportStub {
  return createTransportStub(createCore({ storage: createMemoryStorage(), random: seqRandom(), now: Date.now }));
}

async function mountLogin(stub: TransportStub) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login", name: "login", component: Login },
      { path: "/admin", name: "admin", component: { template: "<div>admin</div>" } },
    ],
  });
  await router.push("/login");
  await router.isReady();
  const wrapper = mount(Login, {
    global: {
      plugins: [router],
      provide: { [TRANSPORT_STUB_KEY]: stub },
    },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("login 登录页（四要素）", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("渲染四要素表单与使用测试账号按钮", async () => {
    const { wrapper } = await mountLogin(freshStub());
    for (const placeholder of ["账号", "密码", "手机号", "短信验证码"]) {
      expect(wrapper.find(`input[placeholder="${placeholder}"]`).exists()).toBe(true);
    }
    expect(wrapper.find(".login__demo").text()).toBe("使用测试账号");
    wrapper.unmount();
  });

  it("使用测试账号 → 一键预填账号/密码/手机号", async () => {
    const { wrapper } = await mountLogin(freshStub());
    await wrapper.find(".login__demo").trigger("click");
    await flushPromises();
    expect((wrapper.find('input[placeholder="账号"]').element as HTMLInputElement).value).toBe("admin");
    expect((wrapper.find('input[placeholder="密码"]').element as HTMLInputElement).value).toBe("88888888");
    expect((wrapper.find('input[placeholder="手机号"]').element as HTMLInputElement).value).toBe("18500000000");
    wrapper.unmount();
  });

  it("手机号缺失/格式错误 → 本地拦截提示，不发请求", async () => {
    const stub = freshStub();
    const spy = vi.spyOn(stub, "smsSend");
    const { wrapper } = await mountLogin(stub);
    await wrapper.find(".login__send").trigger("click"); // 未填手机号
    await settle();
    expect(wrapper.find(".login__error").text()).toBe("请输入手机号");
    await wrapper.find('input[placeholder="手机号"]').setValue("12345");
    await wrapper.find(".login__send").trigger("click"); // 格式错误
    await settle();
    expect(wrapper.find(".login__error").text()).toBe("请输入正确的手机号");
    expect(spy).not.toHaveBeenCalled(); // 本地拦截，未发请求
    wrapper.unmount();
  });

  it("发送验证码 → 提示显示在验证码输入框上方（回显 6 位码 + 模拟标记）", async () => {
    const { wrapper } = await mountLogin(freshStub());
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000000");
    await wrapper.find(".login__send").trigger("click");
    await settle();
    const hint = wrapper.find(".login__sms-hint");
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("验证码已发送");
    expect(hint.text()).toContain("模拟短信");
    expect(hint.text()).toMatch(/\d{6}/);
    // 位置：提示元素紧邻验证码输入框之前
    const smsInput = wrapper.find('input[placeholder="短信验证码"]');
    expect(smsInput.element.previousElementSibling).toBe(hint.element);
    wrapper.unmount();
  });

  it("改错账号（验证码正确）→ 提示登录信息错误（1009 文案），而非验证码错误", async () => {
    const { wrapper } = await mountLogin(freshStub());
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000000");
    await wrapper.find(".login__send").trigger("click");
    await settle();
    const smsCode = (wrapper.find(".login__sms-hint").text().match(/\d{6}/) ?? [""])[0];
    await wrapper.find('input[placeholder="账号"]').setValue("nope"); // 改错账号
    await wrapper.find('input[placeholder="密码"]').setValue("88888888");
    await wrapper.find('input[placeholder="短信验证码"]').setValue(smsCode);
    await wrapper.find("form").trigger("submit");
    await settle();
    expect(wrapper.find(".login__error").text()).toBe("账号、密码或手机号不匹配"); // 非"验证码错误"
    wrapper.unmount();
  });

  it("四要素登录失败 → 清空验证码提示并显示 1009 文案", async () => {
    const { wrapper } = await mountLogin(freshStub());
    await wrapper.find('input[placeholder="账号"]').setValue("admin");
    await wrapper.find('input[placeholder="密码"]').setValue("wrong");
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000000");
    await wrapper.find(".login__send").trigger("click");
    await settle();
    expect(wrapper.find(".login__sms-hint").exists()).toBe(true); // 提示先出现
    await wrapper.find('input[placeholder="短信验证码"]').setValue(
      (wrapper.find(".login__sms-hint").text().match(/\d{6}/) ?? ["000000"])[0],
    );
    await wrapper.find("form").trigger("submit");
    await settle();
    expect(wrapper.find(".login__error").text()).toBe("账号、密码或手机号不匹配");
    expect(wrapper.find(".login__sms-hint").exists()).toBe(false); // 登录失败清掉提示
    wrapper.unmount();
  });

  it("四要素登录成功 → 跳转 /admin 且会话缓存建立", async () => {
    const stub = freshStub();
    const { wrapper, router } = await mountLogin(stub);
    await wrapper.find(".login__demo").trigger("click"); // 预填账号/密码/手机号
    await wrapper.find(".login__send").trigger("click");
    await settle();
    const smsCode = (wrapper.find(".login__sms-hint").text().match(/\d{6}/) ?? [""])[0];
    await wrapper.find('input[placeholder="短信验证码"]').setValue(smsCode);
    await wrapper.find("form").trigger("submit");
    await settle();
    expect(router.currentRoute.value.path).toBe("/admin");
    expect(stub.hasSession()).toBe(true);
    wrapper.unmount();
  });
});
