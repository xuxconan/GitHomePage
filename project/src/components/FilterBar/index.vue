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

const props = withDefaults(
  defineProps<{
    fields: FilterField[];
    /** 各筛选键当前值（"" = 全部，v-model） */
    modelValue: Record<string, string>;
    /** 渲染筛选/重置按钮（v1.2-r13：筛选改动不立即生效，点筛选才查询；重置一键还原初始值） */
    queryable?: boolean;
    /** 查询进行中（v1.2-r13 验收）：筛选/重置按钮禁点，防快速连击产生大量无效请求 */
    loading?: boolean;
  }>(),
  { queryable: false, loading: false },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: Record<string, string>): void;
  (e: "query"): void;
  (e: "reset"): void;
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
    <template v-if="queryable">
      <button class="filter-bar__btn is-primary" type="button" :disabled="loading" @click="emit('query')">筛选</button>
      <button class="filter-bar__btn" type="button" :disabled="loading" @click="emit('reset')">重置</button>
    </template>
    <div class="filter-bar__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
