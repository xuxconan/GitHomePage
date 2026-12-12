// 动态路由注册表（架构文档 v1.2-r8/v1.2-r9）：菜单表声明的页面 → 系统布局路由
// （ModuleLayout 左侧侧边栏 + RouterView 业务页）+ 系统落地重定向（/admin/erp → 首个可见页面）；
// 登录失效/登出时按系统移除布局路由（子页面随之移除）。
// 说明：import.meta.glob 仅承担"菜单表声明的组件路径 → 组件 loader"的解析职责——
// 注册哪些路由仍由服务端菜单表显式声明并按权限过滤，并非自动收集注册（不违背中心登记原则）。
import type { Router } from "vue-router";
import ModuleLayout from "../components/ModuleLayout/index.vue";
import type { MenuNode } from "../modules/Server/core"; // 经唯一出口引用类型（禁止深导入 data/menus，r27 检查修复）

const viewModules = import.meta.glob("../modules/**/views/**/*.vue");

/** 菜单表组件路径（如 ERP/modules/Purchase/views/List.vue）→ glob key（../modules/ERP/modules/Purchase/views/List.vue） */
function viewLoader(component: string): () => Promise<unknown> {
  const key = Object.keys(viewModules).find((k) => k.endsWith(`/${component}`));
  if (!key) throw new Error(`菜单表组件路径无法解析：${component}`);
  return viewModules[key] as () => Promise<unknown>;
}

let router: Router | null = null;
const registeredNames: string[] = [];

/** 由 router 模块注入实例（避免 controller → registry → router 的循环依赖） */
export function setRouter(instance: Router): void {
  router = instance;
}

export function isRegistered(): boolean {
  return registeredNames.length > 0;
}

/** 遍历菜单树，把页面节点（有 route 的叶子）注册为 /admin 的子路由 */
export function registerMenus(nodes: readonly MenuNode[]): void {
  if (!router) throw new Error("route registry 尚未注入 router");
  for (const sys of nodes) {
    // 顶层系统节点：收集其全部页面叶子，注册为一条布局路由（ModuleLayout 侧边栏 + 页面子路由）
    const pages: MenuNode[] = [];
    const collect = (node: MenuNode): void => {
      if (node.route) pages.push(node);
      for (const child of node.children ?? []) collect(child);
    };
    collect(sys);
    if (pages.length === 0) continue;

    const sysPath = pages[0]!.route!.path.split("/")[0]!;
    const name = `layout-${sysPath}`;
    if (router.hasRoute(name)) continue; // 幂等

    router.addRoute("admin", {
      path: sysPath,
      name,
      component: ModuleLayout, // 左侧菜单侧边栏 + RouterView
      meta: { label: sys.name, sysPath, isPage: false }, // 布局路由是框架层级（redirect 会吞返回语义）
      children: pages.map((p) => ({
        path: p.route!.path.split("/").slice(1).join("/"), // 相对系统前缀
        name: p.route!.name,
        component: viewLoader(p.route!.component),
        meta: { label: p.name, isPage: p.isPage !== false },
      })),
      // 系统落地重定向：入口按钮 → 该系统首个可见页面
      redirect: { name: pages[0]!.route!.name },
    });
    registeredNames.push(name);
  }
}

/** 登录失效/登出：移除全部动态注册的路由（Login controller 编排调用） */
export function unregisterAll(): void {
  if (!router) return;
  for (const name of registeredNames) {
    if (router.hasRoute(name)) router.removeRoute(name);
  }
  registeredNames.length = 0;
}
