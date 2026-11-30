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
  /** 是否是页面（v1.2-r10）：非页面层级（子系统布局等框架节点）不可导航 */
  isPage: boolean;
}

// 面包屑：首页固定在首位，其后取路由匹配链（route.matched）的meta.label，无label的层级跳过
const crumbs = computed<Crumb[]>(() => {
  const items: Crumb[] = [{ label: "首页", name: "home", isPage: true }];
  route.matched.forEach((record) => {
    const label = record.meta.label;
    if (!label || record.name === "home") return;
    items.push({ label, name: record.name, isPage: record.meta.isPage === true });
  });
  return items;
});

// 返回上级（v1.2-r10）：沿面包屑向上找最近的页面（isPage 标记）——跳过非页面的框架层级
// （如子系统布局路由：其 redirect 落到首个页面会吞掉返回语义），直到找到页面为止
function goBack() {
  for (let i = crumbs.value.length - 2; i >= 0; i -= 1) {
    const crumb = crumbs.value[i]!;
    if (crumb.isPage) {
      router.push({ name: crumb.name });
      return;
    }
  }
  router.push({ name: "home" });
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
      <!-- 页面层级可点击跳转；非页面层级与当前项为纯文本（v1.2-r10） -->
      <RouterLink
        v-if="i < crumbs.length - 1 && crumb.isPage"
        class="navbar__crumb"
        :to="{ name: crumb.name }"
      >
        {{ crumb.label }}
      </RouterLink>
      <span
        v-else
        class="navbar__crumb"
        :class="{ 'navbar__crumb--current': i === crumbs.length - 1 }"
      >
        {{ crumb.label }}
      </span>
    </template>
    <button v-if="showLogout" class="navbar__logout" type="button" @click="logout">登出</button>
  </nav>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
