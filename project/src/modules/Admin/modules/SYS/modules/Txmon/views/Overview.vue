<script setup lang="ts">
// 交易总览页（S2，管理员以上）：跨资源只读监控——统计卡八项 + 近 30 天单据趋势（BaseChart 首个业务消费方）
// + 异常清单（库存告警/超时未审/维护中设备）。零命令面，数据全部复用既有查询资源客户端派生；手动刷新。
import { computed, onMounted } from "vue";

import BaseChart from "@/components/BaseChart/index.vue";
import DataTable, { type DataTableColumn } from "@/components/DataTable/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";

import TxmonController, { buildTrendOption, deriveExceptions, deriveTrend } from "../controller";

const controller = TxmonController.Inst;

const stats = computed(() => {
  const s = controller.Stats(Date.now());
  return [
    { label: "待审采购单", value: s.pendingPo },
    { label: "待审销售单", value: s.pendingSo },
    { label: "待审生产订单", value: s.pendingMo },
    { label: "在制工单", value: s.activeWo },
    { label: "在途运货", value: s.inTransit },
    { label: "维护中设备", value: s.maintenance },
    { label: "库存告警", value: s.stockAlerts },
    { label: "月内完结单据", value: s.monthDone },
  ];
});

const trend = computed(() => deriveTrend(controller.snapshot(), Date.now()));
const trendOption = computed(() => buildTrendOption(trend.value));

/** 异常清单（严重度降序在派生函数内保证；快照为空时为空表） */
const exceptions = computed(() => deriveExceptions(controller.snapshot(), Date.now()));

const EXCEPTION_META: Record<string, BadgeMeta> = {
  danger: { label: "高", type: "danger" },
  warning: { label: "中", type: "warning" },
  info: { label: "低", type: "info" },
};

// 列宽（2026-12-31）：固定格式内容标 minWidth 下限，其余自适应（级别徽标不可折即自然宽）
const EXCEPTION_COLUMNS: DataTableColumn[] = [
  { key: "severity", label: "级别" },
  { key: "kind", label: "类型", minWidth: 80 },
  { key: "text", label: "内容" },
  { key: "refId", label: "关联对象", minWidth: 100 },
];

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list">
    <div class="doc-list__stats txmon__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>

    <section class="txmon__chart-card">
      <header class="txmon__card-header">
        <h3 class="txmon__card-title">近 30 天单据趋势</h3>
        <button
          class="txmon__refresh"
          type="button"
          :disabled="controller.Loading"
          @click="controller.LoadOverview()"
        >{{ controller.Loading ? "刷新中…" : "刷新" }}</button>
      </header>
      <BaseChart :option="trendOption" :loading="controller.Loading" :height="280" />
    </section>

    <section class="txmon__chart-card">
      <header class="txmon__card-header">
        <h3 class="txmon__card-title">异常清单</h3>
        <span class="txmon__card-sub">{{ exceptions.length }} 项</span>
      </header>
      <DataTable
        :columns="EXCEPTION_COLUMNS"
        :rows="exceptions"
        row-key="refId"
        :loading="controller.Loading"
        empty-text="暂无异常——库存、审核时效与设备状态均正常"
      >
        <template #cell-severity="{ value }">
          <StatusBadge :status="String(value)" :map="EXCEPTION_META" />
        </template>
      </DataTable>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
