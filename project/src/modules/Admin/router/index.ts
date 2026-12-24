import type { RouteRecordRaw } from "vue-router";

import { collectSubRoutes, type SubRouter } from "@/router/subRouter";

import loginRouter from "../modules/Login/router";
import passwordRouter from "../modules/Password/router";
import LoginController from "../modules/Login/controller";
import { isRegistered } from "./registry";

// 中心手动登记（架构既定）：login（系统入口）+ password（自助修改密码，无菜单点不进菜单表，静态注册）
const subRouters = [loginRouter, passwordRouter];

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
// ERP/MES/PLM/SYS 子路由全部由菜单表驱动动态注册（S0 起 HRM 为单页占位系统，同样菜单表驱动；见 ./registry.ts）。
/** 免权限页面清单（v1.2-r9）；NavBar 返回可达性判定同源使用（v1.2-r11） */
export const PUBLIC_PATHS: readonly string[] = [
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
    // 重放导航（v1.2-r12 修）：路由匹配先于守卫——刷新/直达业务页时动态路由尚未注册，
    // 目标已被解析为 not-found；注册完成后必须重新解析目标，否则渲染 404
    return to.fullPath;
  }
  // 已注册仍命中 catch-all = 真无效路径 → 403（有登录身份但无权访问/路径不存在；403 页由此获得真实场景，
  // 404 保留给未登录态与 /admin 子树之外）。注意分流必须在重放之后：注册前有效路径也暂呈 not-found。
  if (to.name === "not-found") return "/403";
  return undefined;
};

const afterEach: SubRouter["afterEach"] = async () => {};

export default { useRoutes, beforeEach, afterEach } satisfies SubRouter;
