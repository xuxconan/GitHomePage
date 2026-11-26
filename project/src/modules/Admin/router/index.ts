import type { RouteRecordRaw } from "vue-router";

import { collectSubRoutes, type SubRouter } from "@/router/subRouter";

import erpRouter from "../modules/ERP/router";
import mesRouter from "../modules/MES/router";
import plmRouter from "../modules/PLM/router";
import hrmRouter from "../modules/HRM/router";
import { transportStub } from "../stub";

const subRouters = [erpRouter, mesRouter, plmRouter, hrmRouter];

const useRoutes = async () => {
  const children = await collectSubRoutes(subRouters);
  const routes: Array<RouteRecordRaw> = [
    {
      // 登录页：系统入口，未登录/会话失效的重定向落点（越权测试返回页）
      path: "/login",
      name: "login",
      component: () => import("../views/login/index.vue"),
      // NavBar面包屑展示名
      meta: { label: "登录" },
    },
    {
      path: "/admin",
      name: "admin",
      component: () => import("../views/index.vue"),
      // NavBar面包屑展示名
      meta: { label: "管理后台" },
      children,
    },
  ];
  return routes;
};

// 路由守卫：/admin 子树要求登录态（stub 会话缓存同步判定），未登录重定向登录页（Phase B）
const beforeEach: SubRouter["beforeEach"] = async (to) => {
  if (to.path.startsWith("/admin") && !transportStub.hasSession()) {
    return "/login";
  }
  return undefined;
};

const afterEach: SubRouter["afterEach"] = async (to, from, failure) => {};

export default { useRoutes, beforeEach, afterEach } satisfies SubRouter;
