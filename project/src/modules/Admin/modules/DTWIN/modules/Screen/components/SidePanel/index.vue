<script setup lang="ts">
// 左侧信息面板(showMaterialInventoryInfo / showProductInventoryInfo / showEmployeeDormitoryInfo 契约的组件承载):
// 页面左侧固定面板,展示仓库/宿舍的状态;直连 ScreenUi 响应式状态。
import { ModelState } from "../../controller/model";
</script>

<template>
  <Teleport to="body">
    <aside v-if="ModelState.leftPanel" class="side-panel">
      <p class="side-panel__title">{{ ModelState.leftPanel.title }}</p>
      <ul class="side-panel__rows">
        <li v-for="row in ModelState.leftPanel.rows" :key="row.name" class="side-panel__row">
          <span>{{ row.name }}</span>
          <span>{{ row.qty }}</span>
        </li>
        <li v-if="ModelState.leftPanel.rows.length === 0" class="side-panel__row side-panel__empty">暂无数据</li>
      </ul>
      <p class="side-panel__capacity">容纳上限:{{ ModelState.leftPanel.capacity }}</p>
    </aside>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
