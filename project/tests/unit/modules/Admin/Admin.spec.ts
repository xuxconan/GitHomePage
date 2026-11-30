// Admin 壳页（/admin）受控行为：入口按钮（ERP/MES/PLM/HRM）渲染与跳转。
// 点击进入模块布局（左侧菜单侧边栏），落地重定向到该系统首个可见页面（registry 动态注册）。
import { describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Admin from "@/modules/Admin/views/index.vue";
import ModuleLayout from "@/modules/Admin/components/ModuleLayout/index.vue";

async function mountShell() {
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
  const wrapper = mount(Admin, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

describe("Admin 壳页（子模块入口）", () => {
  it("渲染四个子模块入口按钮（label + desc）", async () => {
    const { wrapper } = await mountShell();
    const buttons = wrapper.findAll("a.route-btn");
    expect(buttons.map((b) => b.text())).toEqual(["ERP企业资源计划", "MES制造执行系统", "PLM产品生命周期管理", "HRM人力资源"]);
    wrapper.unmount();
  });

  it("点击 ERP 入口 → 进入 /admin/erp（模块布局落地页）", async () => {
    const { wrapper, router } = await mountShell();
    await wrapper.findAll("a.route-btn")[0]!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/admin/erp");
    expect(wrapper.find(".module-layout").exists()).toBe(true);
    expect(wrapper.find(".module-layout__sidebar").exists()).toBe(true);
    wrapper.unmount();
  });
});
