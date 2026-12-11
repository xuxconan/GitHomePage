// 记住凭据（v1.2-r19）：加密落盘 / 7 天有效期 / 过期即删不填入 / 未勾选登录成功删除。
// 独立文件：文件级 mock 网络层（transportStub.request 返回登录成功）绕开真实短信 60s 冷却，
// apis 层加密链路（aesGcmAlgorithm）走真实 WebCrypto。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Login from "@/modules/Admin/modules/Login/views/index.vue";
import LoginController from "@/modules/Admin/modules/Login/controller";
import { SaveRememberInfo } from "@/modules/Admin/modules/Login/apis";

const REMEMBER_KEY = "factory-sim:remember:v1";

vi.mock("@/modules/Admin/stub", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/Admin/stub")>();
  return {
    ...actual,
    transportStub: {
      ...actual.transportStub,
      session: actual.transportStub.session,
      request: vi.fn(async (method: string) => {
        if (method === "auth.login") {
          return {
            code: 0,
            data: {
              token: "test-token",
              user: { id: "U-001", username: "admin", displayName: "超级管理员", roleIds: [], permissions: ["*"], dataScope: "all", level: 9 },
            },
          };
        }
        return { code: 0, data: null };
      }),
    },
  };
});

/** 加密链路含 WebCrypto 异步——轮询等待条件成立（上限 5s） */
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

function resetController(): void {
  const c = LoginController.Inst;
  c.Username = "";
  c.Password = "";
  c.Phone = "";
  c.SmsCode = "";
  c.Remember = false;
}

describe("记住用户名和手机号（v1.2-r19）", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetController();
  });

  async function submitLogin(wrapper: Awaited<ReturnType<typeof mountLogin>>["wrapper"]): Promise<void> {
    await wrapper.find('input[placeholder="账号"]').setValue("admin");
    await wrapper.find('input[placeholder="密码"]').setValue("88888888");
    await wrapper.find('input[placeholder="手机号"]').setValue("18500000000");
    await wrapper.find('input[placeholder="短信验证码"]').setValue("123456");
    await wrapper.find("form").trigger("submit");
    await flushPromises();
  }

  it("勾选记住 + 登录成功 → 落盘密文（不含明文用户名/手机号）且携带有效期", async () => {
    const { wrapper } = await mountLogin();
    await wrapper.find(".login__remember input[type=checkbox]").setValue(true);
    await submitLogin(wrapper);
    await settleFor(() => localStorage.getItem(REMEMBER_KEY) !== null); // 等 WebCrypto 加密落盘完成
    const raw = localStorage.getItem(REMEMBER_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!) as { exp: number; data: string };
    expect(parsed.exp).toBeGreaterThan(Date.now()); // 有效期在未来（7 天）
    expect(parsed.exp).toBeLessThanOrEqual(Date.now() + 7 * 24 * 60 * 60 * 1000 + 1000);
    expect(raw!).not.toContain("admin"); // 密文断言：明文用户名不落盘
    expect(raw!).not.toContain("18500000000"); // 明文手机号不落盘
    wrapper.unmount();
  });

  it("取消勾选 + 登录成功 → 删除本地缓存（此前已存的也被清掉）", async () => {
    await SaveRememberInfo("admin", "18500000000"); // 预置一份旧缓存（装载会自动填入并勾选）
    expect(localStorage.getItem(REMEMBER_KEY)).not.toBeNull();
    const { wrapper } = await mountLogin();
    await wrapper.find(".login__remember input[type=checkbox]").setValue(false); // 用户主动取消勾选
    await submitLogin(wrapper);
    await flushPromises();
    expect(localStorage.getItem(REMEMBER_KEY)).toBeNull();
    wrapper.unmount();
  });

  it("打开登录页装载有效缓存：自动填入账号/手机号并勾选", async () => {
    await SaveRememberInfo("admin", "18500000000");
    const { wrapper } = await mountLogin();
    await settleFor(() => (wrapper.find('input[placeholder="账号"]').element as HTMLInputElement).value === "admin");
    expect((wrapper.find('input[placeholder="手机号"]').element as HTMLInputElement).value).toBe("18500000000");
    expect((wrapper.find(".login__remember input[type=checkbox]").element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it("过期缓存：打开登录页时被删除且不自动填入（7 天失效语义）", async () => {
    await SaveRememberInfo("admin", "18500000000");
    // 把有效期改到过去（模拟 7 天前写入）
    const parsed = JSON.parse(localStorage.getItem(REMEMBER_KEY)!) as { exp: number; data: string };
    localStorage.setItem(REMEMBER_KEY, JSON.stringify({ ...parsed, exp: Date.now() - 1000 }));
    resetController();
    const { wrapper } = await mountLogin();
    await settleFor(() => localStorage.getItem(REMEMBER_KEY) === null);
    expect(localStorage.getItem(REMEMBER_KEY)).toBeNull(); // 过期即删
    expect((wrapper.find('input[placeholder="账号"]').element as HTMLInputElement).value).toBe(""); // 不填入
    expect((wrapper.find(".login__remember input[type=checkbox]").element as HTMLInputElement).checked).toBe(false);
    wrapper.unmount();
  });
});
