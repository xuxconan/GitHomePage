<script setup lang="ts">
// 成品详情卡(showProductInfo 契约的组件承载):成品名+固定售价(v4 详情改版);
// 位置由 PanelList 容器统一排列,本组件只管内容观感。直连 ModelState 响应式状态。
// 手风琴（2026-12-31 用户裁决）：标题栏点击收起/展开，状态由 PanelList 集中管理。
import { ModelState } from "../../controller/model";
import { usePanelCollapse } from "../PanelList/usePanelCollapse";

const { isCollapsed, onTitleClick } = usePanelCollapse("product-card");
</script>

<template>
  <aside v-if="ModelState.productDetail" class="detail-panel" :class="{ 'is-collapsed': isCollapsed }">
    <p class="detail-panel__title" :aria-expanded="!isCollapsed" @click="onTitleClick">
      <span class="detail-panel__fold" aria-hidden="true">{{ isCollapsed ? "▸" : "▾" }}</span>
      成品 {{ ModelState.productDetail.name }}
    </p>
    <p v-if="ModelState.productDetail.price !== null" class="detail-panel__row">
      固定售价:{{ ModelState.productDetail.price }}
    </p>
  </aside>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
