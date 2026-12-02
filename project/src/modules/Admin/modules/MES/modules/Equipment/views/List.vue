<script setup lang="ts">
// 设备状态页（D5 决议③，ListView 表格）：状态徽标 + 当前工单（I9 双向引用展示）+ 维护/恢复操作列。
// occupied 维护非法（转移表 1002 拦截：须先完成/取消工单），客户端不渲染按钮即第二道防线。
import { computed, onMounted } from "vue";

import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import EquipmentController from "../controller";

const controller = EquipmentController.Inst;

// 状态 → 徽标映射（受控组件约定：映射由使用方传入；语义色与主题无关）
const STATUS_META: Record<string, BadgeMeta> = {
  idle: { label: "空闲", type: "success" },
  occupied: { label: "加工中", type: "primary" },
  maintenance: { label: "维护中", type: "warning" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "空闲", value: "idle" },
    { label: "加工中", value: "occupied" },
    { label: "维护中", value: "maintenance" },
  ] },
];

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "设备", width: 110 },
  { key: "name", label: "名称", width: 140 },
  { key: "status", label: "状态", width: 110 },
  { key: "workOrderText", label: "当前工单" },
  { key: "ops", label: "操作", width: 120 },
];

const stats = computed(() => [
  { label: "设备总数", value: controller.Equipments.length },
  { label: "空闲", value: controller.Equipments.filter((e) => e.status === "idle").length },
  { label: "加工中", value: controller.Equipments.filter((e) => e.status === "occupied").length },
  { label: "维护中", value: controller.Equipments.filter((e) => e.status === "maintenance").length },
]);

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Equipments.map((eq) => ({
    ...eq,
    workOrderText: eq.workOrderId ?? "—",
  })),
);

/** 转维护（idle 专用；occupied 不渲染按钮，服务端 1002 兜底） */
async function maintain(id: string): Promise<void> {
  const error = await controller.Maintain(id);
  if (error) showToast(error, "error");
  else showToast(`设备 ${id} 已转维护`, "info");
}

/** 恢复可用（maintenance → idle） */
async function resume(id: string): Promise<void> {
  const error = await controller.Resume(id);
  if (error) showToast(error, "error");
  else showToast(`设备 ${id} 已恢复空闲`, "info");
}

onMounted(() => {
  void controller.LoadEquipments();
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
      empty-text="暂无设备数据（种子应含 3 台，可重置演示数据恢复）"
    >
      <template #actions>
        <!-- D27：维护请求审批列规划中（CMMS 分级审批惯例——低影响操作免审，领域文档 §8） -->
        <span class="eq-planned" title="维护请求审批（按成本/安全阈值分级）已列入领域文档规划项">维护请求审批 · 规划中</span>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
      <template #cell-ops="{ row }">
        <button
          v-if="row.status === 'idle'"
          v-perm="'eq:maintain'"
          class="doc-list__line-btn"
          type="button"
          :disabled="controller.Acting"
          @click.stop="maintain(String(row.id))"
        >
          维护
        </button>
        <button
          v-else-if="row.status === 'maintenance'"
          v-perm="'eq:resume'"
          class="doc-list__line-btn"
          type="button"
          :disabled="controller.Acting"
          @click.stop="resume(String(row.id))"
        >
          恢复
        </button>
        <span v-else>—</span>
      </template>
    </ListView>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");

// 规划中角标（D27）：弱化边框胶囊，占 actions 槽位右侧
.eq-planned {
  display: inline-block;
  padding: 4px 10px;
  font-size: 12px;
  color: var(--color-text-dim);
  border: 1px dashed var(--color-border);
  border-radius: 999px;
  cursor: help;
}
</style>
