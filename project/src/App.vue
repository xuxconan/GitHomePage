<script setup lang="ts">
import { computed, ref, watchEffect } from "vue";
import { useRoute, useRouter } from "vue-router";

import Loading from "@/components/Loading/index.vue";
import NavBar from "@/components/NavBar/index.vue";
import Toast from "@/modules/Admin/components/Toast/index.vue";

const route = useRoute();
const router = useRouter();

// 除封面(home)与登录页外的页面显示全局导航栏（面包屑）
const showNavBar = computed(() => route.name !== "home");

// 子系统整页主题（v1.2-r10）：theme class 挂 document.body，CSS 变量级联覆盖全局——
// 导航栏、页面背景、卡片、侧边栏整页随子系统换色；非子系统路由（首页/登录）无主题 class 回主界面绿
watchEffect(() => {
  const sysPath = route.meta.sysPath;
  const next = typeof sysPath === "string" && sysPath ? `theme-${sysPath}` : "";
  const existing = document.body.className.split(/\s+/).filter((c) => c.startsWith("theme-"));
  for (const cls of existing) document.body.classList.remove(cls);
  if (next) document.body.classList.add(next);
});

// 路由切换loading：静默超过1s或用户再次点击才显示，快速加载不闪显
const loadingRef = ref<InstanceType<typeof Loading>>();
router.beforeEach(() => loadingRef.value?.show());
router.afterEach(() => loadingRef.value?.hide());
// 导航出错（如chunk加载失败）不触发afterEach，兜底隐藏
router.onError(() => loadingRef.value?.hide());
</script>

<template>
  <NavBar v-if="showNavBar" />
  <RouterView />
  <Loading ref="loadingRef" />
  <Toast />
</template>
