<script setup lang="ts">
// StatCard —— 统计卡片（受控组件）：数值/标签由使用方传入，无内部状态、无默认数据。
defineProps<{
  label: string;
  value: string | number;
}>();
</script>

<template>
  <div class="stat-card">
    <p class="stat-card__label">{{ label }}</p>
    <p class="stat-card__value">{{ value }}</p>
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
