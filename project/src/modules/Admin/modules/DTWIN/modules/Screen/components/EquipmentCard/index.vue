<script setup lang="ts">
// 设备信息卡(showEquipmentBasic / showEquipmentInfo 契约的组件承载):
// 跟随鼠标的卡片;detailed = 详情卡(工单/进度),否则简单卡(名称+状态);直连 ScreenUi 响应式状态。
import { computed } from "vue";

import { ModelState } from "../../controller/model";

const STATUS_TEXT: Record<string, string> = {
  idle: "空闲",
  occupied: "生产中",
  maintenance: "维护中",
};

const statusText = computed(() =>
  ModelState.equipmentBasic ? STATUS_TEXT[ModelState.equipmentBasic.status] ?? ModelState.equipmentBasic.status : "",
);
</script>

<template>
  <Teleport to="body">
    <!-- 简单卡:hover 显示;详情卡:click 后持续显示(由各自状态字段独立控制) -->
    <div
      v-if="ModelState.equipmentBasic"
      class="equip-card"
      :style="{ left: `${ModelState.mousePos.x + 16}px`, top: `${ModelState.mousePos.y + 16}px` }"
    >
      <p class="equip-card__name">
        {{ ModelState.equipmentBasic.displayName }}
        <span class="equip-card__code">{{ ModelState.equipmentBasic.name }}</span>
      </p>
      <p class="equip-card__status">
        状态:<span class="equip-card__status-value">{{ statusText }}</span>
      </p>
    </div>
    <div
      v-if="ModelState.equipmentInfo"
      class="equip-card is-detailed"
      :style="{ left: `${ModelState.equipmentInfo.x + 16}px`, top: `${ModelState.equipmentInfo.y + 16}px` }"
    >
      <p class="equip-card__name">
        {{ ModelState.equipmentInfo.displayName }}
        <span class="equip-card__code">{{ ModelState.equipmentInfo.name }}</span>
      </p>
      <p class="equip-card__status">
        状态:<span class="equip-card__status-value">{{ STATUS_TEXT[ModelState.equipmentInfo.status] ?? ModelState.equipmentInfo.status }}</span>
      </p>
      <p class="equip-card__row">当前工单:{{ ModelState.equipmentInfo.workOrderText ?? "—" }}</p>
      <p class="equip-card__row">产品:{{ ModelState.equipmentInfo.productText ?? "—" }}</p>
      <p class="equip-card__row">进度:{{ ModelState.equipmentInfo.progressText ?? "—" }}</p>
      <p class="equip-card__hint">右键或返回上级退出</p>
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
