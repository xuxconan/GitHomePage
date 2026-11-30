<script setup lang="ts">
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { RouteRecordName } from "vue-router";

import LoginController from "@/modules/Admin/modules/Login/controller";

const route = useRoute();
const router = useRouter();

interface Crumb {
  label: string;
  name: RouteRecordName;
}

// 面包屑：首页固定在首位，其后取路由匹配链（route.matched）的meta.label，无label的层级跳过
const crumbs = computed<Crumb[]>(() => {
  const items: Crumb[] = [{ label: "首页", name: "home" }];
  route.matched.forEach((record) => {
    const label = record.meta.label;
    if (!label || record.name === "home") return;
    items.push({ label, name: record.name });
  });
  return items;
});

// 返回上级：跳转面包屑的前一级（顶层页面无上级时回首页）
function goBack() {
  const target = crumbs.value[crumbs.value.length - 2] ?? crumbs.value[0];
  router.push({ name: target.name });
}

/** 登出（v1.2-r8）：服务端吊销 token + 清会话 + 移除动态路由，回登录页；登录页自身不显示 */
const showLogout = computed(() => route.path !== "/admin/login");

async function logout() {
  await LoginController.Inst.Logout();
  router.push("/admin/login");
}
</script>

<template>
  <nav class="navbar" aria-label="面包屑导航">
    <button class="navbar__back" type="button" aria-label="返回上一页" @click="goBack">←</button>
    <template v-for="(crumb, i) in crumbs" :key="String(crumb.name)">
      <span v-if="i > 0" class="navbar__separator" aria-hidden="true">›</span>
      <!-- 非当前项可点击跳转，当前项为纯文本 -->
      <RouterLink v-if="i < crumbs.length - 1" class="navbar__crumb" :to="{ name: crumb.name }">
        {{ crumb.label }}
      </RouterLink>
      <span v-else class="navbar__crumb navbar__crumb--current">{{ crumb.label }}</span>
    </template>
    <button v-if="showLogout" class="navbar__logout" type="button" @click="logout">登出</button>
  </nav>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
