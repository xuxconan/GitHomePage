// NavBar（面包屑 + 向上/后退双按钮）：面包屑按路由匹配链 meta.label 渲染，可达页面层级可点击；
// 向上（v1.2-r10/r11 沿革）沿面包屑向上跳过非页面框架层级（isPage）与不可达页面
// （可达 = isPage &&（公共页 || 已登录）——未登录时登录页向上跳过管理后台落首页）；
// 后退（2026-12-31 与向上分离）走浏览器历史回退。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import App from "@/App.vue";
import NavBar from "@/components/NavBar/index.vue";
import LoginController from "@/modules/Admin/modules/Login/controller";
import NotifController from "@/modules/Admin/modules/ESS/modules/Notif/controller";

import type { Notification } from "@/modules/Admin/modules/Server/core";

beforeEach(() => {
  // S5 铃铛随 NavBar 挂载即拉通知：全文件默认 mock 成功（铃铛专项 describe 内再覆写数据）
  vi.mocked(notifApis.QueryNotifications).mockResolvedValue({ code: 0, data: [] });
});

// S5 铃铛轮询依赖通知查询——apis 层整体 mock（stub 传输层带随机延迟，组件挂载测试不依赖真实时序）
vi.mock("@/modules/Admin/modules/ESS/modules/Notif/apis", () => ({
  QueryNotifications: vi.fn(),
  MarkNotificationRead: vi.fn(),
  MarkAllNotificationsRead: vi.fn(),
}));
import * as notifApis from "@/modules/Admin/modules/ESS/modules/Notif/apis";

const MOCK_NOTIFICATIONS: Notification[] = [
  { id: "NT-0001", recipientId: "U-001", kind: "state", title: "通知一", refId: "MO-0001", refType: "mo", createdAt: 1, read: false },
  { id: "NT-0002", recipientId: "U-001", kind: "audit", title: "通知二", refId: "PO-0001", refType: "po", createdAt: 2, read: false },
  { id: "NT-0003", recipientId: "U-001", kind: "audit", title: "通知三", refId: "SO-0001", refType: "so", createdAt: 3, read: true },
];

afterEach(() => {
  vi.useRealTimers(); // 铃铛轮询用例 fake timers 兜底还原
  NotifController.Inst.Reset();
  vi.restoreAllMocks();
});

/** 会话状态是返回可达性的决定因素（HasSession 读 storage，spec 用 spy 控制） */
function mockSession(loggedIn: boolean): void {
  vi.spyOn(LoginController.Inst, "HasSession").mockReturnValue(loggedIn);
}

/** 用户昵称（决议 23）：NavBar 读 Login model 的响应式 DisplayName——直接设置（响应式，切换账号即更新） */
function mockUser(displayName: string): void {
  LoginController.Inst.DisplayName = displayName;
}

// 构建带 meta.label/isPage 的嵌套路由环境：home/admin/erp 均为页面，sys 布局是框架层级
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
            path: "login",
            name: "login",
            component: { template: "<div>login</div>" },
            meta: { label: "登录" },
          },
          {
            path: "password",
            name: "password",
            component: { template: "<div>password</div>" },
            meta: { label: "修改密码", isPage: true },
          },
          {
            path: "ess/notif/center",
            name: "ess-notif-center",
            component: { template: "<div>notif</div>" },
            meta: { label: "通知中心", isPage: true },
          },
          {
            path: "sys",
            name: "layout-sys",
            component: { template: "<router-view />" },
            meta: { label: "SYS", isPage: false, sysPath: "sys" },
            children: [
              {
                path: "account/list",
                name: "sys-account-list",
                component: { template: "<div>account</div>" },
                meta: { label: "账户列表", isPage: true },
              },
            ],
          },
        ],
      },
    ],
  });
}

describe("NavBar（已登录）", () => {
  it("按路由匹配链渲染面包屑，当前项为纯文本", async () => {
    mockSession(true);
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

  it("点击向上按钮跳转面包屑上一级", async () => {
    mockSession(true);
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    const backBtn = wrapper.find(".navbar__up");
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

  it("点击后退按钮（←）走浏览器历史回退（2026-12-31 与向上分离）", async () => {
    mockSession(true);
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    // 历史里有上一条（/admin/erp）时，从 /admin/password 后退应回到它（而非面包屑层级）
    await router.push("/admin/password");
    await flushPromises();
    await wrapper.find(".navbar__back").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/admin/erp");
  });

  it("向上跳过非页面框架层级（v1.2-r10）：业务页向上落到管理后台而非布局路由", async () => {
    mockSession(true);
    const router = await createTestRouter();
    await router.push("/admin/sys/account/list");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    // SYS 布局层级（非页面）仍展示但不可点击
    expect(wrapper.text()).toContain("SYS");
    const linkTexts = wrapper.findAll("a").map((a) => a.text());
    expect(linkTexts).not.toContain("SYS");
    // 返回：最近的 isPage 是管理后台（布局路由 redirect 会吞返回语义，必须跳过）
    await wrapper.find(".navbar__up").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("admin");
  });

  it("用户区（决议 23）：昵称按钮显示 displayName，下拉含修改密码/登出，点击页面其它位置关闭", async () => {
    mockSession(true);
    mockUser("超级管理员");
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    // teleport stub：菜单 Teleport 到 body（fixed 定位防 navbar overflow 裁剪），stub 内联渲染以便 wrapper 断言
    const wrapper = mount(NavBar, { global: { plugins: [router], stubs: { teleport: true } } });
    expect(wrapper.find(".navbar__user-name").text()).toBe("超级管理员");
    expect(wrapper.text()).not.toContain("登出"); // 下拉收起时不出现菜单项
    expect(wrapper.find(".navbar__user-menu").exists()).toBe(false);

    await wrapper.find(".navbar__user-name").trigger("click");
    expect(wrapper.findAll(".navbar__user-item").map((b) => b.text())).toEqual(["修改密码", "登出"]);

    await document.body.click();
    expect(wrapper.find(".navbar__user-menu").exists()).toBe(false);
    wrapper.unmount();
  });

  it("切换账号昵称即时更新（用户报）：DisplayName 变化 → 昵称按钮响应式重渲染，不残留上户显示名", async () => {
    mockSession(true);
    mockUser("超级管理员");
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router], stubs: { teleport: true } } });
    expect(wrapper.find(".navbar__user-name").text()).toBe("超级管理员");

    mockUser("吴九"); // 切换到 wujiu（DisplayName 响应式变化）
    await flushPromises();
    expect(wrapper.find(".navbar__user-name").text()).toBe("吴九");
    wrapper.unmount();
  });

  it("下拉动作（决议 23）：修改密码 → 跳转 /admin/password；登出 → 走 Logout 编排回登录页", async () => {
    mockSession(true);
    mockUser("超级管理员");
    const logoutSpy = vi.spyOn(LoginController.Inst, "Logout").mockResolvedValue(undefined as never);
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router], stubs: { teleport: true } } });

    await wrapper.find(".navbar__user-name").trigger("click");
    await wrapper.findAll(".navbar__user-item").find((b) => b.text() === "修改密码")!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/admin/password");

    await wrapper.find(".navbar__user-name").trigger("click");
    await wrapper.findAll(".navbar__user-item").find((b) => b.text() === "登出")!.trigger("click");
    await flushPromises();
    expect(logoutSpy).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.path).toBe("/admin/login");
    wrapper.unmount();
  });
});

describe("NavBar（未登录，v1.2-r11 可达性）", () => {
  it("登录页点向上 → 跳过不可达的管理后台落首页（修返回原地打转 bug）", async () => {
    mockSession(false);
    const router = await createTestRouter();
    await router.push("/admin/login");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    await wrapper.find(".navbar__up").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("home");
    wrapper.unmount();
  });

  it("未登录业务页点向上 → 落首页；管理后台面包屑降级纯文本不可点", async () => {
    mockSession(false);
    const router = await createTestRouter();
    await router.push("/admin/sys/account/list");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    const linkTexts = wrapper.findAll("a").map((a) => a.text());
    expect(linkTexts).toEqual(["首页"]); // 管理后台需登录不可达，不渲染为链接
    await wrapper.find(".navbar__up").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("home");
    wrapper.unmount();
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

// ── B6.3：子系统整页换肤（v1.2-r10）──
// App 的 watchEffect 把 route.meta.sysPath 映射为 body 上的 theme-{sysPath} class（CSS 变量级联覆盖）：
// 挂载即按当前路由挂主题；子系统间切换旧主题清除、新主题挂载；非子系统路由（登录页/首页）全清回落主界面绿。
describe("App 子系统换肤（B6.3）", () => {
  async function createThemeRouter() {
    return createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", name: "home", component: { template: "<div>home</div>" } },
        { path: "/admin/login", name: "login", component: { template: "<div>login</div>" } },
        { path: "/admin/erp", name: "erp", component: { template: "<div>erp</div>" }, meta: { sysPath: "erp" } },
        { path: "/admin/mes", name: "mes", component: { template: "<div>mes</div>" }, meta: { sysPath: "mes" } },
      ],
    });
  }

  /** body 上当前挂着的主题 class（与 App.watchEffect 同一提取逻辑） */
  const themeClasses = (): string[] =>
    document.body.className.split(/\s+/).filter((c) => c.startsWith("theme-"));

  beforeEach(() => {
    document.body.className = ""; // 防其它用例残留主题 class
  });

  afterEach(() => {
    document.body.className = "";
  });

  it("挂载即按当前路由挂 theme-{sysPath}；子系统间切换旧主题清除、新主题挂载（不叠加）", async () => {
    const router = await createThemeRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] } });
    expect(themeClasses()).toEqual(["theme-erp"]);

    await router.push("/admin/mes");
    await flushPromises();
    expect(themeClasses()).toEqual(["theme-mes"]); // theme-erp 已清，仅剩新主题
    wrapper.unmount();
    expect(themeClasses()).toEqual(["theme-mes"]); // 主题挂 body 不随组件卸载残留清除（由下次导航收敛）
  });

  it("导航至非子系统路由（登录页）→ theme class 全部清除（回落主界面绿），再回子系统重新挂载", async () => {
    const router = await createThemeRouter();
    await router.push("/admin/mes");
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] } });
    expect(themeClasses()).toEqual(["theme-mes"]);

    await router.push("/admin/login");
    await flushPromises();
    expect(themeClasses()).toEqual([]);

    await router.push("/admin/erp");
    await flushPromises();
    expect(themeClasses()).toEqual(["theme-erp"]);
    wrapper.unmount();
  });
});

describe("NavBar 通知铃铛（S5）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(notifApis.QueryNotifications).mockResolvedValue({ code: 0, data: MOCK_NOTIFICATIONS });
    NotifController.Inst.Reset();
    LoginController.Inst.Permissions = ["*"];
  });

  it("会话 + notif:view 权限：铃铛渲染并挂载即拉取一次；未读徽标 = 2", async () => {
    mockSession(true);
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    await flushPromises();
    expect(vi.mocked(notifApis.QueryNotifications)).toHaveBeenCalled(); // 挂载即拉
    const badge = wrapper.find(".navbar__bell-badge");
    expect(badge.text()).toBe("2"); // 3 条中 2 条未读
    expect(wrapper.find(".navbar__bell").attributes("aria-label")).toBe("通知中心");
    wrapper.unmount();
  });

  it("点击铃铛 → 跳通知中心 /admin/ess/notif/center", async () => {
    mockSession(true);
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find(".navbar__bell").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/admin/ess/notif/center");
    wrapper.unmount();
  });

  it("无 notif:view 权限：铃铛不渲染（会话有效也不出）", async () => {
    mockSession(true);
    LoginController.Inst.Permissions = ["workbench:view"];
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.find(".navbar__bell").exists()).toBe(false);
    wrapper.unmount();
  });

  it("30s 轮询：推进时钟触发静默重查；路由切换同样触发（通知中心页路径豁免防双拉）", async () => {
    vi.useFakeTimers();
    mockSession(true);
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    await flushPromises();
    const callsAtMount = vi.mocked(notifApis.QueryNotifications).mock.calls.length;
    expect(callsAtMount).toBeGreaterThan(0);

    vi.advanceTimersByTime(30_000); // 一拍
    expect(vi.mocked(notifApis.QueryNotifications).mock.calls.length).toBe(callsAtMount + 1);

    await router.push("/admin/password"); // 路由切换 → 刷新（非通知中心路径）
    await flushPromises();
    expect(vi.mocked(notifApis.QueryNotifications).mock.calls.length).toBe(callsAtMount + 2);

    await router.push("/admin/ess/notif/center"); // 通知中心页 → 豁免（页面自身装载查询）
    await flushPromises();
    expect(vi.mocked(notifApis.QueryNotifications).mock.calls.length).toBe(callsAtMount + 2);
    wrapper.unmount();
  });

  it("登出后：badge 随快照清空消失，轮询停表", async () => {
    vi.useFakeTimers();
    mockSession(true);
    const router = await createTestRouter();
    await router.push("/admin/erp");
    await router.isReady();
    const wrapper = mount(NavBar, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.find(".navbar__bell-badge").exists()).toBe(true);

    mockSession(false);
    NotifController.Inst.Reset(); // ResetAll 链语义：登出清快照
    await flushPromises();
    expect(wrapper.find(".navbar__bell-badge").exists()).toBe(false);
    const calls = vi.mocked(notifApis.QueryNotifications).mock.calls.length;
    vi.advanceTimersByTime(120_000); // 4 拍无会话：不再拉取
    expect(vi.mocked(notifApis.QueryNotifications).mock.calls.length).toBe(calls);
    wrapper.unmount();
  });
});
