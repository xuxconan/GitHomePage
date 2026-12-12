import type { SubRouter } from "@/router/subRouter";

const useRoutes = async () => {
  const routes = [
    {
      // 修改密码页（D41）：自助页面无菜单点，不进菜单表——经 subRouters 中心登记静态注册；
      // 守卫登录要求天然生效（不在 PUBLIC_PATHS，未登录访问会被守卫重定向登录页）
      path: "password",
      name: "password",
      component: () => import("../views/index.vue"),
      meta: { label: "修改密码", isPage: true },
    },
  ];
  return routes;
};

const beforeEach: SubRouter["beforeEach"] = async () => {};

const afterEach: SubRouter["afterEach"] = async () => {};

export default { useRoutes, beforeEach, afterEach } satisfies SubRouter;
