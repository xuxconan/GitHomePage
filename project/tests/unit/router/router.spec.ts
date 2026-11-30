// 顶层路由集成（v1.2-r8 动态菜单）：静态仅 login/admin 壳；子系统路由由菜单表驱动动态注册；
// 登录 → 拉菜单注册 → 业务页可达；登出 → 移除动态路由 → 业务页不可达。
// 运行真实 stub 单例（localStorage + 服务端内存 token），含真实网络波动延迟。
import { describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";

import App from "@/App.vue";
import router, { initRoutes } from "@/router";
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
    console.log("STEP1 login");
    await realLogin();
    console.log("STEP2 login done");

    await router.push("/admin");
    console.log("STEP3 /admin arrived");
    await settleFor(() => router.hasRoute("erp-purchase-list")); // 守卫拉菜单注册
    console.log("STEP4 registered:", router.hasRoute("erp-purchase-list"));
    expect(router.hasRoute("erp-purchase-list")).toBe(true);
    expect(router.hasRoute("hrm-staff-list")).toBe(true);

    await router.push("/admin/erp/purchase/list");
    console.log("STEP5 list route:", router.currentRoute.value.name);
    expect(router.currentRoute.value.name).toBe("erp-purchase-list");

    // 挂载真实 App（RouterView 渲染动态页面），等待异步组件 chunk 加载完成
    const app = mount(App, { attachTo: document.body, global: { plugins: [createPinia(), router] } });
    await settleFor(() => document.body.textContent!.includes("单据总数")); // D4 真页面（StatCard 标记）
    console.log("STEP6 rendered");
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
