<script setup lang="ts">
// 生产订单列表页（D4，v1.2-r12）：下达/取消推进（需 active BOM，服务端守卫）；
// in_production/completed 由 MES 工单推进（D5），本页只读展示。
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import { formatDateTime } from "../../../../../utils/format";
import ProductionController from "../controller";

import type { ProductionOrder } from "../../../../Server/core";

const router = useRouter();
const controller = ProductionController.Inst;

const STATUS_META: Record<string, BadgeMeta> = {
  draft: { label: "草稿", type: "info" },
  released: { label: "已下达", type: "primary" },
  in_production: { label: "生产中", type: "warning" },
  completed: { label: "已完成", type: "success" },
  cancelled: { label: "已取消", type: "danger" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "草稿", value: "draft" },
    { label: "已下达", value: "released" },
    { label: "生产中", value: "in_production" },
    { label: "已完成", value: "completed" },
    { label: "已取消", value: "cancelled" },
  ] },
];

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "单号", width: 110 },
  { key: "productCode", label: "成品", width: 100 },
  { key: "qty", label: "数量", width: 90, align: "right" },
  { key: "completedQty", label: "已完成", width: 90, align: "right" },
  { key: "scrappedQty", label: "报废", width: 80, align: "right" },
  { key: "status", label: "状态", width: 100 },
  { key: "createdAtText", label: "创建时间", width: 150 },
];

const tableRows = computed(() =>
  controller.Orders.map((order) => ({
    ...order,
    createdAtText: formatDateTime(order.createdAt),
  })),
);

const stats = computed(() => [
  { label: "单据总数", value: controller.Orders.length },
  { label: "生产中", value: controller.Orders.filter((o) => o.status === "in_production").length },
  { label: "已完成", value: controller.Orders.filter((o) => o.status === "completed").length },
  { label: "累计报废", value: controller.Orders.reduce((sum, o) => sum + o.scrappedQty, 0) },
]);

// 详情抽屉（选中单据 = 视图态）
const current = ref<ProductionOrder | null>(null);
const drawerVisible = ref(false);

function openDrawer(order: Record<string, unknown>): void {
  current.value = order as unknown as ProductionOrder;
  drawerVisible.value = true;
}

function syncCurrent(): void {
  if (!current.value) return;
  current.value = controller.Orders.find((o) => o.id === current.value!.id) ?? current.value;
}

async function releaseOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Release(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("生产订单已下达，工单已按 BOM 拆分");
    syncCurrent();
  }
}

async function cancelOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Cancel(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("生产订单已取消", "info");
    drawerVisible.value = false;
  }
}

onMounted(() => {
  void controller.LoadOrders();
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
      empty-text="暂无生产订单，点击「新建生产订单」或重新登录生成演示数据"
      @row-click="openDrawer"
    >
      <template #actions>
        <button
          v-perm="'mo:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'erp-production-create' })"
        >
          新建生产订单
        </button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `生产订单 ${current.id}` : ''" :width="460">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>成品</dt><dd>{{ current.productCode }}</dd></div>
          <div><dt>数量</dt><dd>{{ current.qty }}（已完成 {{ current.completedQty }} / 报废 {{ current.scrappedQty }}）</dd></div>
          <div><dt>状态</dt><dd>{{ STATUS_META[current.status]?.label ?? current.status }}</dd></div>
          <div><dt>创建</dt><dd>{{ current.createdBy }} · {{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>
        <p class="doc-list__hint">进度推进（领料/开工/报工）在 MES 工单执行页操作</p>

        <div class="doc-list__ops">
          <button v-if="current.status === 'draft'" v-perm="'mo:release'" class="doc-list__op is-primary" type="button" @click="releaseOrder">下达</button>
          <button v-if="current.status === 'draft' || current.status === 'released' || current.status === 'in_production'" v-perm="'mo:cancel'" class="doc-list__op is-danger" type="button" @click="cancelOrder">取消</button>
        </div>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
