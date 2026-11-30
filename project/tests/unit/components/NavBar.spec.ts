// NavBar（面包屑 + 返回）：面包屑按路由匹配链 meta.label 渲染，页面层级可点击；
// 返回（v1.2-r10）沿面包屑向上跳过非页面框架层级（isPage 标记），直到最近的页面为止。
import { describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import App from "@/App.vue";
import NavBar from "@/components/NavBar/index.vue";

// 构建带 meta.label/isPage 的嵌套路由环境：home/admin/erp 均为页面，hrm 布局是框架层级
async function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/",
        name: "home",
        component: { template: "<div>home</div>" },
        meta: { label: "首页", isPage: true },
      },
      {
        path: "/admin",
        name: "admin",
        component: { template: "<div>admin</div>" },
        meta: { label: "管理后台", isPage: true },
        children: [
          {
            path: "erp",
            name: "erp",
            component: { template: "<div>erp</div>" },
            meta: { label: "ERP", isPage: true },
          },
          {
            path: "hrm",
            name: "layout-hrm",
            component: { template: "<router-view />" },
            meta: { label: "HRM", isPage: false, sysPath: "hrm" },
            children: [
              {
                path: "staff/list",
                name: "hrm-staff-list",
                component: { template: "<div>staff</div>" },
                meta: { label: "员工列表", isPage: true },
              },
            ],
          },
        ],
      },
    ],
  });
}

describe("NavBar", () => {
  it("按路由匹配链渲染面包屑，当前项为纯文本", async () => {
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    expect(wrapper.text()).toContain("首页");
    expect(wrapper.text()).toContain("管理后台");
    expect(wrapper.text()).toContain("ERP");
    // 首页与管理后台是页面层级（可点击链接），当前项ERP不是
    expect(wrapper.findAll("a")).toHaveLength(2);
  });

  it("点击返回按钮跳转面包屑上一级", async () => {
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    const backBtn = wrapper.find(".navbar__back");
    expect(backBtn.exists()).toBe(true);
    // /admin/erp的上一级是/admin（而非浏览器历史后退）
    await backBtn.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/admin");
    // /admin的上一级是首页
    await backBtn.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/");
  });

  it("返回跳过非页面框架层级（v1.2-r10）：业务页返回落到管理后台而非布局路由", async () => {
    const router = await createTestRouter();
    await router.push("/admin/hrm/staff/list");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    // HRM 布局层级（非页面）仍展示但不可点击
    expect(wrapper.text()).toContain("HRM");
    const linkTexts = wrapper.findAll("a").map((a) => a.text());
    expect(linkTexts).not.toContain("HRM");
    // 返回：最近的 isPage 是管理后台（布局路由 redirect 会吞返回语义，必须跳过）
    await wrapper.find(".navbar__back").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("admin");
  });
});

describe("App", () => {
  it("home页不显示导航栏，其余页面显示", async () => {
    const router = await createTestRouter();
    await router.push("/");
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] } });
    expect(wrapper.findComponent(NavBar).exists()).toBe(false);

    await router.push("/admin/erp");
    await flushPromises();
    expect(wrapper.findComponent(NavBar).exists()).toBe(true);
  });
});
