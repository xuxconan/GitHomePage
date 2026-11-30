<script setup lang="ts">
// ModuleLayout —— 子模块布局（架构文档 v1.2-r9）：左侧菜单侧边栏（数据 = LoginController.Menus
// 按系统前缀过滤的业务域/页面分组）+ 右侧 RouterView 业务页；根元素挂子系统主题 class（theme-erp 等）。
// 纯展示组件：菜单数据来自客户端 MVC（LoginController），本组件不做业务判断。
import { computed } from "vue";
import { useRoute } from "vue-router";

import LoginController from "../../modules/Login/controller";

interface SidebarGroup {
  name: string;
  children: { name: string; path: string }[];
}

const props = defineProps<{ sysPath?: string }>();
const route = useRoute();
// sysPath：优先显式 prop（直挂场景），否则取路由 meta（registry 注册时写入，v1.2-r9）
const sysPath = computed(() => props.sysPath ?? (route.meta.sysPath as string) ?? "");
const themeClass = computed(() => `theme-${sysPath.value}`);
const sysLabel = computed(() => sysPath.value.toUpperCase());

const groups = computed<SidebarGroup[]>(() => {
  const out: SidebarGroup[] = [];
  for (const sys of LoginController.Inst.Menus ?? []) {
    for (const domain of sys.children ?? []) {
      const pages = (domain.children ?? [])
        .filter((p) => p.route && p.route.path.split("/")[0] === sysPath.value)
        .map((p) => ({ name: p.name, path: `/admin/${p.route!.path}` }));
      if (pages.length > 0) out.push({ name: domain.name, children: pages });
    }
  }
  return out;
});

const isActive = (path: string): boolean => route.path === path;
</script>

<template>
  <div class="module-layout" :class="themeClass">
    <aside class="module-layout__sidebar">
      <p class="module-layout__sys">{{ sysLabel }}</p>
      <section v-for="group in groups" :key="group.name" class="module-layout__group">
        <p class="module-layout__group-name">{{ group.name }}</p>
        <RouterLink
          v-for="page in group.children"
          :key="page.path"
          class="module-layout__link"
          :class="{ 'is-active': isActive(page.path) }"
          :to="page.path"
        >
          {{ page.name }}
        </RouterLink>
      </section>
    </aside>
    <div class="module-layout__content">
      <RouterView />
    </div>
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
