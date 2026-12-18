<script setup lang="ts">
// 悬停标签(showLabel 契约的组件承载):跟随鼠标的文字提示;直连 ScreenUi 响应式状态(引擎回调高频写入)。
import { ModelState } from "../../controller/model";
</script>

<template>
  <Teleport to="body">
    <div
      v-if="ModelState.label"
      class="hover-label"
      :style="{ left: `${ModelState.mousePos.x + 14}px`, top: `${ModelState.mousePos.y + 14}px` }"
    >
      {{ ModelState.label.text }}
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
