<script setup lang="ts">
import { computed, onMounted, onUnmounted } from "vue";
import { useRoute } from "vue-router";

import ButtonLayout from "@/components/ButtonLayout/index.vue";
import LoginController from "../modules/Login/controller";
import { startLeaveSync, stopLeaveSync } from "../modules/ESS/modules/Leave/sync"; // D11：请假在岗状态同步调度

const route = useRoute();

// 路网数据注入已上移至 main.ts 应用启动（2026-12-24 修复）：demo 运货单在 auth.login 内生成、
// 早于本壳挂载——壳内加载会使登录生成的运货单全部直线兜底（W1 落盘后还被固化）。

// D11：进入 Admin 系统时同步员工请假在岗状态（on_duty↔leave）并按 nextBoundaryAt 排定时器；
// 未登录（停在登录页）不发请求（登录成功后由 LoginController 触发）；离开壳/登出/会话失效由 stop 清理。
onMounted(() => {
  if (LoginController.Inst.HasSession()) void startLeaveSync();
});
onUnmounted(() => {
  stopLeaveSync();
});


// 父路由本身（/admin）显示子模块入口，命中子模块时渲染其页面
// （子模块页面 = 模块布局：左侧菜单侧边栏 + 右侧业务页，路由由菜单表驱动动态注册）
const isRoot = computed(() => route.name === "admin");

// 独立卡片页（登录页）不参与业务页的 content 拉伸：admin__content 的 flex:1 会把登录
// 卡片根元素拉满整页高度留出大段空白——登录卡片需自适应高度并在页面居中（2026-12-30 用户报）
const isStandalone = computed(() => route.name === "login");

// 子模块入口（r25/D40 配套）：按会话权限过滤——持有该系统的菜单点才显示入口，
// ERP 管理员不再看到点开 404 的 MES/PLM 入口；超管经通配全部可见。
// S0（2026-12-24）用户裁决：HRM 的账户/角色/权限管理本质是系统管理——整系统更名 SYS 并移至末位；
// 原位置留占位 HRM（单页静态"规划中"，可见群体与更名前一致）。入口顺序即本数组顺序。
// S4（2026-12-25）用户裁决：ESS 员工自助（个人工作台 + 消息通知）插最前位——全员可见（S3 种子已授予）。
const ALL_ENTRIES = [
  { label: "ESS", desc: "员工自助", to: "/admin/ess", permission: "menu:portal" },
  { label: "ERP", desc: "企业资源计划", to: "/admin/erp", permission: "menu:erp" },
  { label: "MES", desc: "制造执行系统", to: "/admin/mes", permission: "menu:mes" },
  { label: "PLM", desc: "产品生命周期管理", to: "/admin/plm", permission: "menu:plm" },
  // 占位入口：真 HR 系统规划中——单页静态占位（详见权限目录 HRM 占位段注释）
  { label: "HRM", desc: "人力资源", to: "/admin/hrm", permission: "menu:hrm" },
  // d8(2026-12-13):能力展示大屏——全员可见(seed 角色已各持两系统子树)
  { label: "DTWIN", desc: "数字孪生", to: "/admin/dtwin", permission: "menu:dtwin" },
  { label: "GIS", desc: "物流展示", to: "/admin/gis", permission: "menu:gis" },
  // S0 更名移位：原 HRM（账户/角色/权限管理）→ SYS 系统管理，移至末位；S1 起操作日志/交易监控将作为 SYS 新域加入
  { label: "SYS", desc: "系统管理", to: "/admin/sys", permission: "menu:sys" },
];

const routes = computed(() => {
  const permissions = LoginController.Inst.Permissions;
  return ALL_ENTRIES.filter((e) => permissions.includes("*") || permissions.includes(e.permission));
});
</script>

<template>
  <main class="admin">
    <ButtonLayout v-if="isRoot" :routes="routes" aria-label="子模块入口" />
    <RouterView v-else :class="{ 'admin__content': !isStandalone }" />
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
