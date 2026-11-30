<script setup lang="ts">
// Pagination —— 分页器（受控组件）：总条数/页大小/当前页全部由使用方传入，
// 只 emit 翻页不持有任何业务数据（v1.2-r12 D4 列表三件套之一）。
import { computed } from "vue";

const props = defineProps<{
  /** 总条数 */
  total: number;
  /** 每页条数（≥1） */
  pageSize: number;
  /** 当前页（1 起，v-model） */
  modelValue: number;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", page: number): void;
}>();

const totalPages = computed(() => Math.max(1, Math.ceil(props.total / Math.max(1, props.pageSize))));

function go(page: number): void {
  const clamped = Math.min(Math.max(1, page), totalPages.value);
  if (clamped !== props.modelValue) emit("update:modelValue", clamped);
}
</script>

<template>
  <div class="pagination">
    <span class="pagination__total">共 {{ total }} 条</span>
    <button
      type="button"
      class="pagination__btn"
      aria-label="上一页"
      :disabled="modelValue <= 1"
      @click="go(modelValue - 1)"
    >
      ‹
    </button>
    <span class="pagination__page">{{ modelValue }} / {{ totalPages }}</span>
    <button
      type="button"
      class="pagination__btn"
      aria-label="下一页"
      :disabled="modelValue >= totalPages"
      @click="go(modelValue + 1)"
    >
      ›
    </button>
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
