<script setup lang="ts">
// 库存查询页（D4，v1.2-r12，只读）：现存量（低安全库存整行标红）/ 库存流水 双 Tab。
// 流水方向 in/out 与来源类型均为受控映射（D3 组件约定：映射由使用方传入）。
import { computed, onMounted, ref } from "vue";

import DataTable, { type DataTableColumn } from "@/components/DataTable/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";

import { formatDateTime } from "../../../../../utils/format";
import InventoryController from "../controller";

const controller = InventoryController.Inst;

const tab = ref<"items" | "movements">("items");

const DIRECTION_META: Record<string, BadgeMeta> = {
  in: { label: "入库", type: "success" },
  out: { label: "出库", type: "danger" },
};

const REF_TYPE_META: Record<string, BadgeMeta> = {
  init: { label: "期初", type: "info" },
  po_receiving: { label: "采购收货", type: "primary" },
  so_shipping: { label: "销售发货", type: "warning" },
  wo_picking: { label: "工单领料", type: "info" },
  wo_return: { label: "工单退料", type: "primary" },
  wo_finished_in: { label: "完工入库", type: "success" },
};

const ITEM_COLUMNS: DataTableColumn[] = [
  { key: "materialCode", label: "物料编码", width: 110 },
  { key: "name", label: "名称" },
  { key: "typeText", label: "类型", width: 90 },
  { key: "qty", label: "现存量", width: 100, align: "right" },
  { key: "safetyStock", label: "安全库存", width: 100, align: "right" },
  { key: "gapText", label: "缺口", width: 90, align: "right" },
];

// 现存量行 + 低安全库存标记（qty < safetyStock 整行标红，语义色 CSS 类承载）
const itemRows = computed(() =>
  controller.RowsWithMaterial().map((row) => ({
    ...row,
    typeText: row.type === "raw" ? "原料" : row.type === "finished" ? "成品" : row.type,
    gapText: row.qty < row.safetyStock ? `缺 ${row.safetyStock - row.qty}` : "—",
    low: row.qty < row.safetyStock,
  })),
);

const MOVEMENT_COLUMNS: DataTableColumn[] = [
  { key: "atText", label: "时间", width: 150 },
  { key: "materialCode", label: "物料", width: 100 },
  { key: "direction", label: "方向", width: 90 },
  { key: "qty", label: "数量", width: 90, align: "right" },
  { key: "refType", label: "来源", width: 110 },
  { key: "refId", label: "单据号", width: 110 },
];

const movementRows = computed(() =>
  [...controller.Movements]
    .sort((a, b) => b.at - a.at)
    .map((m) => ({ ...m, atText: formatDateTime(m.at) })),
);

const stats = computed(() => [
  { label: "物料种数", value: controller.Items.length },
  { label: "库存总量", value: controller.Items.reduce((sum, i) => sum + i.qty, 0) },
  { label: "低预警", value: itemRows.value.filter((r) => r.low).length },
]);

onMounted(() => {
  void controller.LoadAll();
});
</script>

<template>
  <main class="inv">
    <div class="doc-list__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>
    <p v-if="controller.Error" class="inv__error">{{ controller.Error }}</p>

    <div class="inv__tabs" role="tablist">
      <button
        type="button"
        class="inv__tab"
        :class="{ 'is-active': tab === 'items' }"
        role="tab"
        :aria-selected="tab === 'items'"
        @click="tab = 'items'"
      >
        现存量
      </button>
      <button
        type="button"
        class="inv__tab"
        :class="{ 'is-active': tab === 'movements' }"
        role="tab"
        :aria-selected="tab === 'movements'"
        @click="tab = 'movements'"
      >
        库存流水
      </button>
    </div>

    <DataTable
      v-if="tab === 'items'"
      :columns="ITEM_COLUMNS"
      :rows="itemRows"
      row-key="materialCode"
      :loading="controller.Loading"
      empty-text="暂无库存数据"
      :row-class="(row) => (row.low ? 'is-low' : '')"
    >
      <template #cell-gapText="{ value, row }">
        <span :class="{ 'inv__gap-low': row.low }">{{ value }}</span>
      </template>
    </DataTable>

    <DataTable
      v-else
      :columns="MOVEMENT_COLUMNS"
      :rows="movementRows"
      row-key="id"
      :loading="controller.Loading"
      empty-text="暂无库存流水"
    >
      <template #cell-direction="{ value }">
        <StatusBadge :status="String(value)" :map="DIRECTION_META" />
      </template>
      <template #cell-refType="{ value }">
        <StatusBadge :status="String(value)" :map="REF_TYPE_META" />
      </template>
    </DataTable>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
