// ModuleLayout 烟测（架构文档 v1.2-r9）：左侧侧边栏按系统过滤菜单（业务域分组/页面链接）、
// RouterView 渲染当前子页面；主题换肤 v1.2-r10 上移 body（App.vue），组件不再挂 theme class。
import { describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import LoginController from "@/modules/Admin/modules/Login/controller";
import ModuleLayout from "@/modules/Admin/components/ModuleLayout/index.vue";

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
  {
    name: "MES · 制造执行",
    permission: "menu:mes",
    children: [
      {
        name: "工单管理",
        permission: "menu:mes-workorder",
        children: [
          { name: "工单列表", permission: "wo:list", route: { path: "mes/workorder/list", name: "mes-workorder-list", component: "MES/modules/Workorder/views/List.vue" } },
        ],
      },
      {
        name: "设备管理",
        permission: "menu:mes-equipment",
        children: [
          { name: "设备状态", permission: "eq:list", route: { path: "mes/equipment/list", name: "mes-equipment-list", component: "MES/modules/Equipment/views/List.vue" } },
        ],
      },
    ],
  },
];

async function mountLayout(sysPath: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/admin/erp",
        component: ModuleLayout,
        meta: { sysPath },
        children: [
          { path: "purchase/list", name: "erp-purchase-list", component: { template: "<div>采购单列表页</div>" } },
          { path: "inventory/list", name: "erp-inventory-list", component: { template: "<div>库存页</div>" } },
        ],
      },
    ],
  });
  LoginController.Inst.Menus = MENUS; // 侧边栏数据来自 controller（客户端 MVC）
  await router.push(`/admin/${sysPath}/purchase/list`);
  await router.isReady();
  const wrapper = mount(ModuleLayout, {
    props: { sysPath },
    global: { plugins: [router] },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("ModuleLayout 模块布局（侧边栏）", () => {
  it("侧边栏按系统前缀过滤：只显示 ERP 的业务域与页面，不含 MES", async () => {
    const { wrapper } = await mountLayout("erp");
    const text = wrapper.find(".module-layout__sidebar").text();
    expect(text).toContain("采购管理");
    expect(text).toContain("库存管理");
    expect(text).not.toContain("工单管理"); // MES 的组不出现
    wrapper.unmount();
  });

  it("主题挂载不在组件（v1.2-r10 上移 body）：根元素无 theme class，系统标识仍在侧边栏", async () => {
    const { wrapper } = await mountLayout("erp");
    expect(wrapper.classes().some((c) => c.startsWith("theme-"))).toBe(false);
    expect(wrapper.find(".module-layout__sidebar").text()).toContain("ERP");
    wrapper.unmount();
  });

  it("RouterView 渲染当前子页面（采购单列表页）", async () => {
    const { wrapper } = await mountLayout("erp");
    expect(wrapper.text()).toContain("采购单列表页");
    wrapper.unmount();
  });

  it("MES 前缀：sidebar 切换为 MES 的菜单（工单管理）", async () => {
    const { wrapper } = await mountLayout("mes");
    expect(wrapper.find(".module-layout__sidebar").text()).toContain("工单管理");
    wrapper.unmount();
  });

  it("单页系统（d8：DTWIN/GIS 仅一个展示页）：不渲染侧边栏，内容区全幅（is-single）", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: "/admin/dtwin",
          component: ModuleLayout,
          meta: { sysPath: "dtwin" },
          children: [{ path: "screen", name: "dtwin-screen", component: { template: "<div>大屏页</div>" } }],
        },
      ],
    });
    LoginController.Inst.Menus = [
      {
        name: "DTWIN · 数字孪生",
        permission: "menu:dtwin",
        children: [
          {
            name: "数字孪生",
            permission: "menu:dtwin-screen",
            children: [
              { name: "数字孪生大屏", permission: "dtwin:view", route: { path: "dtwin/screen", name: "dtwin-screen", component: "DTWIN/modules/Screen/views/Screen.vue" } },
            ],
          },
        ],
      },
    ];
    await router.push("/admin/dtwin/screen");
    await router.isReady();
    const wrapper = mount(ModuleLayout, {
      props: { sysPath: "dtwin" },
      global: { plugins: [router] },
    });
    await flushPromises();
    expect(wrapper.find(".module-layout__sidebar").exists()).toBe(false);
    expect(wrapper.find(".module-layout__menu-btn").exists()).toBe(false); // 无侧边栏也无需菜单按钮
    expect(wrapper.classes()).toContain("is-single");
    expect(wrapper.text()).toContain("大屏页"); // RouterView 正常渲染
    wrapper.unmount();
  });

  // 移动档抽屉（2026-12-30）：按钮/遮罩 DOM 逻辑；CSS 断点显隐（桌面档 display:none）不在 jsdom 断言范围
  it("移动档抽屉：点汉堡开抽屉（侧边栏 is-open + 遮罩出现），点遮罩收起", async () => {
    const { wrapper } = await mountLayout("erp");
    expect(wrapper.find(".module-layout__menu-btn").exists()).toBe(true);
    expect(wrapper.find(".module-layout__mask").exists()).toBe(false); // 初始收起
    await wrapper.find(".module-layout__menu-btn").trigger("click");
    expect(wrapper.find(".module-layout__mask").exists()).toBe(true);
    expect(wrapper.find(".module-layout__sidebar").classes()).toContain("is-open");
    await wrapper.find(".module-layout__mask").trigger("click");
    expect(wrapper.find(".module-layout__mask").exists()).toBe(false);
    expect(wrapper.find(".module-layout__sidebar").classes()).not.toContain("is-open");
    wrapper.unmount();
  });

  it("移动档抽屉：路由跳转（选中菜单项）后自动收起，遮罩不残留", async () => {
    const { wrapper, router } = await mountLayout("erp");
    await wrapper.find(".module-layout__menu-btn").trigger("click");
    expect(wrapper.find(".module-layout__mask").exists()).toBe(true);
    await router.push("/admin/erp/inventory/list");
    await flushPromises();
    expect(wrapper.find(".module-layout__mask").exists()).toBe(false);
    expect(wrapper.find(".module-layout__sidebar").classes()).not.toContain("is-open");
    wrapper.unmount();
  });
});
