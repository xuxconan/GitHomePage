<script setup lang="ts">
// ListView —— 列表页组合组件（v1.2-r12 列表三件套）：FilterBar + DataTable + Pagination 一体。
// 大部分业务页面 = 筛选 + 表格 + 分页，本组件承担该通用骨架：
//   - 业务数据全受控（rows/columns 由使用方传入，组件不改数据）；
//   - 内部仅持 UI 态（筛选选中值、当前页）——筛选变化重置回第 1 页，rows 变化时钳制页码；
//   - cell-<key> 插槽与 row-click 原样透传 DataTable；actions 插槽透传 FilterBar 右侧。
import { computed, ref, watch } from "vue";

import DataTable, { type DataTableColumn, type DataTableSort } from "@/components/DataTable/index.vue";
import FilterBar, { type FilterField } from "@/components/FilterBar/index.vue";
import Pagination from "@/components/Pagination/index.vue";

const props = withDefaults(
  defineProps<{
    columns: DataTableColumn[];
    /** 全量行数据（筛选/分页由本组件完成） */
    rows: Record<string, unknown>[];
    rowKey?: string;
    loading?: boolean;
    emptyText?: string;
    /** 筛选定义；缺省不渲染筛选栏 */
    filters?: FilterField[];
    /** 筛选初始值（缺省全 "" = 全部；如归档筛选默认选"未归档"，v1.2-r13） */
    filterInitial?: Record<string, string>;
    /** 按内容撑开（透传 DataTable，2026-12-30）：总内容超容器宽时横向滚动兜底 */
    fitContent?: boolean;
    /** 冻结首列（透传 DataTable，2026-12-30）：超多列表格开启 */
    frozenFirstColumn?: boolean;
    pageSize?: number;
  }>(),
  { pageSize: 10, filters: () => [], filterInitial: () => ({}) },
);

const emit = defineEmits<{
  (e: "row-click", row: Record<string, unknown>): void;
  (e: "sort-change", sort: DataTableSort): void;
}>();

// 筛选值两层（v1.2-r13）：filterModel = 编辑中（改动不立即生效）；appliedFilters = 点「筛选」后才应用——
// 避免筛选条件多、数据量大时每次改动都触发无效全量过滤
const initialFilters = (): Record<string, string> =>
  Object.fromEntries(props.filters.map((f) => [f.key, props.filterInitial[f.key] ?? ""]));

const filterModel = ref<Record<string, string>>(initialFilters());
const appliedFilters = ref<Record<string, string>>({ ...filterModel.value });
const page = ref(1);
/** 当前排序（内部 UI 态；页面监听 sort-change 触发服务端重查，v1.2-r14） */
const sort = ref<DataTableSort>(null);

function onSortChange(next: DataTableSort): void {
  sort.value = next;
  page.value = 1; // 排序变化整表重排，回第 1 页
  emit("sort-change", next);
}

function applyFilters(): void {
  appliedFilters.value = { ...filterModel.value };
  page.value = 1;
}

/** 一键还原初始筛选并立即生效 */
function resetFilters(): void {
  filterModel.value = initialFilters();
  applyFilters();
}

const filteredRows = computed(() =>
  props.rows.filter((row) =>
    props.filters.every((f) => {
      const selected = appliedFilters.value[f.key];
      return !selected || row[f.key] === selected;
    }),
  ),
);

const totalPages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / props.pageSize)));

const pagedRows = computed(() =>
  filteredRows.value.slice((page.value - 1) * props.pageSize, page.value * props.pageSize),
);

// rows/筛选应用后页码越界 → 钳制
watch([filteredRows, totalPages], () => {
  if (page.value > totalPages.value) page.value = totalPages.value;
});
</script>

<template>
  <div class="list-view">
    <FilterBar
      v-if="filters.length > 0"
      v-model="filterModel"
      :fields="filters"
      queryable
      :loading="loading"
      @query="applyFilters"
      @reset="resetFilters"
    >
      <template #actions>
        <slot name="actions" />
      </template>
    </FilterBar>
    <slot v-else name="actions" />
    <DataTable
      :columns="columns"
      :rows="pagedRows"
      :row-key="rowKey"
      :loading="loading"
      :empty-text="emptyText"
      :sort="sort"
      :fit-content="fitContent"
      :frozen-first-column="frozenFirstColumn"
      @row-click="emit('row-click', $event)"
      @sort-change="onSortChange"
    >
      <!-- cell-<key> 等插槽原样透传 DataTable -->
      <template v-for="(_, name) in $slots" :key="name" #[name]="slotProps">
        <slot :name="name" v-bind="slotProps ?? {}" />
      </template>
    </DataTable>
    <Pagination v-model="page" :total="filteredRows.length" :page-size="pageSize" />
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
