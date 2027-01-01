<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { RouteRecordName } from "vue-router";

import NotifController from "@/modules/Admin/modules/ESS/modules/Notif/controller";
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

// 向上（v1.2-r10/r11 沿革；2026-12-31 用户裁决与"后退"分离）：沿面包屑向上找最近的
// "可达页面"——跳过非页面框架层级（如子系统布局路由：其 redirect 落到首个页面会吞掉
// 返回语义）与不可达页面。场景：通知跳到别的系统后，走层级回到通知所在的域。
function goUp() {
  for (let i = crumbs.value.length - 2; i >= 0; i -= 1) {
    const crumb = crumbs.value[i]!;
    if (isReachable(crumb)) {
      router.push({ name: crumb.name });
      return;
    }
  }
  router.push({ name: "home" });
}

// 后退（2026-12-31 用户裁决）：浏览器历史回退——与"向上"区分（见上）；无历史时为空操作
function goBackHistory() {
  router.back();
}

/** 用户区显隐（原登出按钮位置，决议 23）：登录页与未登录（首页等公共页）不显示 */
const showUser = computed(() => route.path !== "/admin/login" && LoginController.Inst.HasSession());

/** 会话用户昵称（决议 23）：读 Login model 的响应式 DisplayName（登录成功/刷新恢复时装载、登出/失效清空）——
 *  不能读 CurrentUser()（localStorage 非响应式：computed 首次求值后不重算，切换账号昵称残留，用户报） */
const displayName = computed(() => LoginController.Inst.DisplayName);

// 下拉开关；点击页面其它位置关闭（组件卸载移除监听）
const menuOpen = ref(false);

function toggleMenu(): void {
  menuOpen.value = !menuOpen.value;
}

function closeMenu(): void {
  menuOpen.value = false;
}

function goChangePassword(): void {
  closeMenu();
  void router.push("/admin/password");
}

async function logout() {
  closeMenu();
  await LoginController.Inst.Logout();
  router.push("/admin/login");
}

// ── 通知铃铛（S5，用户裁决要做）：未读数徽标 + 30s 轮询 + 路由切换即刷新 + 点击跳通知中心。
//  与通知中心共用 NotifController 单例——页内标已读/全部已读后 badge 自动跟上（同一快照）；
//  轮询仅在会话有效期间拉取（静默 Refresh，不动页内 Loading）；无 notif:view 权限的会话不渲染。
const notif = NotifController.Inst;
const NOTIF_POLL_MS = 30_000;
const unreadCount = computed(() => notif.Notifications.filter((n) => !n.read).length);
const badgeText = computed(() => (unreadCount.value <= 0 ? "" : unreadCount.value > 99 ? "99+" : String(unreadCount.value)));
const showBell = computed(
  () => showUser.value && (LoginController.Inst.Permissions.includes("*") || LoginController.Inst.Permissions.includes("notif:view")),
);

function goNotifCenter(): void {
  void router.push({ name: "ess-notif-center" });
}

let pollTimer: number | null = null;

function setupPoll(): void {
  if (pollTimer !== null) return;
  void notif.Refresh(); // 会话建立即拉一次（badge 立即可见，不等第一拍）
  pollTimer = window.setInterval(() => {
    if (LoginController.Inst.HasSession()) void notif.Refresh();
  }, NOTIF_POLL_MS);
}

function teardownPoll(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

watch(showUser, (show) => {
  if (show) setupPoll();
  else teardownPoll(); // 登出/失效：ResetAll 已清快照，停表即可
});
// 路由切换即刷新：通知页标已读后返回其他页面 badge 立即跟上；通知中心页自身有装载查询，跳过防双拉
watch(
  () => route.path,
  () => {
    if (showUser.value && route.path !== "/admin/ess/notif/center") void notif.Refresh();
  },
);

onMounted(() => {
  document.addEventListener("click", closeMenu);
  if (showUser.value) setupPoll();
});
onUnmounted(() => {
  document.removeEventListener("click", closeMenu);
  teardownPoll();
});
</script>

<template>
  <nav class="navbar" aria-label="面包屑导航">
    <!-- 双按钮分离（2026-12-31 用户裁决）：← 后退（浏览器历史）；↑ 向上（面包屑层级上溯） -->
    <button class="navbar__back" type="button" aria-label="后退" @click="goBackHistory">←</button>
    <button class="navbar__up" type="button" aria-label="向上" @click="goUp">↑</button>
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
    <!-- 用户区（决议 23）：昵称按钮 + 下拉（修改密码/登出）；点击页面其它位置关闭。
         菜单 Teleport 到 body + fixed 定位——navbar 有 overflow-x: auto（面包屑滚动），
         overflow 非 visible 会裁掉溢出导航栏高度的菜单（用户报：下拉被内容挡住） -->
    <div v-if="showUser" class="navbar__user">
      <button v-if="showBell" class="navbar__bell" type="button" aria-label="通知中心" @click="goNotifCenter">
        <span class="navbar__bell-icon" aria-hidden="true">🔔</span>
        <span v-if="badgeText" class="navbar__bell-badge">{{ badgeText }}</span>
      </button>
      <button class="navbar__user-name" type="button" aria-label="用户菜单" @click.stop="toggleMenu">
        {{ displayName }}
      </button>
    </div>
    <Teleport to="body">
      <div v-if="menuOpen && showUser" class="navbar__user-menu">
        <button class="navbar__user-item" type="button" @click="goChangePassword">修改密码</button>
        <button class="navbar__user-item" type="button" @click="logout">登出</button>
      </div>
    </Teleport>
  </nav>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
