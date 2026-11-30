import type { SubRouter } from "@/router/subRouter";

const useRoutes = async () => {
  const routes = [
    {
      path: "/",
      name: "home",
      component: () => import("../views/index.vue"),
      // NavBar面包屑展示名；isPage: 首页是页面（v1.2-r10 返回语义）
      meta: { label: "首页", isPage: true },
    },
  ];
  return routes;
};

const beforeEach: SubRouter["beforeEach"] = async () => {};

const afterEach: SubRouter["afterEach"] = async () => {};

export default { useRoutes, beforeEach, afterEach } satisfies SubRouter;
