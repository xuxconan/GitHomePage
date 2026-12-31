<script setup lang="ts">
// 考勤记录页（D10-S3）：打卡流水原样展示（服务端 at 倒序最新在前）+ 员工下拉与起止日期筛选
// （两层筛选惯例：编辑中 → 点「筛选」才应用；范围过滤为纯函数 filterByRange，moment 自然日闭区间）。
// 考勤为仅展示数据：行无任何操作；筛选与分页客户端完成（Oplog 先例）。
import { computed, onMounted, ref } from "vue";

import FilterBar, { type FilterField } from "@/components/FilterBar/index.vue";
import ListView from "@/components/ListView/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";

import { formatDateTime } from "../../../../../utils/format";
import AttController, { filterByRange } from "../controller";

const controller = AttController.Inst;

const FILTERS = computed<FilterField[]>(() => [
  { key: "employeeId", label: "员工", options: [
    { label: "全部", value: "" },
    ...controller.Employees.map((e) => ({ label: `${e.name}（${e.employeeNo}）`, value: e.id })),
  ] },
  { key: "from", label: "起始日", type: "date", options: [] },
  { key: "to", label: "截止日", type: "date", options: [] },
]);

const COLUMNS: DataTableColumn[] = [
  { key: "employeeNo", label: "员工编号", minWidth: 140 },
  { key: "name", label: "姓名" },
  { key: "timeText", label: "打卡时间", minWidth: 140 },
];

/** 筛选编辑中（点「筛选」写入 controller.Applied 生效，点「重置」还原并立即生效） */
const draft = ref({ employeeId: "", from: "", to: "" });

function applyFilters(): void {
  controller.Applied = { ...draft.value };
}

function resetFilters(): void {
  draft.value = { employeeId: "", from: "", to: "" };
  controller.Applied = { ...draft.value };
}

// 展示行：已应用筛选（员工等值 + 日期范围）→ 打卡时间格式化
const tableRows = computed(() => {
  const { employeeId, from, to } = controller.Applied;
  return filterByRange(controller.Attendances, from, to)
    .filter((a) => employeeId === "" || a.employeeId === employeeId)
    .map((a) => ({ ...a, timeText: formatDateTime(a.at) }));
});

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list">
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <FilterBar
      v-model="draft"
      :fields="FILTERS"
      queryable
      :loading="controller.Loading"
      @query="applyFilters"
      @reset="resetFilters"
    />
    <ListView
      :columns="COLUMNS"
      :rows="tableRows"
      row-key="id"
      :loading="controller.Loading"
      empty-text="暂无考勤记录——重新登录可生成演示数据"
    />
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
