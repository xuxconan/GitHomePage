<script setup lang="ts">
// 详情标签(showMaterialInfo/showProductInfo/showEmployeeInfo 契约的组件承载):
// 固定在点击位置的材料/成品/雇员详情;直连 ModelState.detail——独立于悬停标签通道
// (配置的 showLabel(null) 与详情并行时互不覆盖,v3 修复)。
import { ModelState } from "../../controller/model";
</script>

<template>
  <Teleport to="body">
    <div
      v-if="ModelState.detail"
      class="hover-label"
      :style="{ left: `${ModelState.detail.x}px`, top: `${ModelState.detail.y}px` }"
    >
      {{ ModelState.detail.text }}
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
