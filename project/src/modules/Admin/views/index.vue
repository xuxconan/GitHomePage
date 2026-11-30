<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";

import ButtonLayout from "@/components/ButtonLayout/index.vue";

const route = useRoute();

// 父路由本身（/admin）显示子模块入口，命中子模块（ERP/MES/PLM/HRM）时渲染其页面
// （子模块页面 = 模块布局：左侧菜单侧边栏 + 右侧业务页，路由由菜单表驱动动态注册）
const isRoot = computed(() => route.name === "admin");

// 子模块入口按钮：点击进入模块布局（先重定向到该系统首个可见页面）
const routes = [
  {
    label: "ERP",
    desc: "企业资源计划",
    to: "/admin/erp",
  },
  {
    label: "MES",
    desc: "制造执行系统",
    to: "/admin/mes",
  },
  {
    label: "PLM",
    desc: "产品生命周期管理",
    to: "/admin/plm",
  },
  {
    label: "HRM",
    desc: "人力资源",
    to: "/admin/hrm",
  },
];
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
