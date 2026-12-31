<script setup lang="ts">
// 考勤状态页（D10-S4）：选定某天 → 全员出勤派生表（工号/姓名/上班卡/下班卡/时长/状态）。
// 派生纯函数 deriveDayStatus 导出直测（D10 用户口径原文：首卡=上班卡、末卡=下班卡、
// 时长=首末分钟差、旷工>漏打卡>迟到/早退复合>正常）；默认日 = 数据中最新记录所在工作日。
// 日期选择即时生效（单控件无需两层筛选）；数据面与考勤记录页共用 AttController 单例快照。
import { computed, onMounted } from "vue";

import FilterBar, { type FilterField } from "@/components/FilterBar/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";

import AttController, { deriveDayStatus } from "../controller";

const controller = AttController.Inst;

const STATUS_META: Record<string, BadgeMeta> = {
  正常: { label: "正常", type: "info" },
  迟到: { label: "迟到", type: "warning" },
  早退: { label: "早退", type: "warning" },
  漏打卡: { label: "漏打卡", type: "danger" },
  旷工: { label: "旷工", type: "danger" },
};

const FILTERS = computed<FilterField[]>(() => [
  { key: "day", label: "考勤日期", type: "date", options: [] },
]);

/** 单日期即时应用（FilterBar 免按钮模式：变更即写 controller.SelectedDay） */
const dayModel = computed(() => ({ day: controller.SelectedDay }));

function onDayChange(value: Record<string, string>): void {
  controller.SelectedDay = value.day ?? "";
}

// 列宽（2026-12-31）：固定格式内容标 minWidth 下限（不折行，超宽横向滚动），其余自适应
const COLUMNS: DataTableColumn[] = [
  { key: "employeeNo", label: "员工编号", minWidth: 140 },
  { key: "name", label: "姓名" },
  { key: "inText", label: "上班卡时间", minWidth: 70 }, // HH:mm 短格式
  { key: "outText", label: "下班卡时间", minWidth: 70 },
  { key: "minutesText", label: "上班时长（分钟）", minWidth: 90 },
  { key: "statusList", label: "状态" },
];

// 派生行：复合状态以徽标数组呈现（"迟到、早退"同显 = 决议 #3）
const tableRows = computed(() =>
  deriveDayStatus(controller.Attendances, controller.Employees, controller.SelectedDay).map((r) => ({
    ...r,
    statusList: r.status,
  })),
);

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list">
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <FilterBar
      :model-value="dayModel"
      :fields="FILTERS"
      :loading="controller.Loading"
      @update:model-value="onDayChange"
    />
    <ListView
      :columns="COLUMNS"
      :rows="tableRows"
      row-key="employeeId"
      :page-size="20"
      :loading="controller.Loading"
      empty-text="暂无数据——选择考勤日期，或重新登录生成演示数据"
    >
      <template #cell-inText="{ value }">{{ value === "" ? "—" : value }}</template>
      <template #cell-outText="{ value }">{{ value === "" ? "—" : value }}</template>
      <template #cell-statusList="{ value }">
        <StatusBadge v-for="s in (value as string[])" :key="s" :status="s" :map="STATUS_META" />
      </template>
    </ListView>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
