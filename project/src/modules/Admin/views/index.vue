<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";

import ButtonLayout from "@/components/ButtonLayout/index.vue";
import LoginController from "../modules/Login/controller";

const route = useRoute();

// 路网数据注入已上移至 main.ts 应用启动（2026-12-24 修复）：demo 运货单在 auth.login 内生成、
// 早于本壳挂载——壳内加载会使登录生成的运货单全部直线兜底（W1 落盘后还被固化）。


// 父路由本身（/admin）显示子模块入口，命中子模块（ERP/MES/PLM/HRM）时渲染其页面
// （子模块页面 = 模块布局：左侧菜单侧边栏 + 右侧业务页，路由由菜单表驱动动态注册）
const isRoot = computed(() => route.name === "admin");

// 子模块入口（r25/D40 配套）：按会话权限过滤——持有该系统的菜单点才显示入口，
// ERP 管理员不再看到点开 404 的 MES/PLM 入口；超管经通配全部可见
const ALL_ENTRIES = [
  { label: "ERP", desc: "企业资源计划", to: "/admin/erp", permission: "menu:erp" },
  { label: "MES", desc: "制造执行系统", to: "/admin/mes", permission: "menu:mes" },
  { label: "PLM", desc: "产品生命周期管理", to: "/admin/plm", permission: "menu:plm" },
  { label: "HRM", desc: "人力资源", to: "/admin/hrm", permission: "menu:hrm" },
  // d8(2026-12-13):能力展示大屏——全员可见(seed 角色已各持两系统子树)
  { label: "DTWIN", desc: "数字孪生", to: "/admin/dtwin", permission: "menu:dtwin" },
  { label: "GIS", desc: "物流展示", to: "/admin/gis", permission: "menu:gis" },
];

const routes = computed(() => {
  const permissions = LoginController.Inst.Permissions;
  return ALL_ENTRIES.filter((e) => permissions.includes("*") || permissions.includes(e.permission));
});
</script>

<template>
  <main class="admin">
    <ButtonLayout v-if="isRoot" :routes="routes" aria-label="子模块入口" />
    <RouterView v-else class="admin__content" />
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
