<script setup lang="ts">
// 人力资源占位页（S0，2026-12-24）：真 HR 系统规划中——纯静态说明页，无业务逻辑、无命令/查询调用。
// 存在意义：空系统没有页面时 registry 不注册布局路由，入口点击会落 403——占位页让入口可点可达（方案 B，用户裁决）；
// 单页系统 ModuleLayout 不渲染侧边栏（totalPages ≤ 1），本页全幅展示。日后 HR 功能（雇员档案/考勤/在岗状态）
// 在 menu:hrm 子树下填充后，本页与占位菜单组一并退役。
</script>

<template>
  <main class="hrm-home">
    <section class="hrm-home__card">
      <h2 class="hrm-home__title">人力资源</h2>
      <p class="hrm-home__badge">规划中</p>
      <p class="hrm-home__desc">人力资源模块（雇员档案、考勤、在岗状态等）正在规划中，敬请期待。</p>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
