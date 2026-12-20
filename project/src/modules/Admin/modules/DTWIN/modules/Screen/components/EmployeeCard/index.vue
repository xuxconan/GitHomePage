<script setup lang="ts">
// 雇员详情卡(showEmployeeInfo 契约的组件承载):页面左侧固定——情况窗口(SidePanel)右侧,
// 雇员名(v4 详情改版,不再跟随鼠标)。直连 ModelState 响应式状态。
import { ModelState } from "../../controller/model";
</script>

<template>
  <Teleport to="body">
    <aside v-if="ModelState.employeeDetail" class="detail-panel">
      <p class="detail-panel__title">雇员 {{ ModelState.employeeDetail.name }}</p>
    </aside>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
