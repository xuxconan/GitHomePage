import type { SubRouter } from "@/router/subRouter";

const useRoutes = async () => {
  const routes = [
    {
      // 登录页：系统入口，未登录/会话失效的重定向落点（越权测试返回页）
      // 相对路径：作为/admin的子路由，最终URL为/admin/login
      path: "login",
      name: "login",
      component: () => import("../views/index.vue"),
      // NavBar面包屑展示名
      meta: { label: "登录" },
    },
  ];
  return routes;
};

const beforeEach: SubRouter["beforeEach"] = async (to, from) => {};

const afterEach: SubRouter["afterEach"] = async (to, from, failure) => {};

export default { useRoutes, beforeEach, afterEach } satisfies SubRouter;
