// 顶层路由集成（v1.2-r8 动态菜单）：静态仅 login/admin 壳；子系统路由由菜单表驱动动态注册；
// 登录 → 拉菜单注册 → 业务页可达；登出 → 移除动态路由 → 业务页不可达。
// 运行真实 stub 单例（localStorage + 服务端内存 token），含真实网络波动延迟。
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";

import App from "@/App.vue";
import router, { initRoutes } from "@/router";
import homeRouter from "@/modules/Home/router";
import LoginController from "@/modules/Admin/modules/Login/controller";
import { setRouter, unregisterAll } from "@/modules/Admin/router/registry";

const ADMIN_PHONE = "18500000000";

async function settleFor(cond: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    await flushPromises();
  }
}

/** 真实四要素登录（经 Login controller，uuid 自动落 model） */
async function realLogin(): Promise<void> {
  LoginController.Inst.Phone = ADMIN_PHONE;
  const send = await LoginController.Inst.SendSmsCode();
  if (send.code !== 0) throw new Error("短信发送失败");
  const smsCode = (send.data as { smsCode: string }).smsCode;
  LoginController.Inst.Username = "admin";
  LoginController.Inst.Password = "88888888";
  LoginController.Inst.SmsCode = smsCode;
  const login = await LoginController.Inst.Login();
  if (login.code !== 0) throw new Error("登录失败");
}

describe("router 动态菜单路由（v1.2-r8）", () => {
  setRouter(router); // 测试不走 main.ts 装配——手动注入 registry

  it("静态骨架：initRoutes 后仅 login/admin 壳；未登录访问 /admin 子树 → 重定向登录页", async () => {
    await initRoutes();
    expect(router.hasRoute("login")).toBe(true);
    expect(router.hasRoute("admin")).toBe(true);
    expect(router.hasRoute("erp-purchase-list")).toBe(false); // 动态路由未注册

    await router.push("/");
    expect(router.currentRoute.value.name).toBe("home");
    await router.push("/admin/erp/purchase/list");
    expect(router.currentRoute.value.name).toBe("login"); // 守卫：未登录
    await router.push("/foo");
    expect(router.currentRoute.value.name).toBe("not-found");
  });

  it("登录 → 拉菜单动态注册 → 业务页可达", async () => {
    window.localStorage.clear();
    await realLogin();

    await router.push("/admin");
    await settleFor(() => router.hasRoute("erp-purchase-list")); // 守卫拉菜单注册
    expect(router.hasRoute("erp-purchase-list")).toBe(true);
    expect(router.hasRoute("sys-account-list")).toBe(true); // S0 更名：原 hrm-account-list → sys-account-list
    expect(router.hasRoute("hrm-emp-list")).toBe(true); // H2：HRM 员工档案页（占位页退役）
    expect(router.hasRoute("ess-workbench")).toBe(true); // S4：ESS 个人工作台（入口最前位）
    expect(router.hasRoute("ess-notif-center")).toBe(true); // S4：ESS 通知中心
    expect(router.hasRoute("sys-tx-overview")).toBe(true); // S2：交易监控（管理类）
    expect(router.hasRoute("sys-log-list")).toBe(true); // S2：操作日志（超管会话注册全部菜单页；非超管经 auth.menus 过滤不注册）

    await router.push("/admin/erp/purchase/list");
    expect(router.currentRoute.value.name).toBe("erp-purchase-list");

    // 挂载真实 App（RouterView 渲染动态页面），等待异步组件 chunk 加载完成
    const app = mount(App, { attachTo: document.body, global: { plugins: [createPinia(), router] } });
    await settleFor(() => document.body.textContent!.includes("单据总数")); // D4 真页面（StatCard 标记）
    expect(document.body.textContent).toContain("单据总数");
    expect(document.body.textContent).toContain("新建采购单");
    app.unmount();
  }, 30000);

  it("刷新恢复：保会话移除动态路由后直访业务页 → 守卫拉菜单注册并重放导航（v1.2-r12 修 404）", async () => {
    // 模拟 F5：路由模块重建 → 动态路由消失，但会话（storage + 服务端 KV）仍在
    unregisterAll();
    expect(router.hasRoute("erp-purchase-list")).toBe(false);
    await router.push("/admin/erp/purchase/list");
    await settleFor(() => router.currentRoute.value.name === "erp-purchase-list", 12000);
    expect(router.currentRoute.value.name).toBe("erp-purchase-list"); // 修复前此处渲染 not-found
  }, 20000);

  it("已登录访问 /admin 无效路径 → 守卫分流 /403（C3：403 获得真实场景；404 兜底保留给未登录态与 /admin 之外）", async () => {
    // 承接上一用例：已登录且动态路由已注册——此时 catch-all 命中即为真无效路径
    await router.push("/admin/nonexistent-path");
    await settleFor(() => router.currentRoute.value.name === "403");
    expect(router.currentRoute.value.name).toBe("403");
    expect(router.currentRoute.value.path).toBe("/403");
  }, 10000);

  it("登出吊销 + 清会话后访问业务页 → 守卫重定向登录页（守卫先于 404 兜底；token 失效路径由 menus.spec 覆盖）", async () => {
    await LoginController.Inst.Logout(); // 吊销 token + 清会话 + 移除动态路由
    expect(router.hasRoute("erp-purchase-list")).toBe(false);
    expect(LoginController.Inst.HasSession()).toBe(false);
    window.localStorage.clear();
    await router.push("/admin/erp/purchase/list"); // catch-all 匹配 → 守卫 → 未登录
    await settleFor(() => router.currentRoute.value.name === "login");
    expect(router.currentRoute.value.name).toBe("login");
  }, 10000);

  it("registry：登出后 unregisterAll 幂等", async () => {
    unregisterAll(); // 空注册重复调用不抛错
    expect(router.hasRoute("erp-purchase-list")).toBe(false);
  });
});

// ── B6.2：顶层守卫抛错拦截（src/router/index.ts 的 catch → return false 分支）──
// fake 子路由的守卫经 spyOn(homeRouter) 注入抛错——顶层守卫串行链捕获后必须拦截导航，
// 避免带错误状态进入页面（导航产生 aborted failure，currentRoute 保持原位）。
describe("顶层守卫抛错拦截（B6.2）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("子模块守卫抛错 → 顶层 catch 拦截导航（aborted failure，currentRoute 不变，错误已上报）", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await router.push("/"); // 先离开当前落点（/ 为免权限页，真实守卫放行）——同路由 push 会触发 duplicated 跳过守卫
    const guardSpy = vi.spyOn(homeRouter, "beforeEach").mockRejectedValue(new Error("home 守卫故障"));
    const from = router.currentRoute.value.fullPath;

    const failure = await router.push("/admin/login");
    expect(failure).not.toBeNull(); // 被拦 = aborted failure（而非异常外抛或放行）
    expect(router.currentRoute.value.fullPath).toBe(from); // 未进入目标页
    expect(guardSpy).toHaveBeenCalledTimes(1); // 首个模块抛错即短路（串行链，不继续问后续模块）
    expect(errorSpy.mock.calls.some((args) => args.includes("路由守卫出现错误！"))).toBe(true);
  });
});
