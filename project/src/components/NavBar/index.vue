<script setup lang="ts">
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { RouteRecordName } from "vue-router";

import LoginController from "@/modules/Admin/modules/Login/controller";
import { PUBLIC_PATHS } from "@/modules/Admin/router";

const route = useRoute();
const router = useRouter();

interface Crumb {
  label: string;
  name: RouteRecordName;
  path: string;
  /** 是否是页面（v1.2-r10）：非页面层级（子系统布局等框架节点）不可导航 */
  isPage: boolean;
}

// 面包屑：首页固定在首位，其后取路由匹配链（route.matched）的meta.label，无label的层级跳过
const crumbs = computed<Crumb[]>(() => {
  const items: Crumb[] = [{ label: "首页", name: "home", path: "/", isPage: true }];
  route.matched.forEach((record) => {
    const label = record.meta.label;
    if (!label || record.name === "home") return;
    items.push({ label, name: record.name, path: record.path, isPage: record.meta.isPage === true });
  });
  return items;
});

/** 层级当前是否可作为返回/跳转落点（v1.2-r11）：是页面 && 当前会话状态下可达
 *  （免权限公共页 || 已登录）——未登录时管理后台不可达（守卫会弹回登录页），
 *  登录页返回跳过它落首页；已登录则仍可返回管理后台。面包屑非可达层级同步降级纯文本。 */
function isReachable(crumb: Crumb): boolean {
  return crumb.isPage && (PUBLIC_PATHS.includes(crumb.path) || LoginController.Inst.HasSession());
}

// 返回上级（v1.2-r10/r11）：沿面包屑向上找最近的"可达页面"——跳过非页面框架层级
// （如子系统布局路由：其 redirect 落到首个页面会吞掉返回语义）与不可达页面
function goBack() {
  for (let i = crumbs.value.length - 2; i >= 0; i -= 1) {
    const crumb = crumbs.value[i]!;
    if (isReachable(crumb)) {
      router.push({ name: crumb.name });
      return;
    }
  }
  router.push({ name: "home" });
}

/** 登出（v1.2-r8）：服务端吊销 token + 清会话 + 移除动态路由，回登录页；登录页与未登录（首页等公共页）不显示 */
const showLogout = computed(() => route.path !== "/admin/login" && LoginController.Inst.HasSession());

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
      <!-- 可达页面层级可点击跳转；非页面/不可达层级与当前项为纯文本（v1.2-r10/r11） -->
      <RouterLink
        v-if="i < crumbs.length - 1 && isReachable(crumb)"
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
