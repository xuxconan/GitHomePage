<script setup lang="ts">
// 设备信息卡(showEquipmentBasic / showEquipmentInfo 契约的组件承载):
// 跟随鼠标的卡片;detailed = 详情卡(工单/进度),否则简单卡(名称+状态);直连 ScreenUi 响应式状态。
import { computed } from "vue";

import { ScreenUi } from "../../controller/model";

const STATUS_TEXT: Record<string, string> = {
  idle: "空闲",
  occupied: "生产中",
  maintenance: "维护中",
};

const statusText = computed(() =>
  ScreenUi.equipmentBasic ? STATUS_TEXT[ScreenUi.equipmentBasic.status] ?? ScreenUi.equipmentBasic.status : "",
);
</script>

<template>
  <Teleport to="body">
    <!-- 简单卡:hover 显示;详情卡:click 后持续显示(由各自状态字段独立控制) -->
    <div
      v-if="ScreenUi.equipmentBasic"
      class="equip-card"
      :style="{ left: `${ScreenUi.mousePos.x + 16}px`, top: `${ScreenUi.mousePos.y + 16}px` }"
    >
      <p class="equip-card__name">
        {{ ScreenUi.equipmentBasic.displayName }}
        <span class="equip-card__code">{{ ScreenUi.equipmentBasic.name }}</span>
      </p>
      <p class="equip-card__status">
        状态:<span class="equip-card__status-value">{{ statusText }}</span>
      </p>
    </div>
    <div
      v-if="ScreenUi.equipmentInfo"
      class="equip-card is-detailed"
      :style="{ left: `${ScreenUi.equipmentInfo.x + 16}px`, top: `${ScreenUi.equipmentInfo.y + 16}px` }"
    >
      <p class="equip-card__name">
        {{ ScreenUi.equipmentInfo.displayName }}
        <span class="equip-card__code">{{ ScreenUi.equipmentInfo.name }}</span>
      </p>
      <p class="equip-card__status">
        状态:<span class="equip-card__status-value">{{ STATUS_TEXT[ScreenUi.equipmentInfo.status] ?? ScreenUi.equipmentInfo.status }}</span>
      </p>
      <p class="equip-card__row">当前工单:{{ ScreenUi.equipmentInfo.workOrderText ?? "—" }}</p>
      <p class="equip-card__row">产品:{{ ScreenUi.equipmentInfo.productText ?? "—" }}</p>
      <p class="equip-card__row">进度:{{ ScreenUi.equipmentInfo.progressText ?? "—" }}</p>
      <p class="equip-card__hint">右键或返回上级退出</p>
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
