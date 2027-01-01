<script setup lang="ts">
// 左侧窗口列表容器(布局专用):fixed 于页面左侧 + flex 自动排列——显示中的窗口(情况窗口/
// 各详情卡)由 Screen.vue 放入默认插槽,存在几个排几个:从左到右依次排(详情自然落在情况
// 窗口右侧),一行放不下向下换行;容器 pointer-events 穿透不挡 3D 交互,子窗口恢复接收。
// 窗口组件自身只管内容观感,不再自行定位(v4 改版,消除无情况窗口层的留白与重叠)。
// 面板手风琴（2026-12-31 用户裁决 v2）：各面板标题栏点击收起/展开（状态集中于此下发）——
// 初值按视口判定一次：移动档全收起（保 3D 视区），桌面档全展开（保持现状不变）；
// 展开互斥仅在移动档执行（窄屏放不下两个面板并排，展开一个自动收起其他，允许全收）；
// resize 跨断点的状态残留属边缘场景，不做监听。
import { provide, reactive } from "vue";

import { PANEL_COLLAPSE_KEY, type PanelCollapse } from "./usePanelCollapse";

const MOBILE_MAX = 768;
const startCollapsed = window.innerWidth <= MOBILE_MAX;
const collapsedMap = reactive<Record<string, boolean>>({
  "side-panel": startCollapsed,
  "equipment-detail": startCollapsed,
  "material-card": startCollapsed,
  "product-card": startCollapsed,
  "employee-card": startCollapsed,
});

function togglePanel(id: string): void {
  collapsedMap[id] = !collapsedMap[id];
  if (!collapsedMap[id] && window.innerWidth <= MOBILE_MAX) {
    // 手风琴：展开某个面板时收起其他（仅移动档；桌面允许多面板并列查看）
    for (const key of Object.keys(collapsedMap)) {
      if (key !== id) collapsedMap[key] = true;
    }
  }
}

provide(PANEL_COLLAPSE_KEY, { collapsedMap, togglePanel } satisfies PanelCollapse);
</script>

<template>
  <Teleport to="body">
    <div class="panel-list">
      <slot />
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
