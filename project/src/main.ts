import { createApp } from "vue";
import { createPinia } from "pinia";

import App from "./App.vue";
import router, { initRoutes } from "./router";
import { setRouter } from "./modules/Admin/router/registry";
import { createPermDirective } from "./directives";
import LoginController from "./modules/Admin/modules/Login/controller";

// 全局基础样式
import "./styles/index.scss";

// PWA的service worker注册，说明 https://vite-pwa-org.netlify.sh/guide/auto-update.html
import { registerSW } from "virtual:pwa-register";
registerSW({ immediate: true });

// 模块路由初始化失败时上报错误但仍挂载（静态路由+404兜底仍可用）
initRoutes()
  .catch((err) => console.error("模块路由初始化失败", err))
  .finally(() => {
    setRouter(router); // 注入动态路由注册表（菜单驱动 addRoute/removeRoute，v1.2-r8）
    // 会话失效出口拦截（A10）：transportStub 收到 1001 已清凭证并广播 → 统一回登录页。
    // duplicated 导航无害；登录页发起的登录失败是 8001 不经此路径，无循环风险。
    window.addEventListener("stub:unauthorized", () => {
      void router.push("/admin/login");
    });
    createApp(App)
      .use(createPinia())
      .use(router)
      .directive("perm", createPermDirective((permission) => {
        const permissions = LoginController.Inst.Permissions ?? [];
        return permissions.includes("*") || permissions.includes(permission);
      })) // v-perm 权限显隐（v1.2-r12；服务端命令校验是最终防线）
      .mount("#app");
  });
