// collectSubRoutes 聚合（B6.1）：子模块路由协议的三种容错分支直测——
// 子模块 useRoutes rejected → 跳过该模块并上报；无 name 路由 → 告警跳过；重名路由 → 仅保留首个。
// 纯函数直调（fake SubRouter 数组注入），不触碰真实 router 单例与 stub。
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RouteRecordRaw } from "vue-router";

import { collectSubRoutes, type SubRouter } from "@/router/subRouter";

afterEach(() => {
  vi.restoreAllMocks();
});

/** fake 子模块路由：聚合只消费 useRoutes（守卫由顶层守卫测试另测，此处恒空实现） */
function fakeSubRouter(useRoutes: SubRouter["useRoutes"]): SubRouter {
  return { useRoutes, beforeEach: async () => {}, afterEach: async () => {} };
}

function namedRoute(name: string | undefined, path: string): RouteRecordRaw {
  return { path, name, component: { template: "<div />" } };
}

describe("collectSubRoutes 聚合（B6.1）", () => {
  it("子模块 useRoutes rejected → 跳过该模块并 console.error，不影响其它模块路由入列", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("动态 chunk 加载失败");
    const routes = await collectSubRoutes([
      fakeSubRouter(async () => {
        throw boom;
      }),
      fakeSubRouter(async () => [namedRoute("home", "/")]),
    ]);
    expect(routes.map((r) => r.name)).toEqual(["home"]); // 失败模块整体跳过，成功模块照常入列
    expect(errorSpy).toHaveBeenCalledWith("子模块路由加载失败", boom);
  });

  it("无 name 路由 → 告警跳过（动态菜单按 name 注册，无名路由不可用）", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const anonymous = namedRoute(undefined, "/anonymous");
    const routes = await collectSubRoutes([
      fakeSubRouter(async () => [anonymous, namedRoute("kept", "/kept")]),
    ]);
    expect(routes.map((r) => r.name)).toEqual(["kept"]); // 无名路由被丢弃，同模块有名路由保留
    expect(warnSpy).toHaveBeenCalledWith("不存在路由名！", anonymous);
  });

  it("重名路由 → 仅保留首个并告警（先注册者优先，防模块间互踩）", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const routes = await collectSubRoutes([
      fakeSubRouter(async () => [namedRoute("dup", "/first")]),
      fakeSubRouter(async () => [namedRoute("dup", "/second")]),
    ]);
    expect(routes).toHaveLength(1);
    expect(routes[0]!.path).toBe("/first"); // 后到者让位
    expect(warnSpy).toHaveBeenCalledWith("路由名重复，仅保留首个", "dup");
  });

  it("正常路径：全部模块路由按模块顺序保留（基线）", async () => {
    const routes = await collectSubRoutes([
      fakeSubRouter(async () => [namedRoute("a", "/a")]),
      fakeSubRouter(async () => [namedRoute("b", "/b"), namedRoute("c", "/c")]),
    ]);
    expect(routes.map((r) => r.name)).toEqual(["a", "b", "c"]);
  });
});
