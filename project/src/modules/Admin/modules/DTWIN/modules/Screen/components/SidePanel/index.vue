<script setup lang="ts">
// 左侧信息面板(showMaterialInventoryInfo / showProductInventoryInfo / showEmployeeDormitoryInfo
// 契约的组件承载):仓库/宿舍的状态窗口;直连 ModelState 响应式状态。
// 位置由 PanelList 容器统一排列(v4 改版),本组件只管内容观感。
// 宿舍行(v2.9/D43)= 姓名 + 工作状态(人不可能有多个,不显示数量);仓库行 = 名称 + 数量。
// 手风琴（2026-12-31 用户裁决）：标题栏点击收起/展开，状态由 PanelList 集中管理。
import { WORK_STATUS_META } from "../../../../../../controller/status-meta";

import { ModelState } from "../../controller/model";
import { usePanelCollapse } from "../PanelList/usePanelCollapse";

const { isCollapsed, onTitleClick } = usePanelCollapse("side-panel");

function workStatusText(status: string | undefined): string {
  return status === undefined ? "—" : WORK_STATUS_META[status]?.label ?? status;
}
</script>

<template>
  <aside v-if="ModelState.leftPanel" class="side-panel" :class="{ 'is-collapsed': isCollapsed }">
    <p class="side-panel__title" :aria-expanded="!isCollapsed" @click="onTitleClick">
      <span class="side-panel__fold" aria-hidden="true">{{ isCollapsed ? "▸" : "▾" }}</span>
      {{ ModelState.leftPanel.title }}
    </p>
    <ul class="side-panel__rows">
      <li v-for="row in ModelState.leftPanel.rows" :key="row.name" class="side-panel__row">
        <span>{{ row.name }}</span>
        <span v-if="ModelState.leftPanel!.kind === 'dormitory'">{{ workStatusText(row.status) }}</span>
        <span v-else>{{ row.qty }}</span>
      </li>
      <li v-if="ModelState.leftPanel.rows.length === 0" class="side-panel__row side-panel__empty">暂无数据</li>
    </ul>
    <p class="side-panel__capacity">容纳上限:{{ ModelState.leftPanel.capacity }}</p>
  </aside>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
