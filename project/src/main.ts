import { createApp } from "vue";
import { createPinia } from "pinia";

import App from "./App.vue";
import router, { initRoutes } from "./router";
import { setRouter } from "./modules/Admin/router/registry";
import { createPermDirective } from "./directives";
import LoginController from "./modules/Admin/modules/Login/controller";
import { transportStub } from "./modules/Admin/stub";

// 全局基础样式
import "./styles/index.scss";

// 路网数据注入（d9 G4b）：应用启动即加载 public/gis/roads.json 喂给"模拟服务端"。
// 时序关键（2026-12-24 修复）：此前挂在 Admin 壳的 onMounted——但 demo 运货单在 auth.login 命令内
// 生成，早于跳转 /admin（壳未挂载、路网未注入）→ 全部直线兜底；W1 后 demo 生成即落盘，直线被固化。
// 启动即加载保证登录前路网就绪；失败仅告警（服务端直线×1.2 兜底，GIS 不阻断）。
fetch(`${import.meta.env.BASE_URL}gis/roads.json`)
  .then(async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    transportStub.setRoadNet((await res.json()) as Parameters<typeof transportStub.setRoadNet>[0]);
  })
  .catch((e) => console.warn("[admin] 路网加载失败，运货单路线回退直线兜底", e));

// PWA的service worker注册，说明 https://vite-pwa-org.netlify.sh/guide/auto-update.html
import { registerSW } from "virtual:pwa-register";

// 新 SW 接管控制权后自动重载一次页面（autoUpdate 模式的"两次刷新"终结方案）：
// 旧访客打开页面 → 后台下载新 SW（autoUpdate 自动 skipWaiting + clientsClaim）→ controllerchange →
// 自动 reload → 用户直接看到最新版，无需手动刷两次。防护：仅在页面本由旧 SW 控制时重载
//（首次注册无旧 controller，不触发）；swRefreshing 防重入（reload 前可能收到多次事件）。
let swRefreshing = false;
const hadController = Boolean(navigator.serviceWorker?.controller);
navigator.serviceWorker?.addEventListener("controllerchange", () => {
  if (swRefreshing || !hadController) return;
  swRefreshing = true;
  window.location.reload();
});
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
