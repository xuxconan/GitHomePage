<script setup lang="ts">
// 运货单列表页（d9 G4b，2026-12-23）：只读 ListView 三件套 + DetailDrawer 详情。
// 运输进度是服务端模拟时钟持续推进的活数据——本页 5s 轮询快照让进度列自然生长；
// 不做取消/干预操作（用户裁决：牵扯面大，本期只读），PO 收货/归档即自动结单。
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { formatDateTime } from "../../../../../utils/format";
import ShipmentController, { deriveRouteStops, SHIPMENT_STATUS_META } from "../controller";

import type { Shipment } from "../../../../Server/core";

const controller = ShipmentController.Inst;

/** 状态 → 徽标映射（受控组件约定：映射由使用方传入） */
const STATUS_META: Record<string, BadgeMeta> = { ...SHIPMENT_STATUS_META };

const FILTERS: FilterField[] = [
  {
    key: "status",
    label: "状态",
    options: [
      { label: "全部", value: "" },
      { label: "运输中", value: "in_transit" },
      { label: "已到达", value: "arrived" },
      { label: "已完成", value: "completed" },
    ],
  },
];
const FILTER_INITIAL: Record<string, string> = { status: "" };

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "运货单号", width: 230 },
  { key: "poId", label: "采购单", width: 100 },
  { key: "supplier", label: "供应商" },
  { key: "status", label: "状态", width: 96 },
  { key: "progressPctText", label: "进度", width: 90 },
  { key: "progressKmText", label: "里程", width: 150 },
  { key: "departedAtText", label: "发运时间", width: 150, sortable: true, sortField: "createdAt" },
  { key: "updatedAtText", label: "最近推进", width: 150 },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Shipments.map((s: Shipment) => {
    const pct = s.route.totalKm > 0 ? Math.min(100, Math.round((s.progressKm / s.route.totalKm) * 100)) : 100;
    return {
      ...s,
      progressPctText: `${pct}%`,
      progressKmText: `${s.progressKm.toFixed(1)} / ${s.route.totalKm.toFixed(1)} km`,
      departedAtText: formatDateTime(s.departedAt),
      updatedAtText: formatDateTime(s.updatedAt),
    };
  }),
);

/** 状态筛选（本地过滤：运货单量小，客户端筛足够；排序走服务端白名单 createdAt） */
const filteredRows = computed(() => {
  const status = filterStatus.value;
  return status ? tableRows.value.filter((r) => r.status === status) : tableRows.value;
});
const filterStatus = ref("");

const stats = computed(() => [
  { label: "运货单总数", value: controller.Shipments.length },
  { label: "运输中", value: controller.Shipments.filter((s) => s.status === "in_transit").length },
  { label: "已到达", value: controller.Shipments.filter((s) => s.status === "arrived").length },
  { label: "已完成", value: controller.Shipments.filter((s) => s.status === "completed").length },
]);

// 详情抽屉（只读视图态）
const current = ref<Shipment | null>(null);
const drawerVisible = ref(false);
function openDrawer(row: Record<string, unknown>): void {
  current.value = row as unknown as Shipment;
  drawerVisible.value = true;
}

/** 详情抽屉内的实时进度（运货单在途时抽屉打开期间进度也在长——从 controller 快照按 id 同步） */
const currentLive = computed(() =>
  current.value ? controller.Shipments.find((s) => s.id === current.value!.id) ?? current.value : null,
);

/** 沿途关键节点（已过绿色/未到灰色，用户裁决）：随 Live 快照实时刷新（货车过城即变色） */
const routeStops = computed(() =>
  currentLive.value ? deriveRouteStops(currentLive.value.route, currentLive.value.progressKm) : [],
);

// 轮询：进度是模拟时钟推的活数据，5s 一拍足够感知（GIS 地图页 1s 重画动画，列表只看数字）
const POLL_MS = 5000;
let pollTimer: number | null = null;

onMounted(() => {
  void controller.LoadShipments();
  pollTimer = window.setInterval(() => {
    void controller.LoadShipments();
  }, POLL_MS);
});

onBeforeUnmount(() => {
  if (pollTimer !== null) window.clearInterval(pollTimer);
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
      :rows="filteredRows"
      row-key="id"
      :filters="FILTERS"
      :filter-initial="FILTER_INITIAL"
      :loading="controller.Loading"
      empty-text="暂无运货单——采购单审核通过后自动生成"
      @row-click="openDrawer"
    >
      <template #actions>
        <button class="doc-list__new" type="button" @click="controller.LoadShipments()">刷新</button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `运货单 ${current.id}` : ''" :width="540">
      <template v-if="currentLive">
        <dl class="doc-list__meta">
          <div><dt>关联采购单</dt><dd>{{ currentLive.poId }}</dd></div>
          <div><dt>供应商</dt><dd>{{ currentLive.supplier }}</dd></div>
          <div><dt>发货地址</dt><dd>{{ currentLive.shipFrom.text }}</dd></div>
          <div><dt>状态</dt><dd>{{ controller.StatusLabelOf(currentLive.status) }}</dd></div>
          <div>
            <dt>运输进度</dt>
            <dd>
              {{ currentLive.progressKm.toFixed(1) }} / {{ currentLive.route.totalKm.toFixed(1) }} km
              （{{ currentLive.route.totalKm > 0 ? Math.round((currentLive.progressKm / currentLive.route.totalKm) * 100) : 100 }}%）
            </dd>
          </div>
          <div><dt>路线折点</dt><dd>{{ currentLive.route.points.length }} 个（公路网最短路）</dd></div>
          <div><dt>发运时间</dt><dd>{{ formatDateTime(currentLive.departedAt) }}</dd></div>
          <div><dt>最近推进</dt><dd>{{ formatDateTime(currentLive.updatedAt) }}</dd></div>
        </dl>
        <div class="doc-list__stops">
          <p class="doc-list__stops-title">沿途节点</p>
          <div class="doc-list__stops-list">
            <span
              v-for="stop in routeStops"
              :key="stop.name"
              class="doc-list__stop"
              :class="{ 'is-passed': stop.passed }"
            >
              {{ stop.name }}<i>{{ stop.passed ? "已过" : `${Math.round(stop.atKm)} km 处` }}</i>
            </span>
            <span v-if="routeStops.length === 0" class="doc-list__stops-empty">路线上暂无沿途节点</span>
          </div>
        </div>
        <p class="doc-list__hint">进度由服务端模拟时钟推进（1km/分钟 × 加速倍率）；采购单收货/归档后本单自动完成。</p>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");

/* 沿途节点 chips（已过绿色/未到暗色，用户裁决颜色区分） */
.doc-list__stops {
  margin: 14px 0 0;
}

.doc-list__stops-title {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
}

.doc-list__stops-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.doc-list__stop {
  padding: 3px 10px;
  border-radius: 12px;
  font-size: 12px;
  color: var(--color-text-dim);
  background: var(--color-card);
  border: 1px solid var(--color-border);

  i {
    font-style: normal;
    margin-left: 6px;
    font-size: 11px;
    opacity: 0.85;
  }

  &.is-passed {
    color: #4dba87;
    background: rgba(77, 186, 135, 0.1);
    border-color: rgba(77, 186, 135, 0.55);

    i {
      opacity: 1;
    }
  }
}

.doc-list__stops-empty {
  font-size: 12px;
  color: var(--color-text-dim);
}
</style>
