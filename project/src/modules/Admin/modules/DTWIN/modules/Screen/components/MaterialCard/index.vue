<script setup lang="ts">
// 材料详情卡(showMaterialInfo 契约的组件承载):原材料名+采购基准价(v4 详情改版);
// 位置由 PanelList 容器统一排列,本组件只管内容观感。直连 ModelState 响应式状态。
import { ModelState } from "../../controller/model";
</script>

<template>
  <aside v-if="ModelState.materialDetail" class="detail-panel">
    <p class="detail-panel__title">原材料 {{ ModelState.materialDetail.name }}</p>
    <p v-if="ModelState.materialDetail.price !== null" class="detail-panel__row">
      采购基准价:{{ ModelState.materialDetail.price }}
    </p>
  </aside>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
