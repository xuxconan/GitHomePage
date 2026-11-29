<script setup lang="ts">
// StatusBadge —— 状态徽标（受控组件）：**零默认数据**——状态 → 文案/色调的映射由使用方传入，
// 未在映射中的状态按中性灰原样展示（不做任何业务推断）。
import { computed } from "vue";

export type BadgeType = "success" | "warning" | "danger" | "info" | "primary";

export interface BadgeMeta {
  label: string;
  type?: BadgeType;
}

const props = defineProps<{
  status: string;
  /** 业务状态映射（使用方传入，如 { draft: { label: "草稿", type: "info" }, ... }） */
  map: Record<string, BadgeMeta>;
}>();

const meta = computed<Required<BadgeMeta>>(() => {
  const hit = props.map[props.status];
  return { label: hit?.label ?? props.status, type: hit?.type ?? "info" };
});
</script>

<template>
  <span class="status-badge" :class="`is-${meta.type}`">{{ meta.label }}</span>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
