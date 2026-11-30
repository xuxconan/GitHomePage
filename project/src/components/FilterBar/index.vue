<script setup lang="ts">
// FilterBar —— 通用筛选栏（受控组件，v1.2-r12 列表三件套之一）：
// 筛选字段定义与选中值全部由使用方传入（v-model），本组件无内部状态、无默认筛选；
// 右侧 actions 插槽放工具按钮（如"新建"）。
export interface FilterOption {
  label: string;
  value: string;
}

export interface FilterField {
  /** 筛选键（对应行数据字段名） */
  key: string;
  label: string;
  options: FilterOption[];
}

const props = defineProps<{
  fields: FilterField[];
  /** 各筛选键当前值（"" = 全部，v-model） */
  modelValue: Record<string, string>;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: Record<string, string>): void;
}>();

function setField(key: string, value: string): void {
  emit("update:modelValue", { ...props.modelValue, [key]: value });
}
</script>

<template>
  <div class="filter-bar">
    <label v-for="field in fields" :key="field.key" class="filter-bar__field">
      <span class="filter-bar__label">{{ field.label }}</span>
      <select
        class="filter-bar__select"
        :value="modelValue[field.key] ?? ''"
        :aria-label="field.label"
        @change="setField(field.key, ($event.target as HTMLSelectElement).value)"
      >
        <option v-for="opt in field.options" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
      </select>
    </label>
    <div class="filter-bar__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
