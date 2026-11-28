import type { RouteRecordRaw } from "vue-router";

import { collectSubRoutes, type SubRouter } from "@/router/subRouter";

import loginRouter from "../modules/Login/router";
import erpRouter from "../modules/ERP/router";
import mesRouter from "../modules/MES/router";
import plmRouter from "../modules/PLM/router";
import hrmRouter from "../modules/HRM/router";
import LoginController from "../modules/Login/controller";

const subRouters = [loginRouter, erpRouter, mesRouter, plmRouter, hrmRouter];

const useRoutes = async () => {
  const children = await collectSubRoutes(subRouters);
  const routes: Array<RouteRecordRaw> = [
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

// 路由守卫：/admin 子树要求登录态（登录域 controller 判定，C15：客户端逻辑不进 stub），
// 未登录重定向登录页 /admin/login（Phase B）
const beforeEach: SubRouter["beforeEach"] = async (to) => {
  if (to.path !== "/admin/login" && to.path.startsWith("/admin") && !LoginController.Inst.HasSession()) {
    return "/admin/login";
  }
  return undefined;
};

const afterEach: SubRouter["afterEach"] = async (to, from, failure) => {};

export default { useRoutes, beforeEach, afterEach } satisfies SubRouter;
