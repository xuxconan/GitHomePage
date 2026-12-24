// 发送验证码失败分支与防重入（B6.6）：服务端业务失败（9003）→ showCodeError 文案（ERROR_MESSAGES 单一映射处，
// C14）且不进入冷却；请求挂起（busy）期间连点只发一次、按钮禁点、落定后按业务码分流。
// 文件级 vi.mock Login apis 层（绕开真实 stub 200~1500ms 随机延迟）；与 login.spec（真实链路烟测）、
// login-remember.spec（stub 桩 + 真实加密链路）互补，避免真实短信 60s 冷却串扰。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Login from "@/modules/Admin/modules/Login/views/index.vue";
import LoginController from "@/modules/Admin/modules/Login/controller";

vi.mock("@/modules/Admin/modules/Login/apis", () => ({
  SendSmsCode: vi.fn(),
  Login: vi.fn(),
  Logout: vi.fn().mockResolvedValue({ code: 0, data: null }),
  HasSession: vi.fn(() => false),
  ClearSession: vi.fn(),
  LoadMenus: vi.fn(),
  CurrentUser: vi.fn(() => null),
  SaveRememberInfo: vi.fn(),
  ReadRememberInfo: vi.fn(),
  ClearRememberInfo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/Login/apis";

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

describe("发送验证码失败分支与防重入（B6.6）", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    // controller/model 为模块级单例：重置表单与冷却态，防跨用例泄漏（sendSms 有 countdown>0 防重入）
    const c = LoginController.Inst;
    c.Username = "";
    c.Password = "";
    c.Phone = "";
    c.SmsCode = "";
    c.SmsCountdown = 0;
    if (c.SmsCDTimer) {
      window.clearInterval(c.SmsCDTimer);
      c.SmsCDTimer = 0;
    }
  });

  it("服务端发送失败（9003 手机号未绑定）→ .login__error 显示 ERROR_MESSAGES 文案，不进冷却也不出验证码提示", async () => {
    vi.mocked(apis.SendSmsCode).mockResolvedValue({ code: 9003 });
    const { wrapper } = await mountLogin();
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000009");
    await wrapper.find(".login__send").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.SendSmsCode)).toHaveBeenCalledWith("18500000009"); // trim 后入参
    expect(wrapper.find(".login__error").text()).toBe("手机号未绑定账户"); // 服务端只回码，文案取自 error-codes
    expect(wrapper.find(".login__sms-hint").exists()).toBe(false); // 失败不出验证码回显
    expect(wrapper.find(".login__send").text()).toBe("发送验证码"); // 未进入冷却（倒计时文案未出现）
    expect((wrapper.find(".login__send").element as HTMLButtonElement).disabled).toBe(false); // busy 已释放
    wrapper.unmount();
  });

  it("busy 防重入：请求挂起期间连点两次只发一次且按钮禁点；落定后成功分支回显验证码并释放 busy", async () => {
    let resolveSend!: (v: { code: 0; data: { smsCode: string; cooldownSeconds: number } }) => void;
    vi.mocked(apis.SendSmsCode).mockImplementation(
      () => new Promise((resolve) => { resolveSend = resolve as never; }),
    );
    const { wrapper } = await mountLogin();
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000009");
    const sendBtn = () => wrapper.find(".login__send");
    await sendBtn().trigger("click"); // 第一次点击：busy 置位，请求挂起
    await sendBtn().trigger("click"); // 第二次点击（同一挂起窗口内）
    expect(vi.mocked(apis.SendSmsCode)).toHaveBeenCalledTimes(1); // busy 拦下第二次
    expect((sendBtn().element as HTMLButtonElement).disabled).toBe(true); // 挂起期间禁点

    resolveSend({ code: 0, data: { smsCode: "654321", cooldownSeconds: 0 } });
    await flushPromises();
    expect(wrapper.find(".login__sms-hint").text()).toContain("654321"); // 成功分支：回显验证码
    expect((sendBtn().element as HTMLButtonElement).disabled).toBe(false); // busy 释放可再点
    wrapper.unmount();
  });
});
