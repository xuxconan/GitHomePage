<script setup lang="ts">
// 设备简卡(showEquipmentBasic 契约的组件承载):跟随鼠标的名称+状态卡;
// 详情卡已拆至 EquipmentDetail(v4 详情改版)。直连 ModelState 响应式状态。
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
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
