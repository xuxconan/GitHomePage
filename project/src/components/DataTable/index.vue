<script setup lang="ts">
// DataTable —— 通用表格（受控组件）：列定义与行数据全部由使用方传入，无内部状态、无默认数据。
// 单元格可通过 `cell-<key>` 插槽自定义（如嵌入 StatusBadge），未提供插槽时渲染 String(value)；
// rowClass 可选注入整行 class（如库存低于安全库存标红——映射规则由使用方决定，v1.2-r12）。
// 加载态 = Loading 组件（v1.2-r13：useId 生成容器锚点，Teleport 挂载节点 + absolute 遮罩覆盖表格区）。
// frozenFirstColumn 冻结首列（2026-12-30）：超多列表格（如员工档案）开启——首列 sticky 钉住，
// 表格按内容撑开 + 容器横向滚动，不再挤压换行。
import { useId } from "vue";

import Loading from "@/components/Loading/index.vue";

export interface DataTableColumn {
  key: string;
  label: string;
  width?: number | string;
  /** 最小列宽（2026-12-30）：固定格式内容（单号/时间/手机号等可推算宽度）标注下限——
   *  自适应布局收缩时不低于此宽（不折行），仍不够由容器横向滚动兜底 */
  minWidth?: number | string;
  align?: "left" | "center" | "right";
  /** 可排序（v1.2-r14）：点击 th 循环 desc → asc → 取消；排序由使用方（服务端）执行 */
  sortable?: boolean;
  /** 发给服务端的排序字段名（缺省用 key——展示派生列需映射真实字段） */
  sortField?: string;
}

export type DataTableSort = { key: string; order: "asc" | "desc" } | null;

const props = withDefaults(
  defineProps<{
    columns: DataTableColumn[];
    rows: Record<string, unknown>[];
    rowKey?: string;
    loading?: boolean;
    emptyText?: string;
    /** 行 class 注入（返回空串 = 无额外类） */
    rowClass?: (row: Record<string, unknown>) => string;
    /** 当前排序（受控，v1.2-r14） */
    sort?: DataTableSort;
    /** 按内容撑开（2026-12-30）：表格 min-width:max-content——总内容超出容器时横向滚动兜底，
     *  而非挤压可折行列（如日期时间折成两行）；frozenFirstColumn 隐含本能力 */
    fitContent?: boolean;
    /** 冻结首列（2026-12-30）：超多列表格开启——表格按内容撑开 + 容器横向滚动，首列 sticky 钉住 */
    frozenFirstColumn?: boolean;
  }>(),
  { sort: null },
);

const emit = defineEmits<{
  (e: "row-click", row: Record<string, unknown>): void;
  (e: "sort-change", sort: DataTableSort): void;
}>();

const containerId = useId();

function toggleSort(col: DataTableColumn): void {
  if (!col.sortable) return;
  const current = props.sort && props.sort.key === (col.sortField ?? col.key) ? props.sort.order : null;
  // 循环：null → desc（最近优先直觉）→ asc → null
  const next: "desc" | "asc" | null = current === null ? "desc" : current === "desc" ? "asc" : null;
  emit("sort-change", next === null ? null : { key: col.sortField ?? col.key, order: next });
}

const alignClass = (col: DataTableColumn) => (col.align ? `is-${col.align}` : "");

/** th 尺寸注入：width 钉死列 + minWidth 下限列（px 数值自动带单位，字符串透传） */
const colStyle = (col: DataTableColumn): Record<string, string> | undefined => {
  const style: Record<string, string> = {};
  if (col.width != null) style.width = typeof col.width === "number" ? `${col.width}px` : col.width;
  if (col.minWidth != null) style.minWidth = typeof col.minWidth === "number" ? `${col.minWidth}px` : col.minWidth;
  return Object.keys(style).length > 0 ? style : undefined;
};
</script>

<template>
  <div :id="containerId" class="data-table" :class="{ 'is-fit': fitContent || frozenFirstColumn, 'is-frozen': frozenFirstColumn }">
    <table class="data-table__table">
      <thead>
        <tr>
          <th
            v-for="col in columns"
            :key="col.key"
            class="data-table__th"
            :class="[alignClass(col), { 'is-sortable': col.sortable }]"
            :style="colStyle(col)"
            :aria-sort="sort && sort.key === (col.sortField ?? col.key) ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined"
            @click="toggleSort(col)"
          >
            {{ col.label }}<span
              v-if="col.sortable"
              class="data-table__sort"
              :class="{ 'is-active': sort && sort.key === (col.sortField ?? col.key) }"
            ><span
              class="data-table__sort-arrow"
              :class="{ 'is-on': sort && sort.key === (col.sortField ?? col.key) && sort.order === 'asc' }"
            >↑</span><span
              class="data-table__sort-arrow"
              :class="{ 'is-on': sort && sort.key === (col.sortField ?? col.key) && sort.order === 'desc' }"
            >↓</span></span>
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
