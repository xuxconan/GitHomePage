<script setup lang="ts">
// DataTable —— 通用表格（受控组件）：列定义与行数据全部由使用方传入，无内部状态、无默认数据。
// 单元格可通过 `cell-<key>` 插槽自定义（如嵌入 StatusBadge），未提供插槽时渲染 String(value)；
// rowClass 可选注入整行 class（如库存低于安全库存标红——映射规则由使用方决定，v1.2-r12）。
// 加载态 = Loading 组件（v1.2-r13：useId 生成容器锚点，Teleport 挂载节点 + absolute 遮罩覆盖表格区）。
import { useId } from "vue";

import Loading from "@/components/Loading/index.vue";

export interface DataTableColumn {
  key: string;
  label: string;
  width?: number | string;
  align?: "left" | "center" | "right";
}

const containerId = useId();

const props = defineProps<{
  columns: DataTableColumn[];
  rows: Record<string, unknown>[];
  /** 行 key 字段名（缺省用索引） */
  rowKey?: string;
  loading?: boolean;
  emptyText?: string;
  stripe?: boolean;
  /** 行 class 注入（返回空串 = 无额外类） */
  rowClass?: (row: Record<string, unknown>) => string;
}>();

const emit = defineEmits<{
  (e: "row-click", row: Record<string, unknown>): void;
}>();

const alignClass = (col: DataTableColumn) => (col.align ? `is-${col.align}` : "");
</script>

<template>
  <div :id="containerId" class="data-table" :class="{ 'is-stripe': stripe }">
    <table class="data-table__table">
      <thead>
        <tr>
          <th
            v-for="col in columns"
            :key="col.key"
            class="data-table__th"
            :class="alignClass(col)"
            :style="col.width ? { width: typeof col.width === 'number' ? `${col.width}px` : col.width } : undefined"
          >
            {{ col.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in rows"
          :key="rowKey ? String(row[rowKey]) : index"
          class="data-table__row"
          :class="props.rowClass?.(row)"
          @click="emit('row-click', row)"
        >
          <td v-for="col in columns" :key="col.key" class="data-table__td" :class="alignClass(col)">
            <slot :name="`cell-${col.key}`" :row="row" :value="row[col.key]">
              {{ String(row[col.key] ?? "") }}
            </slot>
          </td>
        </tr>
        <tr v-if="rows.length === 0">
          <td class="data-table__td data-table__empty" :colspan="columns.length">
            {{ loading ? "" : emptyText }}
          </td>
        </tr>
      </tbody>
    </table>
    <Loading v-if="loading" :teleport-to="`#${containerId}`" position="absolute" :delay="200" immediate />
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
