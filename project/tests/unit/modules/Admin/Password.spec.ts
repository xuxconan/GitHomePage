// 修改密码页（D41，d7 决议 23）：预检拦截（必填/策略/两次一致）、提交参数组装、
// 服务端拒绝就地显示、成功后 Toast + Logout 编排回登录页。mock apis（含 Login 编排），controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Index from "@/modules/Admin/modules/Password/views/index.vue";
import PasswordController from "@/modules/Admin/modules/Password/controller";
import LoginController from "@/modules/Admin/modules/Login/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

vi.mock("@/modules/Admin/modules/Password/apis", () => ({
  ChangePassword: vi.fn(),
}));
vi.mock("@/modules/Admin/modules/Login/apis", () => ({
  Logout: vi.fn().mockResolvedValue({ code: 0, data: null }),
  HasSession: vi.fn(() => true),
  ClearSession: vi.fn(),
  CurrentUser: vi.fn(() => null),
  SendSmsCode: vi.fn(),
  Login: vi.fn(),
  LoadMenus: vi.fn(),
  SaveRememberInfo: vi.fn(),
  ReadRememberInfo: vi.fn(),
  ClearRememberInfo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/Password/apis";

function restubApis(): void {
  vi.mocked(apis.ChangePassword).mockResolvedValue({ code: 0, data: null });
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/login", name: "login", component: { template: "<div>login</div>" } },
      { path: "/admin/password", name: "password", component: Index },
    ],
  });
}

async function mountPage() {
  const router = freshRouter();
  await router.push("/admin/password");
  await router.isReady();
  const wrapper = mount(Index, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

type Page = Awaited<ReturnType<typeof mountPage>>;

const field = (wrapper: Page["wrapper"], label: string) =>
  wrapper.find(`input[aria-label="${label}"]`);

async function submit(wrapper: Page["wrapper"]): Promise<void> {
  await wrapper.find(".password__submit").trigger("click");
  await flushPromises();
}

function resetModel(): void {
  const c = PasswordController.Inst;
  c.OldPassword = "";
  c.NewPassword = "";
  c.ConfirmPassword = "";
  c.Submitting = false;
  c.Error = "";
  useToasts().items.length = 0;
}

describe("修改密码页（D41，决议 23）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("渲染：居中卡片三要素（原密码/新密码/确认新密码）与提交按钮", async () => {
    const { wrapper } = await mountPage();
    expect(wrapper.find(".password__title").text()).toBe("修改密码");
    expect(wrapper.find('input[aria-label="原密码"]').exists()).toBe(true);
    expect(wrapper.find('input[aria-label="新密码"]').exists()).toBe(true);
    expect(wrapper.find('input[aria-label="确认新密码"]').exists()).toBe(true);
    expect(wrapper.find(".password__submit").text()).toBe("确认修改");
    wrapper.unmount();
  });

  it("进入页面清空表单态（ResetForm）", async () => {
    const c = PasswordController.Inst;
    c.OldPassword = "x";
    c.Error = "残留错误";
    const { wrapper } = await mountPage();
    expect(c.OldPassword).toBe("");
    expect(wrapper.find(".password__error").exists()).toBe(false);
    wrapper.unmount();
  });

  it("校验拦截：原密码必填 → 新密码必填 → 策略（6~32 位无空白）→ 确认必填 → 两次一致，全部不发请求", async () => {
    const { wrapper } = await mountPage();
    await submit(wrapper);
    expect(wrapper.find(".password__error").text()).toBe("请输入原密码");

    await field(wrapper, "原密码").setValue("123456");
    await submit(wrapper);
    expect(wrapper.find(".password__error").text()).toBe("请输入新密码");

    await field(wrapper, "新密码").setValue("abc");
    await submit(wrapper);
    expect(wrapper.find(".password__error").text()).toBe("新密码须为 6~32 位且不含空白字符");

    await field(wrapper, "新密码").setValue("abc123");
    await submit(wrapper);
    expect(wrapper.find(".password__error").text()).toBe("请再次输入新密码");

    await field(wrapper, "确认新密码").setValue("abc999");
    await submit(wrapper);
    expect(wrapper.find(".password__error").text()).toBe("两次输入的新密码不一致");
    expect(vi.mocked(apis.ChangePassword)).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("提交成功：参数组装 → Toast → Logout 编排（清会话触发清理链）→ 回登录页", async () => {
    const logoutSpy = vi.spyOn(LoginController.Inst, "Logout").mockResolvedValue(undefined as never);
    const { wrapper, router } = await mountPage();
    await field(wrapper, "原密码").setValue("123456");
    await field(wrapper, "新密码").setValue("abc123");
    await field(wrapper, "确认新密码").setValue("abc123");
    await submit(wrapper);
    expect(vi.mocked(apis.ChangePassword)).toHaveBeenCalledWith("123456", "abc123");
    expect(useToasts().items.some((t) => t.message === "密码已修改，请重新登录")).toBe(true);
    expect(logoutSpy).toHaveBeenCalledTimes(1); // 服务端已吊销会话，本地走 Logout 编排
    expect(router.currentRoute.value.path).toBe("/admin/login");
    wrapper.unmount();
  });

  it("服务端拒绝（8024 原密码不正确 / 8011 策略）：错误就地显示，不登出不跳转", async () => {
    vi.mocked(apis.ChangePassword).mockResolvedValue({ code: 8024 });
    const logoutSpy = vi.spyOn(LoginController.Inst, "Logout").mockResolvedValue(undefined as never);
    const { wrapper, router } = await mountPage();
    await field(wrapper, "原密码").setValue("wrong!");
    await field(wrapper, "新密码").setValue("abc123");
    await field(wrapper, "确认新密码").setValue("abc123");
    await submit(wrapper);
    expect(wrapper.find(".password__error").text()).toBe("原密码不正确");
    expect(logoutSpy).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/admin/password");
    wrapper.unmount();

    vi.mocked(apis.ChangePassword).mockResolvedValue({ code: 8011 });
    const second = await mountPage();
    await field(second.wrapper, "原密码").setValue("123456");
    await field(second.wrapper, "新密码").setValue("a b c");
    await field(second.wrapper, "确认新密码").setValue("a b c");
    await submit(second.wrapper);
    expect(second.wrapper.find(".password__error").text()).toBe("新密码须为 6~32 位且不含空白字符");
    second.wrapper.unmount();
  });
});
