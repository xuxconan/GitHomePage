<script setup lang="ts">
// StatCard —— 统计卡片（受控组件）：数值/标签/趋势全部由使用方传入，无内部状态、无默认数据。
defineProps<{
  label: string;
  value: string | number;
  unit?: string;
  /** 附加说明（如"较昨日 +3"） */
  hint?: string;
  /** 趋势方向（决定 hint 的语义色） */
  direction?: "up" | "down";
}>();
</script>

<template>
  <div class="stat-card">
    <p class="stat-card__label">{{ label }}</p>
    <p class="stat-card__value">
      {{ value }}
      <span v-if="unit" class="stat-card__unit">{{ unit }}</span>
    </p>
    <p v-if="hint" class="stat-card__hint" :class="direction ? `is-${direction}` : undefined">{{ hint }}</p>
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
