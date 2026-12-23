<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useRoute } from "vue-router";

import ButtonLayout from "@/components/ButtonLayout/index.vue";
import LoginController from "../modules/Login/controller";
import { transportStub } from "../stub";

const route = useRoute();

// 路网数据注入（d9 G4b）：进入 Admin 即加载 public/gis/roads.json 喂给"模拟服务端"，
// 此后 po.audit 生成的运货单路线走公路网最短路；失败仅告警（服务端直线×1.2 兜底，GIS 不阻断）。
onMounted(async () => {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}gis/roads.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    transportStub.setRoadNet((await res.json()) as Parameters<typeof transportStub.setRoadNet>[0]);
  } catch (e) {
    console.warn("[admin] 路网加载失败，运货单路线回退直线兜底", e);
  }
});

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
