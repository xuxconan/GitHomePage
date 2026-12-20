<script setup lang="ts">
// 设备详情卡(showEquipmentInfo 契约的组件承载):设备名称/状态/当前工单/产品/进度
// (v4 详情改版);位置由 PanelList 容器统一排列,本组件只管内容观感。直连 ModelState 响应式状态。
import { ModelState } from "../../controller/model";

const STATUS_TEXT: Record<string, string> = {
  idle: "空闲",
  occupied: "生产中",
  maintenance: "维护中",
};
</script>

<template>
  <aside v-if="ModelState.equipmentInfo" class="detail-panel">
    <p class="detail-panel__title">
      {{ ModelState.equipmentInfo.displayName }}
      <span class="detail-panel__code">{{ ModelState.equipmentInfo.name }}</span>
    </p>
    <p class="detail-panel__row">
      状态:<span class="detail-panel__accent">{{ STATUS_TEXT[ModelState.equipmentInfo.status] ?? ModelState.equipmentInfo.status }}</span>
    </p>
    <p class="detail-panel__row">当前工单:{{ ModelState.equipmentInfo.workOrderText ?? "—" }}</p>
    <p class="detail-panel__row">产品:{{ ModelState.equipmentInfo.productText ?? "—" }}</p>
    <p class="detail-panel__row">进度:{{ ModelState.equipmentInfo.progressText ?? "—" }}</p>
    <p class="detail-panel__hint">右键或返回上级退出</p>
  </aside>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
