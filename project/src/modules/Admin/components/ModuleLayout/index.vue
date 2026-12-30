<script setup lang="ts">
// ModuleLayout —— 子模块布局（架构文档 v1.2-r9）：左侧菜单侧边栏（数据 = LoginController.Menus
// 按系统前缀过滤的业务域/页面分组）+ 右侧 RouterView 业务页。
// 主题换肤不在本组件（v1.2-r10 上移 body 整页级联），本组件只做布局与菜单展示。
// 纯展示组件：菜单数据来自客户端 MVC（LoginController），本组件不做业务判断。
// 单页系统（d8，2026-12-16）：该系统可见页面仅一个时侧边栏无意义——DTWIN/GIS 等展示型系统
// 不渲染侧边栏且内容区去内边距全幅展示（通用规则按页面数判定，非按系统名硬编码）。
// 移动档抽屉（2026-12-30 窄屏适配）：≤768px 侧边栏 off-canvas（分档样式 index@max_width_768.scss），
// 汉堡按钮开启、遮罩/路由跳转收起。开关是纯 UI 态：按钮/遮罩显隐由 CSS 断点控制（桌面档
// display:none，DOM 常驻）——不用 matchMedia，jsdom 直接可测；桌面档按钮不可点，menuOpen 恒 false。
import { computed, ref, watch } from "vue";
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

/** 该系统可见页面总数：≤1 时为单页系统（无侧边栏、内容全幅） */
const totalPages = computed(() => groups.value.reduce((sum, g) => sum + g.children.length, 0));

const isActive = (path: string): boolean => route.path === path;

// 移动档抽屉开关：路由跳转（选中菜单项 / 面包屑返回）后自动收起，避免遮罩残留
const menuOpen = ref(false);
watch(() => route.path, () => {
  menuOpen.value = false;
});
</script>

<template>
  <div class="module-layout" :class="{ 'is-single': totalPages <= 1 }">
    <aside v-if="totalPages > 1" class="module-layout__sidebar" :class="{ 'is-open': menuOpen }">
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
    <!-- 移动档遮罩（样式在分档文件启用）：点击空白收起抽屉 -->
    <div v-if="menuOpen" class="module-layout__mask" aria-hidden="true" @click="menuOpen = false" />
    <div class="module-layout__content">
      <button
        v-if="totalPages > 1"
        class="module-layout__menu-btn"
        type="button"
        :aria-expanded="menuOpen"
        @click="menuOpen = !menuOpen"
      >
        ☰ 菜单
      </button>
      <RouterView />
    </div>
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
@import url("./styles/index@max_width_768.scss");
</style>
