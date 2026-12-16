<script setup lang="ts">
// 悬停标签(showLabel 契约的组件承载):跟随鼠标的文字提示;直连 ScreenUi 响应式状态(引擎回调高频写入)。
import { ScreenUi } from "../../controller/model";
</script>

<template>
  <Teleport to="body">
    <div
      v-if="ScreenUi.label"
      class="hover-label"
      :style="{ left: `${ScreenUi.mousePos.x + 14}px`, top: `${ScreenUi.mousePos.y + 14}px` }"
    >
      {{ ScreenUi.label.text }}
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
