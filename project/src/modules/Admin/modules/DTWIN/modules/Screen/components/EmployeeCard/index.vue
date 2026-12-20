<script setup lang="ts">
// 雇员详情卡(showEmployeeInfo 契约的组件承载):雇员名+工号(v2.9/D43);
// 位置由 PanelList 容器统一排列,本组件只管内容观感。直连 ModelState 响应式状态。
import { ModelState } from "../../controller/model";
</script>

<template>
  <aside v-if="ModelState.employeeDetail" class="detail-panel">
    <p class="detail-panel__title">雇员 {{ ModelState.employeeDetail.name }}</p>
    <p class="detail-panel__row">工号:{{ ModelState.employeeDetail.employeeNo }}</p>
  </aside>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
