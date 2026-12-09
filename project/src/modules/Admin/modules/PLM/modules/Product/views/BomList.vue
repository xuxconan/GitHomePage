<script setup lang="ts">
// BOM 版本页（D6，d6-plm-pages.md §4.3，只读）：ListView 三件套 + StatCard + 只读抽屉。
// BOM 无独立命令（I7 生效后全字段不可变），唯一变更入口是 ECO release——本页无操作区；
// 明细摘要 = `A×2 + B×1` 形式（同 ERP 行项目摘要），抽屉明细带物料名称关联。
import { computed, onMounted, ref } from "vue";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { formatDateTime } from "../../../../../utils/format";
import ProductController from "../controller";

import type { Bom } from "../../../../Server/core";

const controller = ProductController.Inst;

// 状态 → 徽标映射（受控组件约定：映射由使用方传入）
const STATUS_META: Record<string, BadgeMeta> = {
  active: { label: "生效", type: "success" },
  superseded: { label: "已替代", type: "info" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "生效", value: "active" },
    { label: "已替代", value: "superseded" },
  ] },
];

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "版本号", width: 150 },
  { key: "productCode", label: "产品", width: 90 },
  { key: "version", label: "版本", width: 80, align: "right" },
  { key: "linesSummary", label: "明细", width: 220 },
  { key: "status", label: "状态", width: 96 },
  { key: "ecoText", label: "产生变更单", width: 130 },
  { key: "createdAtText", label: "创建时间", width: 150, sortable: true, sortField: "createdAt" },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Boms.map((bom) => ({
    ...bom,
    linesSummary: bom.lines.map((l) => `${l.materialCode}×${l.qty}`).join(" + "),
    ecoText: bom.ecoId ?? "—（种子版本）", // v1 种子无产生变更单
    createdAtText: formatDateTime(bom.createdAt),
  })),
);

const stats = computed(() => [
  { label: "BOM 总数", value: controller.Boms.length },
  { label: "生效版本", value: controller.Boms.filter((b) => b.status === "active").length },
  { label: "已替代版本", value: controller.Boms.filter((b) => b.status === "superseded").length },
]);

// 详情抽屉（只读：明细表带物料名称；无操作区）
const current = ref<Bom | null>(null);
const drawerVisible = ref(false);

/** 排序变化（D24）：服务端排序重查（分页跨页顺序正确） */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  void controller.LoadBoms(sort ? { field: sort.key as "createdAt", order: sort.order } : undefined);
}

function openDrawer(bom: Record<string, unknown>): void {
  current.value = bom as unknown as Bom; // 展示行 = 原始快照 + 派生展示字段
  drawerVisible.value = true;
}

onMounted(() => {
  void controller.LoadBoms();
  void controller.LoadMaterials();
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
      empty-text="暂无 BOM 版本"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <!-- 只读抽屉：BOM 生效后不可变（I7），无操作区；变更入口 = 变更管理页 ECO release -->
    <DetailDrawer v-model="drawerVisible" :title="current ? `BOM ${current.id}` : ''" :width="480">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>产品</dt><dd>{{ current.productCode }}</dd></div>
          <div><dt>版本</dt><dd>v{{ current.version }}</dd></div>
          <div><dt>状态</dt><dd>{{ STATUS_META[current.status]?.label ?? current.status }}</dd></div>
          <div><dt>产生变更单</dt><dd>{{ current.ecoId ?? "—（种子版本）" }}</dd></div>
          <div><dt>创建时间</dt><dd>{{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>

        <table class="doc-list__lines">
          <thead>
            <tr><th>物料</th><th>名称</th><th>单件用量</th></tr>
          </thead>
          <tbody>
            <tr v-for="line in current.lines" :key="line.materialCode">
              <td>{{ line.materialCode }}</td>
              <td>{{ controller.MaterialNameOf(line.materialCode) }}</td>
              <td>{{ line.qty }}</td>
            </tr>
          </tbody>
        </table>
        <p class="doc-list__hint">BOM 生效后不可变（I7）；如需调整配方请到「变更管理」开变更单。</p>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
