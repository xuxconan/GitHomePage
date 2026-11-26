// 顶层路由聚合集成行为：动态注册、未登录守卫重定向登录页（Phase B）、未知路径兜底 404。
// 注意：本文件运行在真实 localStorage 之上（stub/core 单例），不预置会话——守卫必然重定向。
import { describe, expect, it } from "vitest";

import router, { initRoutes } from "@/router";

describe("router", () => {
  it("initRoutes 后：模块路由注册、/admin 未登录重定向 /login、未知路径兜底 404", async () => {
    await initRoutes();
    for (const name of ["login", "admin", "erp", "mes", "plm", "hrm"]) {
      expect(router.hasRoute(name)).toBe(true);
    }

    await router.push("/");
    expect(router.currentRoute.value.name).toBe("home");

    // 未登录访问 /admin 子树：守卫重定向登录页（Phase B 路由守卫）
    await router.push("/admin");
    expect(router.currentRoute.value.name).toBe("login");
    await router.push("/admin/erp");
    expect(router.currentRoute.value.name).toBe("login");

    // 未知路径应命中catch-all渲染404，而非无匹配
    await router.push("/foo");
    expect(router.currentRoute.value.name).toBe("not-found");
  });
});
