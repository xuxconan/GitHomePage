import type { RouteRecordRaw } from "vue-router";

import { collectSubRoutes, type SubRouter } from "@/router/subRouter";

import loginRouter from "../modules/Login/router";
import LoginController from "../modules/Login/controller";
import { isRegistered, setRouter, unregisterAll } from "./registry";

const subRouters = [loginRouter];

const useRoutes = async () => {
  const children = await collectSubRoutes(subRouters);
  const routes: Array<RouteRecordRaw> = [
    {
      path: "/admin",
      name: "admin",
      component: () => import("../views/index.vue"),
      // NavBar面包屑展示名；isPage: 管理后台入口本身是页面（v1.2-r10 返回语义的落点）
      meta: { label: "管理后台", isPage: true },
      children,
    },
  ];
  return routes;
};

// 路由守卫（v1.2-r8 动态菜单；v1.2-r9 白名单显式化）：
// 免权限页面（PUBLIC_ROUTES）显式清单化——登录页/错误页/首页永不被权限拦截；
// 其余 /admin 子树为业务页：① 未登录（会话凭证缺失）→ /admin/login；
// ② 已登录但动态路由未注册（首次登录/页面刷新）→ 拉取菜单注册后重放导航；
// ③ 拉取失败（token 失效 1001 等）→ 控制器已清会话与动态路由 → 回登录页。
// ERP/MES/PLM/HRM 子路由全部由菜单表驱动动态注册（见 ./registry.ts）。
const PUBLIC_PATHS: readonly string[] = [
  "/admin/login", // 登录页
  "/", // 首页封面
  "/401", "/403", "/404", "/500", // 顶层错误页（src/views）
];

const beforeEach: SubRouter["beforeEach"] = async (to) => {
  if (PUBLIC_PATHS.includes(to.path) || !to.path.startsWith("/admin")) return undefined;
  if (!LoginController.Inst.HasSession()) return "/admin/login";
  if (!isRegistered()) {
    const ok = await LoginController.Inst.LoadMenus();
    if (!ok) return "/admin/login";
  }
  return undefined;
};

const afterEach: SubRouter["afterEach"] = async () => {};

/** 登出/会话失效时的动态路由注销（Login controller 经此调用） */
export { unregisterAll, setRouter };

export default { useRoutes, beforeEach, afterEach } satisfies SubRouter;
