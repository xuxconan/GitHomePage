<script setup lang="ts">
// 左侧窗口列表容器(布局专用):fixed 于页面左侧 + flex 自动排列——显示中的窗口(情况窗口/
// 各详情卡)由 Screen.vue 放入默认插槽,存在几个排几个:从左到右依次排(详情自然落在情况
// 窗口右侧),一行放不下向下换行;容器 pointer-events 穿透不挡 3D 交互,子窗口恢复接收。
// 窗口组件自身只管内容观感,不再自行定位(v4 改版,消除无情况窗口层的留白与重叠)。
// 移动档收起（2026-12-31 用户裁决）：面板区默认收起保 3D 视区，开关按钮在顶栏下方——
// 按钮显隐与收起效果全由 CSS 断点控制（桌面档按钮 display:none 不可点、is-collapsed
// 不生效），与 ModuleLayout 汉堡同构，不用 matchMedia。
import { ref } from "vue";

const collapsed = ref(true);
</script>

<template>
  <Teleport to="body">
    <button
      class="panel-list__toggle"
      type="button"
      :aria-expanded="!collapsed"
      @click="collapsed = !collapsed"
    >
      {{ collapsed ? "▾ 状态面板" : "▸ 收起面板" }}
    </button>
    <div class="panel-list" :class="{ 'is-collapsed': collapsed }">
      <slot />
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
