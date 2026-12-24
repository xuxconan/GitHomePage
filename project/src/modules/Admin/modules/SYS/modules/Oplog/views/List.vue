<script setup lang="ts">
// 操作日志页（S2，仅超管）：只读审计列表——ListView 三件套（筛选/分页客户端完成，量级=localStorage 演示态）
// + DetailDrawer 单条详情。审计数据 append-only 无命令操作；操作人/类别/结果三筛选项 + 时间倒序服务端排序。
import { computed, onMounted, ref } from "vue";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { formatDateTime } from "../../../../../utils/format";
import OplogController, { KIND_OPTIONS, kindOf } from "../controller";

import type { OperationLog } from "../../../../Server/core";

const controller = OplogController.Inst;

/** 结果 → 徽标映射（受控组件约定：映射由使用方传入；成功绿/失败红，审计语义色与主题无关） */
const RESULT_META: Record<string, BadgeMeta> = {
  ok: { label: "成功", type: "success" },
  fail: { label: "失败", type: "danger" },
};

const COLUMNS: DataTableColumn[] = [
  { key: "atText", label: "时间", width: 150, sortable: true, sortField: "at" },
  { key: "displayName", label: "操作人", width: 110 },
  { key: "methodLabel", label: "操作", width: 140 },
  { key: "targetId", label: "目标单号/对象", width: 130 },
  { key: "resultText", label: "结果", width: 90 },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）；kind/result 为筛选键（ListView 精确匹配）
const tableRows = computed(() =>
  controller.Logs.map((log) => ({
    ...log,
    atText: formatDateTime(log.at),
    methodLabel: controller.LabelOf(log.method),
    kind: kindOf(log.method),
    result: log.code === 0 ? "ok" : "fail",
    resultText: log.code === 0 ? "成功" : "失败",
  })),
);

// 操作人筛选选项从快照派生（匿名日志 displayName 空串不入选项——筛选"全部"仍可见）
const FILTERS = computed<FilterField[]>(() => {
  const operators = [...new Set(controller.Logs.map((l) => l.displayName).filter((n) => n !== ""))].sort();
  return [
    { key: "displayName", label: "操作人", options: [{ label: "全部", value: "" }, ...operators.map((n) => ({ label: n, value: n }))] },
    { key: "kind", label: "类别", options: [{ label: "全部", value: "" }, ...KIND_OPTIONS] },
    { key: "result", label: "结果", options: [
      { label: "全部", value: "" },
      { label: "成功", value: "ok" },
      { label: "失败", value: "fail" },
    ] },
  ];
});

const stats = computed(() => [
  { label: "日志总数", value: controller.Logs.length },
  { label: "成功操作", value: controller.Logs.filter((l) => l.code === 0).length },
  { label: "失败操作", value: controller.Logs.filter((l) => l.code !== 0).length },
  { label: "涉及操作人", value: new Set(controller.Logs.map((l) => l.displayName).filter((n) => n !== "")).size },
]);

// 详情抽屉（选中日志 = 视图态；审计数据只读，无同步问题）
const current = ref<OperationLog | null>(null);
const drawerVisible = ref(false);

function openDrawer(row: Record<string, unknown>): void {
  current.value = row as unknown as OperationLog;
  drawerVisible.value = true;
}

/** 排序变化：服务端 at 排序重查（null = 回到缺省倒序） */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  void controller.LoadLogs(sort ? { field: sort.key as "at", order: sort.order } : undefined);
}

onMounted(() => {
  void controller.LoadLogs(); // 缺省时间倒序（审计最新在前）
});
</script>

<template>
  <main class="doc-list">
    <div class="doc-list__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <ListView
      :columns="COLUMNS"
      :rows="tableRows"
      row-key="id"
      :filters="FILTERS"
      :loading="controller.Loading"
      empty-text="暂无操作日志——审计记录由系统行为自动产生（写命令与登录/登出）"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #cell-resultText="{ value }">
        <StatusBadge :status="String(value)" :map="RESULT_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `日志 ${current.id}` : ''" :width="480">
      <template v-if="current">
        <dl class="oplog__meta">
          <div><dt>日志编号</dt><dd>{{ current.id }}</dd></div>
          <div><dt>发生时间</dt><dd>{{ formatDateTime(current.at) }}</dd></div>
          <div><dt>操作人</dt><dd>{{ current.displayName || "匿名" }}<span v-if="current.userId" class="oplog__sub">（{{ current.userId }}）</span></dd></div>
          <div><dt>操作方法</dt><dd>{{ controller.LabelOf(current.method) }}<span class="oplog__sub">（{{ current.method }}）</span></dd></div>
          <div><dt>目标对象</dt><dd>{{ current.targetId || "—" }}</dd></div>
          <div><dt>执行结果</dt><dd :class="current.code === 0 ? '' : 'oplog__fail'">{{ controller.CodeTextOf(current.code) }}</dd></div>
        </dl>
        <p class="oplog__note">审计数据由系统自动落账（含失败操作），只读不可修改。</p>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
