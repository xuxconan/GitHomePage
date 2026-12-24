// Admin 壳页（/admin）受控行为：入口按钮（ERP/MES/PLM/HRM 占位/SYS）渲染与跳转。
// 点击进入模块布局（左侧菜单侧边栏），落地重定向到该系统首个可见页面（registry 动态注册）。
import { describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Admin from "@/modules/Admin/views/index.vue";
import ModuleLayout from "@/modules/Admin/components/ModuleLayout/index.vue";
import LoginController from "@/modules/Admin/modules/Login/controller";

// 侧边栏数据（d8 单页判定依赖它）：ERP 两页保证 totalPages > 1（侧边栏正常渲染）
const MENUS = [
  {
    name: "ERP · 企业资源计划",
    permission: "menu:erp",
    children: [
      {
        name: "采购管理",
        permission: "menu:erp-purchase",
        children: [
          { name: "采购单列表", permission: "po:list", route: { path: "erp/purchase/list", name: "erp-purchase-list", component: "ERP/modules/Purchase/views/List.vue" } },
        ],
      },
      {
        name: "库存管理",
        permission: "menu:erp-inventory",
        children: [
          { name: "库存查询", permission: "inventory:list", route: { path: "erp/inventory/list", name: "erp-inventory-list", component: "ERP/modules/Inventory/views/List.vue" } },
        ],
      },
    ],
  },
];

async function mountShell(perms: readonly string[] = ["*"]) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/admin",
        name: "admin",
        component: Admin,
        children: [
          {
            path: "erp",
            name: "layout-erp",
            component: ModuleLayout,
            meta: { sysPath: "erp" }, // 真实 registry 注册时写入（r9）；单页判定依赖它
            children: [
              {
                path: "purchase/list",
                name: "erp-purchase-list",
                component: { template: "<div>采购单列表</div>" },
              },
            ],
          },
        ],
      },
    ],
  });
  router.push("/admin");
  await router.isReady();
  LoginController.Inst.Permissions = [...perms]; // 入口按会话权限过滤（r25/D40 配套）
  LoginController.Inst.Menus = MENUS; // 侧边栏数据（d8 单页判定依赖它：totalPages 由 Menus 过滤而来）
  const wrapper = mount(Admin, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

describe("Admin 壳页（子模块入口）", () => {
  it("超管（通配）：渲染八个子模块入口按钮（S4 起 ESS 员工自助插最前位；S0 起 SYS 更名移末位）", async () => {
    const { wrapper } = await mountShell();
    const buttons = wrapper.findAll("a.route-btn");
    expect(buttons.map((b) => b.text())).toEqual([
      "ESS员工自助", "ERP企业资源计划", "MES制造执行系统", "PLM产品生命周期管理", "HRM人力资源", "DTWIN数字孪生", "GIS物流展示", "SYS系统管理",
    ]);
    wrapper.unmount();
  });

  it("入口按权限过滤（r25）：ERP 管理员只见 ESS、ERP、HRM 占位与 SYS 入口，无权限的系统不渲染（点开 404 的入口不再出现）", async () => {
    // menu:hrm = 占位入口可见点；menu:sys = 更名后的系统管理入口可见点；menu:portal = ESS 全员点（S3 种子已授予）
    const erp = await mountShell(["menu:portal", "menu:erp", "menu:erp-purchase", "po:list", "menu:hrm", "menu:sys", "user:list"]);
    expect(erp.wrapper.findAll("a.route-btn").map((b) => b.text())).toEqual(["ESS员工自助", "ERP企业资源计划", "HRM人力资源", "SYS系统管理"]);
    erp.wrapper.unmount();

    const none = await mountShell([]); // 无任何菜单点：没有入口可显示
    expect(none.wrapper.findAll("a.route-btn")).toHaveLength(0);
    none.wrapper.unmount();
  });

  it("点击 ERP 入口 → 进入 /admin/erp（模块布局落地页）", async () => {
    const { wrapper, router } = await mountShell();
    await wrapper.findAll("a.route-btn")[1]!.trigger("click"); // 索引 0 = ESS（S4 起最前位），ERP 为索引 1
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/admin/erp");
    expect(wrapper.find(".module-layout").exists()).toBe(true);
    expect(wrapper.find(".module-layout__sidebar").exists()).toBe(true);
    wrapper.unmount();
  });
});
